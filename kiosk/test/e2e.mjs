// End-to-end API test: starts a fake Stripe server and `wrangler dev`, then runs a school-event day.
// Usage: npm test   (no real Stripe account needed)
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const PORT = 8797;
const STRIPE_PORT = 12111;
const BASE = `http://localhost:${PORT}`;
const PLATFORM_KEY = 'test-platform-key';
const WEBHOOK_SECRET = 'whsec_test';

// ---------- fake Stripe ----------
const calls = [];
const pis = new Map();
const reader = { id: 'tmr_test', action: null };
let declineNext = false;
const stripe = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const params = Object.fromEntries(new URLSearchParams(raw));
    const path = req.url.split('?')[0];
    calls.push({ method: req.method, path, params, account: req.headers['stripe-account'], idem: req.headers['idempotency-key'] });
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    let m;
    if (req.method === 'POST' && path === '/v1/payment_intents') {
      const id = `pi_${pis.size + 1}`;
      const pi = { id, status: 'requires_payment_method', amount: Number(params.amount), metadata: { order_id: params['metadata[order_id]'], tenant: params['metadata[tenant]'] } };
      pis.set(id, pi);
      return send(200, pi);
    }
    if ((m = path.match(/^\/v1\/payment_intents\/(\w+)$/)) && req.method === 'GET') return send(200, pis.get(m[1]));
    if ((m = path.match(/^\/v1\/payment_intents\/(\w+)\/cancel$/))) { const pi = pis.get(m[1]); pi.status = 'canceled'; return send(200, pi); }
    if ((m = path.match(/^\/v1\/terminal\/readers\/(\w+)\/process_payment_intent$/))) {
      reader.action = { type: 'process_payment_intent', status: 'in_progress', process_payment_intent: { payment_intent: params.payment_intent } };
      return send(200, reader);
    }
    if ((m = path.match(/^\/v1\/test_helpers\/terminal\/readers\/(\w+)\/present_payment_method$/))) {
      const pi = pis.get(reader.action.process_payment_intent.payment_intent);
      if (declineNext) { declineNext = false; reader.action.status = 'failed'; reader.action.failure_message = 'Your card was declined.'; }
      else { reader.action.status = 'succeeded'; pi.status = 'succeeded'; }
      return send(200, reader);
    }
    if ((m = path.match(/^\/v1\/terminal\/readers\/(\w+)\/cancel_action$/))) { reader.action = null; return send(200, reader); }
    if (path === `/v1/terminal/readers/${reader.id}` && req.method === 'GET') return send(200, reader);
    if (path === '/v1/terminal/locations') return send(200, { id: 'tml_test' });
    if (path === '/v1/terminal/readers') return send(200, { id: reader.id, label: params.label });
    if (path === '/v1/accounts') return send(200, { id: 'acct_test' });
    if (path === '/v1/account_links') return send(200, { url: 'https://connect.stripe.com/setup/test' });
    send(404, { error: { message: `fake stripe: no route ${req.method} ${path}` } });
  });
});
await new Promise((r) => stripe.listen(STRIPE_PORT, r));

// ---------- wrangler dev ----------
const persist = mkdtempSync(join(tmpdir(), 'kiosk-test-'));
const wrangler = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', persist,
  '--var', `STRIPE_API_BASE:http://localhost:${STRIPE_PORT}`, '--var', 'STRIPE_SECRET_KEY:sk_test_fake',
  '--var', `PLATFORM_KEY:${PLATFORM_KEY}`, '--var', 'AUTH_SECRET:test-auth-secret', '--var', `STRIPE_WEBHOOK_SECRET:${WEBHOOK_SECRET}`],
{ stdio: ['ignore', 'pipe', 'pipe'], detached: true, cwd: new URL('..', import.meta.url).pathname });
let log = '';
wrangler.stdout.on('data', (d) => (log += d));
wrangler.stderr.on('data', (d) => (log += d));
const stop = () => { try { process.kill(-wrangler.pid, 'SIGTERM'); } catch { /* gone */ } stripe.close(); rmSync(persist, { recursive: true, force: true }); };
for (let i = 0; ; i++) {
  if (log.includes('Ready on')) break;
  if (i > 120) { console.error(log); stop(); process.exit(1); }
  await new Promise((r) => setTimeout(r, 500));
}

