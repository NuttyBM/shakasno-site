// Minimal Stripe REST client for Terminal (server-driven) and Connect. No SDK, so it runs on Workers as is.
// Card data never touches this code: the reader talks to Stripe directly.
import { hmacHex, safeEqual } from './auth';

interface Params { [key: string]: string | number | boolean | undefined | Params | (string | number)[] }

function encode(params: Params, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(x))}`));
    else if (typeof v === 'object') out.push(...encode(v, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export class StripeError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

export class Stripe {
  constructor(private key: string, private base = 'https://api.stripe.com', private account?: string) {}

  /** Same client, acting on a connected account (direct charges). */
  as(account?: string): Stripe { return new Stripe(this.key, this.base, account); }

  get testMode(): boolean { return this.key.startsWith('sk_test_') || this.key.startsWith('rk_test_'); }

  async call<T = any>(method: 'GET' | 'POST' | 'DELETE', path: string, params: Params = {}, idempotencyKey?: string): Promise<T> {
    const body = encode(params).join('&');
    const headers: Record<string, string> = { authorization: `Bearer ${this.key}` };
    if (this.account) headers['stripe-account'] = this.account;
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    let url = `${this.base}/v1${path}`;
    let init: RequestInit = { method, headers };
    if (method === 'GET') { if (body) url += `?${body}`; }
    else { headers['content-type'] = 'application/x-www-form-urlencoded'; init.body = body; }
    const res = await fetch(url, init);
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new StripeError(json?.error?.message ?? `Stripe ${res.status}`, res.status, json?.error?.code);
    return json as T;
  }

  createCardPresentIntent(p: { amount: number; orderId: string; tenant: string; number: number; feeCents?: number; description: string }) {
    return this.call('POST', '/payment_intents', {
      amount: p.amount,
      currency: 'usd',
      payment_method_types: ['card_present'],
      capture_method: 'automatic',
      description: p.description,
      application_fee_amount: p.feeCents && this.account ? p.feeCents : undefined,
      metadata: { order_id: p.orderId, tenant: p.tenant, order_number: p.number },
    }, `pi-${p.orderId}`);
  }

  processOnReader(readerId: string, paymentIntentId: string) {
    return this.call('POST', `/terminal/readers/${readerId}/process_payment_intent`, { payment_intent: paymentIntentId });
  }

  cancelReaderAction(readerId: string) { return this.call('POST', `/terminal/readers/${readerId}/cancel_action`); }
  getReader(readerId: string) { return this.call('GET', `/terminal/readers/${readerId}`); }
  getPaymentIntent(id: string) { return this.call('GET', `/payment_intents/${id}`); }
  cancelPaymentIntent(id: string) { return this.call('POST', `/payment_intents/${id}/cancel`); }

  /** Test mode only: makes a simulated reader "see" a test card. */
  simulateTap(readerId: string) {
    return this.call('POST', `/test_helpers/terminal/readers/${readerId}/present_payment_method`);
  }

  createLocation(p: { name: string; line1: string; city: string; state: string; postal: string }) {
    return this.call('POST', '/terminal/locations', {
      display_name: p.name,
      address: { line1: p.line1, city: p.city, state: p.state, postal_code: p.postal, country: 'US' },
    });
  }

  registerReader(p: { code: string; label: string; location: string }) {
    return this.call('POST', '/terminal/readers', { registration_code: p.code, label: p.label, location: p.location });
  }

  // Connect: a truck gets its own Stripe account; money goes straight to it, Bright Lane can take a fee.
  createConnectedAccount(p: { name: string; email?: string }) {
    return this.call('POST', '/accounts', {
      type: 'express',
      country: 'US',
      email: p.email,
      business_profile: { name: p.name, mcc: '5814' }, // 5814 = fast food restaurants
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
    });
  }

  accountLink(account: string, refreshUrl: string, returnUrl: string) {
    return this.call('POST', '/account_links', { account, refresh_url: refreshUrl, return_url: returnUrl, type: 'account_onboarding' });
  }
}

/** Checks the Stripe-Signature header on a webhook (v1 scheme, 5 minute tolerance). */
export async function verifyWebhook(payload: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return header.split(',').some((p) => p.startsWith('v1=') && safeEqual(p.slice(3), expected));
}
