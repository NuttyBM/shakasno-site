// One Durable Object per truck: its settings, menu, orders and the live connection to the trailer screen.
// The Worker checks logins and passes the caller's role in the x-role header.
import { DurableObject } from 'cloudflare:workers';
import { checkPin, hashPin } from './auth';
import { Stripe, StripeError } from './stripe';
import type { Env, Menu, Order, OrderLine, Role, Settings, TenantConfig } from './types';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const err = (message: string, status = 400) => json({ error: message }, status);

const OPEN_STATUSES = ['paying', 'cash_due', 'paid'];
const DEMO_APPROVE_MS = 4000;

export class Tenant extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, day TEXT NOT NULL, event TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, data TEXT NOT NULL)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS orders_day ON orders(day)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS orders_status ON orders(status)`);
  }

  // ---------- storage helpers ----------
  private get<T>(key: string): T | null {
    const row = this.sql.exec<{ value: string }>(`SELECT value FROM kv WHERE key = ?`, key).toArray()[0];
    return row ? (JSON.parse(row.value) as T) : null;
  }
  private put(key: string, value: unknown) {
    this.sql.exec(`INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, JSON.stringify(value));
  }
  private config(): TenantConfig | null { return this.get<TenantConfig>('config'); }
  private menu(): Menu { return this.get<Menu>('menu') ?? { items: [], groups: [] }; }
  private saveOrder(o: Order) {
    this.sql.exec(`INSERT INTO orders (id, day, event, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data`,
      o.id, o.day, o.event, o.status, o.createdAt, JSON.stringify(o));
    this.broadcast({ type: 'order', order: o });
  }
  private order(id: string): Order | null {
    const row = this.sql.exec<{ data: string }>(`SELECT data FROM orders WHERE id = ?`, id).toArray()[0];
    return row ? (JSON.parse(row.data) as Order) : null;
  }
  private orders(where: string, ...args: unknown[]): Order[] {
    return this.sql.exec<{ data: string }>(`SELECT data FROM orders WHERE ${where} ORDER BY created_at`, ...args)
      .toArray().map((r) => JSON.parse(r.data) as Order);
  }
  private today(s: Settings): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: s.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  private stripe(s: Settings): Stripe | null {
    if (s.payments.mode !== 'stripe' || !this.env.STRIPE_SECRET_KEY) return null;
    return new Stripe(this.env.STRIPE_SECRET_KEY, this.env.STRIPE_API_BASE).as(s.payments.stripeAccountId || undefined);
  }

  // ---------- live updates (hibernatable WebSockets) ----------
  private broadcast(msg: unknown) {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(data); } catch { /* closed */ } }
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === 'ping') ws.send('pong');
  }
  async webSocketClose(ws: WebSocket, code: number) { try { ws.close(code, 'bye'); } catch { /* already closed */ } }

  // ---------- router ----------
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname; // e.g. /orders/abc/paid
    const role = req.headers.get('x-role') as Role | 'platform' | null;
    const m = req.method;

    if (path === '/init' && m === 'POST' && role === 'platform') return this.init(await req.json());
    const cfg = this.config();
    if (!cfg) return err('No truck with that name', 404);
    const s = cfg.settings;

    if (path === '/public' && m === 'GET') return json(this.publicConfig(cfg));
    if (path === '/login' && m === 'POST') return this.login(cfg, await req.json());
    if (path === '/platform/payments' && m === 'POST' && role === 'platform') {
      cfg.settings.payments = { ...s.payments, ...((await req.json()) as object) };
      this.put('config', cfg);
      return json(cfg.settings.payments);
    }
    if (path === '/stripe-event' && m === 'POST' && role === 'platform') return this.stripeEvent(cfg, await req.json());

    if (role !== 'staff' && role !== 'owner') return err('Log in first', 401);

    if (path === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return err('Expected a WebSocket', 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ type: 'snapshot', orders: this.openOrders(s) }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (path === '/orders' && m === 'POST') return this.createOrder(cfg, await req.json());
    if (path === '/orders' && m === 'GET') return json({ orders: this.openOrders(s) });
    const om = path.match(/^\/orders\/([\w-]+)(?:\/(\w+))?$/);
    if (om) return this.orderAction(cfg, om[1], om[2], m);
    if (path === '/soldout' && m === 'POST') return this.setSoldOut(await req.json());

    if (role !== 'owner') return err('Owner PIN needed', 403);
    if (path === '/admin' && m === 'GET') return json({ settings: s, menu: this.menu(), slug: cfg.slug, stripeReady: !!this.env.STRIPE_SECRET_KEY });
    if (path === '/menu' && m === 'PUT') return this.saveMenu(await req.json());
    if (path === '/settings' && m === 'PUT') return this.saveSettings(cfg, await req.json());
    if (path === '/pins' && m === 'PUT') return this.savePins(cfg, await req.json());
    if (path === '/report' && m === 'GET') return json(this.report(cfg, url.searchParams));
    return err('Not found', 404);
  }

  // ---------- setup ----------
  private async init(body: { slug: string; staffPin: string; ownerPin: string; settings: Settings; menu?: Menu; replace?: boolean }) {
    if (this.config() && !body.replace) return err('That truck already exists', 409);
    if (!/^\d{4,8}$/.test(body.staffPin) || !/^\d{4,8}$/.test(body.ownerPin)) return err('PINs must be 4 to 8 digits');
    const cfg: TenantConfig = {
      slug: body.slug,
      createdAt: new Date().toISOString(),
      staffPinHash: await hashPin(body.staffPin),
      ownerPinHash: await hashPin(body.ownerPin),
      settings: body.settings,
    };
    this.put('config', cfg);
    if (body.menu) this.put('menu', body.menu);
    return json({ ok: true, slug: body.slug });
  }

  private publicConfig(cfg: TenantConfig) {
    const s = cfg.settings;
    const menu = this.menu();
    return {
      slug: cfg.slug,
      branding: s.branding,
      cashEnabled: s.cashEnabled,
      tipChoices: s.tipChoices,
      taxRateBps: s.taxRateBps,
      taxIncluded: s.taxIncluded,
      paymentMode: s.payments.mode,
      testMode: s.payments.mode === 'demo' || (this.env.STRIPE_SECRET_KEY ?? '').startsWith('sk_test_'),
      menu: { groups: menu.groups, items: menu.items.filter((i) => !i.hidden) },
    };
  }

  private async login(cfg: TenantConfig, body: { pin?: string }) {
    // Slow down PIN guessing: at most 10 wrong tries per 10 minutes.
    const lock = this.get<{ n: number; since: number }>('pin_fails') ?? { n: 0, since: Date.now() };
    if (Date.now() - lock.since > 600_000) { lock.n = 0; lock.since = Date.now(); }
    if (lock.n >= 10) return err('Too many wrong PINs. Wait 10 minutes.', 429);
    const pin = String(body.pin ?? '');
    let role: Role | null = null;
    if (await checkPin(pin, cfg.ownerPinHash)) role = 'owner';
    else if (await checkPin(pin, cfg.staffPinHash)) role = 'staff';
    if (!role) { lock.n++; this.put('pin_fails', lock); return err('Wrong PIN', 401); }
    this.put('pin_fails', { n: 0, since: Date.now() });
    return json({ role });
  }

  // ---------- orders ----------
  private openOrders(s: Settings): Order[] {
    const today = this.today(s);
    const open = this.orders(`status IN ('paying','cash_due','paid')`);
    const done = this.orders(`status = 'done' AND day = ?`, today).slice(-12);
    return [...open, ...done];
  }

  private priceLines(menu: Menu, raw: { itemId: string; qty: number; optionIds?: string[] }[]): OrderLine[] | string {
    if (!Array.isArray(raw) || raw.length === 0) return 'Your order is empty';
    if (raw.length > 30) return 'Too many items';
    const lines: OrderLine[] = [];
    for (const r of raw) {
      const item = menu.items.find((i) => i.id === r.itemId && !i.hidden);
      if (!item) return 'Something in the order is no longer on the menu';
      if (item.soldOut) return `${item.name} is sold out`;
      const qty = Math.floor(Number(r.qty));
      if (!(qty >= 1 && qty <= 20)) return 'Pick between 1 and 20';
      const picked = r.optionIds ?? [];
      const options: OrderLine['options'] = [];
      for (const gid of item.groupIds) {
        const g = menu.groups.find((x) => x.id === gid);
        if (!g) continue;
        const chosen = g.options.filter((o) => picked.includes(o.id));
        if (chosen.length < g.min) return `Pick at least ${g.min} ${g.name.toLowerCase()} for ${item.name}`;
        if (chosen.length > g.max) return `Pick at most ${g.max} ${g.name.toLowerCase()} for ${item.name}`;
        for (const o of chosen) {
          if (o.soldOut) return `${o.name} is sold out`;
          options.push({ groupId: g.id, id: o.id, name: o.name, priceCents: o.priceCents });
        }
      }
      const known = new Set(options.map((o) => o.id));
      if (picked.some((id) => !known.has(id))) return 'A choice in the order is not available for that item';
      const unitCents = item.priceCents + options.reduce((a, o) => a + o.priceCents, 0);
      lines.push({ itemId: item.id, name: item.name, qty, unitCents, options });
    }
    return lines;
  }

  private async createOrder(cfg: TenantConfig, body: { lines: any[]; tipIndex?: number; payWith: 'card' | 'cash' }) {
    const s = cfg.settings;
    if (body.payWith !== 'card' && body.payWith !== 'cash') return err('Choose card or cash');
    if (body.payWith === 'cash' && !s.cashEnabled) return err('Cash is turned off');
    const lines = this.priceLines(this.menu(), body.lines);
    if (typeof lines === 'string') return err(lines);

    const subtotal = lines.reduce((a, l) => a + l.unitCents * l.qty, 0);
    const rate = s.taxRateBps / 10000;
    const tax = s.taxIncluded ? Math.round(subtotal - subtotal / (1 + rate)) : Math.round(subtotal * rate);
    let tip = 0;
    const choice = body.tipIndex != null ? s.tipChoices[body.tipIndex] : undefined;
    if (body.tipIndex != null && !choice) return err('Unknown tip choice');
    if (choice) tip = choice.cents ?? Math.round((subtotal * (choice.percent ?? 0)) / 100);
    const total = subtotal + (s.taxIncluded ? 0 : tax) + tip;

    const day = this.today(s);
    const counterKey = `counter:${day}`;
    const number = (this.get<number>(counterKey) ?? 0) + 1;
    this.put(counterKey, number);

    const order: Order = {
      id: crypto.randomUUID(),
      number,
      day,
      event: s.currentEvent,
      status: body.payWith === 'cash' ? 'cash_due' : 'paying',
      payWith: body.payWith,
      lines,
      subtotalCents: subtotal,
      taxCents: tax,
      tipCents: tip,
      totalCents: total,
      createdAt: new Date().toISOString(),
    };

    if (order.payWith === 'card' && s.payments.mode === 'stripe') {
      const stripe = this.stripe(s);
      if (!stripe || !s.payments.readerId) return err('Card reader is not set up yet. Pay with cash at the window.', 503);
      try {
        const fee = Math.round((total * (s.payments.applicationFeeBps ?? 0)) / 10000) + (s.payments.applicationFeeFixedCents ?? 0);
        const pi = await stripe.createCardPresentIntent({
          amount: total, orderId: order.id, tenant: cfg.slug, number, feeCents: fee,
          description: `${s.branding.name} order #${number}`,
        });
        order.paymentIntentId = pi.id;
        await stripe.processOnReader(s.payments.readerId, pi.id);
      } catch (e) {
        order.status = 'failed';
        order.failure = e instanceof StripeError ? e.message : 'Card reader did not answer';
        this.saveOrder(order);
        return json({ order }, 502);
      }
    }
    this.saveOrder(order);
    return json({ order });
  }

  private async orderAction(cfg: TenantConfig, id: string, action: string | undefined, method: string) {
    const s = cfg.settings;
    const o = this.order(id);
    if (!o) return err('Order not found', 404);

    if (!action && method === 'GET') {
      if (o.status === 'paying') await this.refreshCard(s, o);
      return json({ order: o });
    }
    if (method !== 'POST') return err('Method not allowed', 405);
    const now = new Date().toISOString();
    const stripe = this.stripe(s);

    switch (action) {
      case 'paid': // staff took cash at the window
        if (o.status !== 'cash_due') return err('Only cash orders can be marked paid');
        Object.assign(o, { status: 'paid', paidAt: now });
        break;
      case 'done':
        if (o.status !== 'paid') return err(o.status === 'cash_due' ? 'Take the cash first' : 'Order is not paid');
        Object.assign(o, { status: 'done', doneAt: now });
        break;
      case 'undo': // put a handed-out order back on the screen
        if (o.status !== 'done') return err('Order is not done');
        Object.assign(o, { status: 'paid', doneAt: undefined });
        break;
      case 'cash': // card failed or kid changed their mind: pay at the window instead
        if (o.status !== 'paying' && o.status !== 'failed') return err('Order is not waiting on a card');
        if (!s.cashEnabled) return err('Cash is turned off');
        if (await this.stopCard(s, o, stripe)) break; // the card went through after all
        Object.assign(o, { status: 'cash_due', payWith: 'cash', failure: undefined });
        break;
      case 'cancel':
        if (o.status === 'paying' || o.status === 'failed') {
          if (await this.stopCard(s, o, stripe)) break; // the card went through after all
        } else if (o.status !== 'cash_due') return err('Paid orders cannot be cancelled here');
        Object.assign(o, { status: 'cancelled' });
        break;
      case 'retry': // try the reader again after a declined card
        if (o.status !== 'failed' && o.status !== 'paying') return err('Order is not waiting on a card');
        if (s.payments.mode === 'stripe') {
          if (!stripe || !s.payments.readerId || !o.paymentIntentId) return err('Card reader is not set up', 503);
          try { await stripe.processOnReader(s.payments.readerId, o.paymentIntentId); }
          catch (e) { return err(e instanceof Error ? e.message : 'Reader error', 502); }
        }
        Object.assign(o, { status: 'paying', failure: undefined, createdAt: s.payments.mode === 'demo' ? now : o.createdAt });
        break;
      case 'simulate': // test mode: pretend a card was tapped
        if (o.status !== 'paying') return err('Order is not waiting on a card');
        if (s.payments.mode === 'demo') Object.assign(o, { status: 'paid', paidAt: now });
        else {
          if (!stripe?.testMode || !s.payments.readerId) return err('Only works with Stripe test keys', 400);
          await stripe.simulateTap(s.payments.readerId);
          await this.refreshCard(s, o);
          return json({ order: o });
        }
        break;
      default:
        return err('Unknown action', 404);
    }
    this.saveOrder(o);
    return json({ order: o });
  }

  /** Card orders: ask Stripe whether the tap went through (webhooks also do this). */
  private async refreshCard(s: Settings, o: Order) {
    if (s.payments.mode === 'demo') {
      if (Date.now() - Date.parse(o.createdAt) > DEMO_APPROVE_MS) {
        Object.assign(o, { status: 'paid', paidAt: new Date().toISOString() });
        this.saveOrder(o);
      }
      return;
    }
    const stripe = this.stripe(s);
    if (!stripe || !o.paymentIntentId) return;
    try {
      const pi = await stripe.getPaymentIntent(o.paymentIntentId);
      if (pi.status === 'succeeded') {
        Object.assign(o, { status: 'paid', paidAt: new Date().toISOString() });
        this.saveOrder(o);
        return;
      }
      if (s.payments.readerId) {
        const reader = await stripe.getReader(s.payments.readerId);
        const a = reader.action;
        if (a?.status === 'failed' && a.process_payment_intent?.payment_intent === o.paymentIntentId) {
          Object.assign(o, { status: 'failed', failure: a.failure_message || 'Card was declined' });
          this.saveOrder(o);
        }
      }
    } catch { /* network blip: try again on the next poll */ }
  }

  /** Stops a card payment in progress. Returns true if it had already gone through (order is then marked paid). */
  private async stopCard(s: Settings, o: Order, stripe: Stripe | null): Promise<boolean> {
    if (s.payments.mode !== 'stripe' || !stripe || !o.paymentIntentId) return false;
    try { if (s.payments.readerId) await stripe.cancelReaderAction(s.payments.readerId); } catch { /* nothing to cancel */ }
    try {
      const pi = await stripe.getPaymentIntent(o.paymentIntentId);
      if (pi.status === 'succeeded') { Object.assign(o, { status: 'paid', paidAt: new Date().toISOString() }); return true; }
      if (pi.status !== 'canceled') await stripe.cancelPaymentIntent(o.paymentIntentId);
    } catch { /* already cancelled */ }
    return false;
  }

  private stripeEvent(cfg: TenantConfig, ev: { type: string; data: { object: any } }) {
    const pi = ev.data.object;
    const o = this.order(pi?.metadata?.order_id ?? '');
    if (!o || o.paymentIntentId !== pi.id) return json({ ignored: true });
    if (ev.type === 'payment_intent.succeeded' && (o.status === 'paying' || o.status === 'failed')) {
      Object.assign(o, { status: 'paid', paidAt: new Date().toISOString(), failure: undefined });
      this.saveOrder(o);
    } else if (ev.type === 'payment_intent.payment_failed' && o.status === 'paying') {
      Object.assign(o, { status: 'failed', failure: pi.last_payment_error?.message ?? 'Card was declined' });
      this.saveOrder(o);
    }
    return json({ ok: true });
  }

  // ---------- menu & settings ----------
  private async setSoldOut(body: { kind: 'item' | 'option'; id: string; soldOut: boolean }) {
    const menu = this.menu();
    let found = false;
    if (body.kind === 'item') menu.items.forEach((i) => { if (i.id === body.id) { i.soldOut = !!body.soldOut; found = true; } });
    else menu.groups.forEach((g) => g.options.forEach((o) => { if (o.id === body.id) { o.soldOut = !!body.soldOut; found = true; } }));
    if (!found) return err('Not on the menu', 404);
    this.put('menu', menu);
    this.broadcast({ type: 'menu' });
    return json({ ok: true });
  }

  private saveMenu(menu: Menu) {
    const problem = checkMenu(menu);
    if (problem) return err(problem);
    this.put('menu', menu);
    this.broadcast({ type: 'menu' });
    return json({ ok: true });
  }

  private saveSettings(cfg: TenantConfig, body: Partial<Settings>) {
    // Payment wiring (Stripe account, reader, Bright Lane fee) is set by the platform, not the truck owner,
    // except switching between demo and Stripe once a reader exists.
    const payments = { ...cfg.settings.payments };
    if (body.payments?.mode === 'demo' || (body.payments?.mode === 'stripe' && payments.readerId)) payments.mode = body.payments.mode;
    const next: Settings = { ...cfg.settings, ...body, branding: { ...cfg.settings.branding, ...(body.branding ?? {}) }, payments };
    if (!Number.isInteger(next.taxRateBps) || next.taxRateBps < 0 || next.taxRateBps > 2000) return err('Tax rate looks wrong');
    if (!(next.donationPct >= 0 && next.donationPct <= 100)) return err('Donation must be 0 to 100%');
    try { new Intl.DateTimeFormat('en-US', { timeZone: next.timezone }); } catch { return err('Unknown time zone'); }
    cfg.settings = next;
    this.put('config', cfg);
    this.broadcast({ type: 'menu' });
    return json({ settings: next });
  }

  private async savePins(cfg: TenantConfig, body: { staffPin?: string; ownerPin?: string }) {
    for (const p of [body.staffPin, body.ownerPin]) if (p != null && !/^\d{4,8}$/.test(p)) return err('PINs must be 4 to 8 digits');
    if (body.staffPin && body.staffPin === body.ownerPin) return err('Use different PINs for staff and owner');
    if (body.staffPin) cfg.staffPinHash = await hashPin(body.staffPin);
    if (body.ownerPin) cfg.ownerPinHash = await hashPin(body.ownerPin);
    this.put('config', cfg);
    return json({ ok: true });
  }

  // ---------- reports ----------
  private report(cfg: TenantConfig, q: URLSearchParams) {
    const s = cfg.settings;
    const event = q.get('event');
    const day = q.get('day') ?? this.today(s);
    const all = event ? this.orders(`event = ?`, event) : this.orders(`day = ?`, day);
    const sold = all.filter((o) => o.status === 'paid' || o.status === 'done');
    const sum = (list: Order[], f: (o: Order) => number) => list.reduce((a, o) => a + f(o), 0);
    const salesOf = (o: Order) => o.subtotalCents - (s.taxIncluded ? o.taxCents : 0); // before tax and tips
    const card = sold.filter((o) => o.payWith === 'card');
    const cash = sold.filter((o) => o.payWith === 'cash');
    const items = new Map<string, number>();
    const options = new Map<string, number>();
    for (const o of sold) for (const l of o.lines) {
      items.set(l.name, (items.get(l.name) ?? 0) + l.qty);
      for (const op of l.options) options.set(op.name, (options.get(op.name) ?? 0) + l.qty);
    }
    const byHour = new Map<string, number>();
    const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, hour: 'numeric' });
    for (const o of sold) { const h = hourFmt.format(new Date(o.createdAt)); byHour.set(h, (byHour.get(h) ?? 0) + 1); }
    const sales = sum(sold, salesOf);
    return {
      day: event ? null : day,
      event,
      events: this.sql.exec<{ event: string }>(`SELECT DISTINCT event FROM orders WHERE event != '' ORDER BY event`).toArray().map((r) => r.event),
      orders: sold.length,
      salesCents: sales,
      taxCents: sum(sold, (o) => o.taxCents),
      tipsCents: sum(sold, (o) => o.tipCents),
      totalCents: sum(sold, (o) => o.totalCents),
      card: { orders: card.length, totalCents: sum(card, (o) => o.totalCents), tipsCents: sum(card, (o) => o.tipCents) },
      cash: { orders: cash.length, totalCents: sum(cash, (o) => o.totalCents), tipsCents: sum(cash, (o) => o.tipCents) },
      donationPct: s.donationPct,
      donationCents: Math.round((sales * s.donationPct) / 100),
      cancelled: all.filter((o) => o.status === 'cancelled').length,
      stillOpen: all.filter((o) => OPEN_STATUSES.includes(o.status)).length,
      items: [...items].sort((a, b) => b[1] - a[1]),
      options: [...options].sort((a, b) => b[1] - a[1]),
      byHour: [...byHour],
    };
  }
}