// ---------- helpers ----------
async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const T = (p) => `/api/t/truck-one${p}`;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.log(`FAIL - ${name}\n  ${e.stack}`); process.exitCode = 1; }
}

const truck = {
  slug: 'truck-one', staffPin: '1234', ownerPin: '5678',
  settings: {
    branding: { name: 'Truck One', primary: '#43b6b5', accent: '#e8466b', background: '#fff', text: '#111' },
    timezone: 'America/Chicago', cashEnabled: true,
    tipChoices: [{ label: '$1', cents: 100 }, { label: '10%', percent: 10 }],
    taxRateBps: 825, taxIncluded: true, donationPct: 20, currentEvent: 'Test Elementary', payments: { mode: 'demo' },
  },
  menu: {
    groups: [{ id: 'flavors', name: 'Flavors', min: 1, max: 2, options: [
      { id: 'cherry', name: 'Cherry', priceCents: 0 }, { id: 'lime', name: 'Lime', priceCents: 0 }, { id: 'grape', name: 'Grape', priceCents: 0 },
      { id: 'cream', name: 'Sweet cream', priceCents: 50 }] }],
    items: [
      { id: 'mini', name: 'Mini', priceCents: 400, groupIds: ['flavors'] },
      { id: 'water', name: 'Water', priceCents: 100, groupIds: [] },
    ],
  },
};
let staff, owner;
const mini = (opts = ['cherry']) => ({ itemId: 'mini', qty: 1, optionIds: opts });

