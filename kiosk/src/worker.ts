// Worker entry: pages for each truck, login, and the API that forwards to that truck's Durable Object.
//
//   /t/<truck>/kiosk   customer self-order screen (tablet)
//   /t/<truck>/kds     trailer order screen (staff)
//   /t/<truck>/board   "now serving" numbers for a TV
//   /t/<truck>/admin   owner page: menu, sold out, settings, reports
//   /api/t/<truck>/... truck API (device token from the PIN login)
//   /api/platform/...  Bright Lane admin API (PLATFORM_KEY)
//   /api/stripe/webhook
import { bearer, safeEqual, signToken, verifyToken } from './auth';
import { Stripe, StripeError, verifyWebhook } from './stripe';
import type { Env, Settings } from './types';

export { Tenant } from './tenant';

const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const PAGES = new Set(['kiosk', 'kds', 'board', 'admin']);
const json = (data: unknown, status = 200) => Response.json(data, { status });

function tenant(env: Env, slug: string) { return env.TENANT.get(env.TENANT.idFromName(slug)); }

/** Forward to the truck's Durable Object with a role the Worker has checked. Never trusts client headers. */
async function forward(env: Env, slug: string, path: string, req: Request, role: string | null, body?: unknown): Promise<Response> {
  const headers = new Headers();
  if (role) headers.set('x-role', role);
  const upgrade = req.headers.get('upgrade');
  if (upgrade) headers.set('upgrade', upgrade);
  const src = new URL(req.url);
  const url = new URL(`https://tenant${path}${src.search}`);
  let init: RequestInit = { method: req.method, headers };
  if (body !== undefined) { init = { method: 'POST', headers, body: JSON.stringify(body) }; headers.set('content-type', 'application/json'); }
  else if (req.method !== 'GET' && req.method !== 'HEAD') { init.body = await req.text(); headers.set('content-type', 'application/json'); }
  return tenant(env, slug).fetch(url.toString(), init);
}

function isPlatform(req: Request, env: Env): boolean {
  const key = bearer(req);
  return !!key && !!env.PLATFORM_KEY && safeEqual(key, env.PLATFORM_KEY);
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;

    // Pages: same HTML for every truck; the script reads the truck name from the address.
    const page = p.match(/^\/t\/([a-z0-9-]+)\/(\w+)\/?$/);
    if (page && SLUG.test(page[1]) && PAGES.has(page[2])) {
      const res = await env.ASSETS.fetch(new Request(new URL(`/${page[2]}`, url), req));
      const out = new Response(res.body, res);
      out.headers.set('cache-control', 'no-cache');
      return out;
    }

    if (p === '/api/stripe/webhook' && req.method === 'POST') return stripeWebhook(req, env);
    if (p.startsWith('/api/platform/')) {
      if (!isPlatform(req, env)) return json({ error: 'Platform key needed' }, 401);
      return platform(req, env, p.slice('/api/platform'.length));
    }

    const api = p.match(/^\/api\/t\/([a-z0-9-]+)(\/.*)$/);
    if (api) {
      const [, slug, rest] = api;
      if (!SLUG.test(slug)) return json({ error: 'Bad truck name' }, 400);
      if (rest === '/public') return forward(env, slug, '/public', req, null);
      if (rest === '/login' && req.method === 'POST') {
        const res = await forward(env, slug, '/login', req, null);
        if (!res.ok) return res;
        const { role } = (await res.json()) as { role: 'staff' | 'owner' };
        return json({ role, token: await signToken(env.AUTH_SECRET, slug, role) });
      }
      const claims = await verifyToken(env.AUTH_SECRET, bearer(req));
      if (!claims || claims.slug !== slug) return json({ error: 'Log in first' }, 401);
      return forward(env, slug, rest, req, claims.role);
    }

    if (p.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

// ---------- Bright Lane platform admin ----------
async function platform(req: Request, env: Env, path: string): Promise<Response> {
  if (path === '/tenants' && req.method === 'POST') {
    const body = (await req.json()) as { slug: string; settings: Settings };
    if (!SLUG.test(body.slug ?? '')) return json({ error: 'Truck name: lowercase letters, numbers and dashes' }, 400);
    return forward(env, body.slug, '/init', req, 'platform', body);
  }
  const m = path.match(/^\/tenants\/([a-z0-9-]+)\/(payments|stripe\/account|stripe\/onboarding-link|stripe\/reader)$/);
  if (!m || req.method !== 'POST') return json({ error: 'Not found' }, 404);
  const [, slug, action] = m;
  const body = (await req.json().catch(() => ({}))) as any;

  if (action === 'payments') return forward(env, slug, '/platform/payments', req, 'platform', body);

  if (!env.STRIPE_SECRET_KEY) return json({ error: 'STRIPE_SECRET_KEY is not set' }, 503);
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, env.STRIPE_API_BASE);
  const setPayments = (patch: object) => forward(env, slug, '/platform/payments', req, 'platform', patch);
  const origin = new URL(req.url).origin;
  try {
    if (action === 'stripe/account') {
      // Each truck gets its own Stripe Express account; sales land in the truck's bank account.
      const acct = await stripe.createConnectedAccount({ name: body.name ?? slug, email: body.email });
      await setPayments({ stripeAccountId: acct.id });
      const link = await stripe.accountLink(acct.id, `${origin}/t/${slug}/admin`, `${origin}/t/${slug}/admin`);
      return json({ account: acct.id, onboardingUrl: link.url });
    }
    if (action === 'stripe/onboarding-link') {
      if (!body.account) return json({ error: 'account needed' }, 400);
      const link = await stripe.accountLink(body.account, `${origin}/t/${slug}/admin`, `${origin}/t/${slug}/admin`);
      return json({ onboardingUrl: link.url });
    }
    if (action === 'stripe/reader') {
      // Register a reader (Stripe S700) on the truck's account. body: { registrationCode, label, account?, address }
      const onAcct = stripe.as(body.account || undefined);
      let location = body.locationId as string | undefined;
      if (!location) {
        const a = body.address ?? {};
        if (!a.line1 || !a.city || !a.state || !a.postal) return json({ error: 'address {line1, city, state, postal} needed for the reader location' }, 400);
        location = (await onAcct.createLocation({ name: body.label ?? slug, ...a })).id;
      }
      const reader = await onAcct.registerReader({ code: body.registrationCode, label: body.label ?? `${slug} kiosk`, location: location! });
      const res = await setPayments({ readerId: reader.id, locationId: location, stripeAccountId: body.account || undefined, mode: 'stripe' });
      return json({ reader: reader.id, location, payments: await res.json() });
    }
  } catch (e) {
    if (e instanceof StripeError) return json({ error: e.message, code: e.code }, e.status);
    throw e;
  }
  return json({ error: 'Not found' }, 404);
}

async function stripeWebhook(req: Request, env: Env): Promise<Response> {
  const payload = await req.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verifyWebhook(payload, req.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: 'Bad signature' }, 400);
  }
  const ev = JSON.parse(payload);
  const slug = ev?.data?.object?.metadata?.tenant;
  if (!ev.type?.startsWith('payment_intent.') || !slug || !SLUG.test(slug)) return json({ ignored: true });
  return forward(env, slug, '/stripe-event', req, 'platform', ev);
}