export function checkMenu(menu: Menu): string | null {
  if (!menu || !Array.isArray(menu.items) || !Array.isArray(menu.groups)) return 'Menu is missing items or choices';
  const ids = new Set<string>();
  const gids = new Set(menu.groups.map((g) => g.id));
  for (const g of menu.groups) {
    if (!g.id || !g.name) return 'Every choice list needs a name';
    if (!(g.min >= 0 && g.max >= g.min && g.max <= 20)) return `${g.name}: pick counts look wrong`;
    for (const o of g.options) {
      if (!o.id || !o.name) return `${g.name}: every choice needs a name`;
      if (!Number.isInteger(o.priceCents) || o.priceCents < 0) return `${o.name}: price looks wrong`;
      if (ids.has(o.id)) return `Duplicate id ${o.id}`;
      ids.add(o.id);
    }
  }
  for (const i of menu.items) {
    if (!i.id || !i.name) return 'Every item needs a name';
    if (!Number.isInteger(i.priceCents) || i.priceCents < 0 || i.priceCents > 100000) return `${i.name}: price looks wrong`;
    if (ids.has(i.id)) return `Duplicate id ${i.id}`;
    ids.add(i.id);
    for (const gid of i.groupIds ?? []) if (!gids.has(gid)) return `${i.name} uses a choice list that does not exist`;
  }
  return null;
}