// ---------- tests ----------
await test('platform key is required to create a truck', async () => {
  assert.equal((await call('/api/platform/tenants', { method: 'POST', body: truck })).status, 401);
  assert.equal((await call('/api/platform/tenants', { method: 'POST', body: truck, token: 'nope' })).status, 401);
});
await test('create truck', async () => {
  const r = await call('/api/platform/tenants', { method: 'POST', body: truck, token: PLATFORM_KEY });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('/api/platform/tenants', { method: 'POST', body: truck, token: PLATFORM_KEY })).status, 409);
});
await test('unknown truck is 404', async () => {
  assert.equal((await call('/api/t/nobody/public')).status, 404);
});
await test('pages are served for a truck', async () => {
  for (const p of ['kiosk', 'kds', 'board', 'admin']) {
    const res = await fetch(`${BASE}/t/truck-one/${p}`);
    assert.equal(res.status, 200, p);
    assert.match(await res.text(), /<!doctype html>/i);
  }
});
await test('public config has menu but no secrets', async () => {
  const r = await call(T('/public'));
  assert.equal(r.status, 200);
  assert.equal(r.body.menu.items.length, 2);
  assert.equal(JSON.stringify(r.body).includes('PinHash'), false);
  assert.equal(r.body.testMode, true);
});
await test('PIN login', async () => {
  assert.equal((await call(T('/login'), { method: 'POST', body: { pin: '0000' } })).status, 401);
  staff = (await call(T('/login'), { method: 'POST', body: { pin: '1234' } })).body;
  owner = (await call(T('/login'), { method: 'POST', body: { pin: '5678' } })).body;
  assert.equal(staff.role, 'staff');
  assert.equal(owner.role, 'owner');
  staff = staff.token; owner = owner.token;
});
await test('no token, forged role header, or another truck\'s token are rejected', async () => {
  assert.equal((await call(T('/orders'))).status, 401);
  assert.equal((await call(T('/admin'), { headers: { 'x-role': 'owner' } })).status, 401);
  await call('/api/platform/tenants', { method: 'POST', body: { ...truck, slug: 'truck-two' }, token: PLATFORM_KEY });
  const other = (await call('/api/t/truck-two/login', { method: 'POST', body: { pin: '5678' } })).body.token;
  assert.equal((await call(T('/admin'), { token: other })).status, 401);
});
await test('staff cannot open owner pages', async () => {
  assert.equal((await call(T('/admin'), { token: staff })).status, 403);
  assert.equal((await call(T('/menu'), { method: 'PUT', token: staff, body: truck.menu })).status, 403);
});
await test('prices are computed on the server and choices are checked', async () => {
  let r = await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini(['cherry', 'lime', 'grape'])] } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /at most 2/);
  r = await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini([])] } });
  assert.match(r.body.error, /at least 1/);
  r = await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [{ itemId: 'water', qty: 1, optionIds: ['cherry'] }] } });
  assert.equal(r.status, 400);
  r = await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [{ itemId: 'mini', qty: 2, optionIds: ['cherry', 'cream'], unitCents: 1 }], tipIndex: 1 } });
  assert.equal(r.status, 200);
  const o = r.body.order;
  assert.equal(o.subtotalCents, 900); // (400 + 50) x 2
  assert.equal(o.tipCents, 90); // 10%
  assert.equal(o.totalCents, 990); // tax included in price
  assert.equal(o.taxCents, Math.round(900 - 900 / 1.0825));
  assert.equal(o.status, 'cash_due');
  assert.equal(o.event, 'Test Elementary');
  await call(T(`/orders/${o.id}/cancel`), { method: 'POST', token: staff });
});
await test('cash order: shown as cash due, made only after staff take the cash', async () => {
  const { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini()] } })).body;
  assert.equal((await call(T(`/orders/${order.id}/done`), { method: 'POST', token: staff })).status, 400);
  assert.equal((await call(T(`/orders/${order.id}/paid`), { method: 'POST', token: staff })).body.order.status, 'paid');
  assert.equal((await call(T(`/orders/${order.id}/done`), { method: 'POST', token: staff })).body.order.status, 'done');
});
await test('order numbers count up', async () => {
  const a = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini()] } })).body.order;
  const b = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini()] } })).body.order;
  assert.equal(b.number, a.number + 1);
  await call(T(`/orders/${a.id}/cancel`), { method: 'POST', token: staff });
  await call(T(`/orders/${b.id}/cancel`), { method: 'POST', token: staff });
});
await test('demo card order goes through with the test button', async () => {
  const { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'card', lines: [mini()] } })).body;
  assert.equal(order.status, 'paying');
  assert.equal((await call(T(`/orders/${order.id}/simulate`), { method: 'POST', token: staff })).body.order.status, 'paid');
  await call(T(`/orders/${order.id}/done`), { method: 'POST', token: staff });
});
await test('sold out items and flavors are refused', async () => {
  await call(T('/soldout'), { method: 'POST', token: staff, body: { kind: 'option', id: 'lime', soldOut: true } });
  const r = await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini(['lime'])] } });
  assert.match(r.body.error, /Lime is sold out/);
  await call(T('/soldout'), { method: 'POST', token: staff, body: { kind: 'option', id: 'lime', soldOut: false } });
});
await test('trailer screen gets live updates over WebSocket', async () => {
  const ws = new WebSocket(`ws://localhost:${PORT}${T('/ws')}?token=${staff}`);
  const msgs = [];
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  const { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'cash', lines: [mini()] } })).body;
  for (let i = 0; i < 20 && !msgs.some((m) => m.type === 'order' && m.order.id === order.id); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(msgs.some((m) => m.type === 'order' && m.order.id === order.id && m.order.status === 'cash_due'));
  ws.close();
  await call(T(`/orders/${order.id}/paid`), { method: 'POST', token: staff });
});
await test('owner report splits card and cash, tips, give-back', async () => {
  const r = (await call(T('/report'), { token: owner })).body;
  assert.equal(r.orders, 3); // cash done, demo card done, cash paid (ws test)
  assert.equal(r.salesCents, 3 * (400 - Math.round(400 - 400 / 1.0825)));
  assert.equal(r.card.orders, 1);
  assert.equal(r.cash.orders, 2);
  assert.equal(r.donationCents, Math.round(r.salesCents * 0.2));
  assert.deepEqual(r.events, ['Test Elementary']);
  const byEvent = (await call(T('/report?event=Test%20Elementary'), { token: owner })).body;
  assert.equal(byEvent.orders, 3);
});
await test('owner can edit the menu; bad menus are refused', async () => {
  const bad = structuredClone(truck.menu); bad.items[0].groupIds = ['nope'];
  assert.equal((await call(T('/menu'), { method: 'PUT', token: owner, body: bad })).status, 400);
  const good = structuredClone(truck.menu); good.items[1].priceCents = 150;
  assert.equal((await call(T('/menu'), { method: 'PUT', token: owner, body: good })).status, 200);
  assert.equal((await call(T('/public'))).body.menu.items[1].priceCents, 150);
});
await test('owner cannot change payment wiring', async () => {
  const r = await call(T('/settings'), { method: 'PUT', token: owner, body: { payments: { mode: 'stripe', readerId: 'tmr_evil', applicationFeeBps: 0 } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.settings.payments.mode, 'demo');
  assert.equal(r.body.settings.payments.readerId, undefined);
});

// ---------- Stripe (fake server) ----------
await test('platform: connected account + reader registration switches the truck to Stripe', async () => {
  let r = await call('/api/platform/tenants/truck-one/stripe/account', { method: 'POST', token: PLATFORM_KEY, body: { name: 'Truck One' } });
  assert.equal(r.body.account, 'acct_test');
  assert.match(r.body.onboardingUrl, /^https:/);
  r = await call('/api/platform/tenants/truck-one/stripe/reader', { method: 'POST', token: PLATFORM_KEY, body: {
    registrationCode: 'simulated-s700', label: 'Kiosk 1', account: 'acct_test',
    address: { line1: '1 Main St', city: 'Austin', state: 'TX', postal: '78749' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payments.mode, 'stripe');
  await call('/api/platform/tenants/truck-one/payments', { method: 'POST', token: PLATFORM_KEY, body: { applicationFeeBps: 50 } });
  assert.equal(calls.find((c) => c.path === '/v1/terminal/locations').account, 'acct_test');
});
await test('card order: payment goes to the truck\'s account, Bright Lane fee, reader prompted, paid after tap', async () => {
  calls.length = 0;
  const { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'card', lines: [mini()], tipIndex: 0 } })).body;
  assert.equal(order.status, 'paying');
  const create = calls.find((c) => c.path === '/v1/payment_intents');
  assert.equal(create.account, 'acct_test');
  assert.equal(create.params.amount, '500');
  assert.equal(create.params.application_fee_amount, String(Math.round(500 * 0.005)));
  assert.equal(create.params['payment_method_types[0]'], 'card_present');
  assert.ok(create.idem);
  assert.ok(calls.some((c) => c.path === '/v1/terminal/readers/tmr_test/process_payment_intent'));
  assert.equal((await call(T(`/orders/${order.id}`), { token: staff })).body.order.status, 'paying');
  await call(T(`/orders/${order.id}/simulate`), { method: 'POST', token: staff });
  assert.equal((await call(T(`/orders/${order.id}`), { token: staff })).body.order.status, 'paid');
});
await test('declined card: shows failure, retry works, or switch to cash cancels the card payment', async () => {
  let { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'card', lines: [mini()] } })).body;
  declineNext = true;
  await call(T(`/orders/${order.id}/simulate`), { method: 'POST', token: staff });
  order = (await call(T(`/orders/${order.id}`), { token: staff })).body.order;
  assert.equal(order.status, 'failed');
  assert.match(order.failure, /declined/);
  order = (await call(T(`/orders/${order.id}/retry`), { method: 'POST', token: staff })).body.order;
  assert.equal(order.status, 'paying');
  order = (await call(T(`/orders/${order.id}/cash`), { method: 'POST', token: staff })).body.order;
  assert.equal(order.status, 'cash_due');
  assert.equal(pis.get(order.paymentIntentId).status, 'canceled');
  assert.ok(calls.some((c) => c.path === '/v1/terminal/readers/tmr_test/cancel_action'));
  await call(T(`/orders/${order.id}/cancel`), { method: 'POST', token: staff });
});
await test('signed Stripe webhook marks the order paid; unsigned is refused', async () => {
  const { order } = (await call(T('/orders'), { method: 'POST', token: staff, body: { payWith: 'card', lines: [mini()] } })).body;
  const payload = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: order.paymentIntentId, metadata: { order_id: order.id, tenant: 'truck-one' } } } });
  assert.equal((await fetch(`${BASE}/api/stripe/webhook`, { method: 'POST', body: payload })).status, 400);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(`${BASE}/api/stripe/webhook`, { method: 'POST', body: payload, headers: { 'stripe-signature': `t=${t},v1=${sig}` } });
  assert.equal(res.status, 200);
  const list = (await call(T('/orders'), { token: staff })).body.orders;
  assert.equal(list.find((o) => o.id === order.id).status, 'paid');
});
await test('wrong PINs are rate limited', async () => {
  for (let i = 0; i < 10; i++) await call('/api/t/truck-two/login', { method: 'POST', body: { pin: '0000' } });
  assert.equal((await call('/api/t/truck-two/login', { method: 'POST', body: { pin: '5678' } })).status, 429);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
stop();
process.exit(process.exitCode ?? 0);
