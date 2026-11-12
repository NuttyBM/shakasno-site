// Cloudflare Pages Function: receives the contact / event quote form.
// Forwards each submission as JSON to FORM_WEBHOOK_URL (e.g. a GoHighLevel inbound webhook,
// Zapier, Make, or Slack). Set it in Cloudflare: Pages project → Settings → Variables and secrets.
// Without it, the form answers with a friendly "please call us" error.

interface Env { FORM_WEBHOOK_URL?: string }

const clean = (v: FormDataEntryValue | null, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const form = await request.formData();
  const back = (q: string) => Response.redirect(new URL(`/contact-us?${q}#main`, request.url).href, 303);

  // Honeypot: bots fill hidden fields. Pretend success.
  if (clean(form.get('company_website'))) return Response.redirect(new URL('/thanks', request.url).href, 303);

  const data = {
    kind: clean(form.get('kind'), 20) || 'contact',
    name: clean(form.get('name'), 200),
    email: clean(form.get('email'), 200),
    phone: clean(form.get('phone'), 40),
    event_date: clean(form.get('event_date'), 20),
    event_type: clean(form.get('event_type'), 100),
    guests: clean(form.get('guests'), 10),
    message: clean(form.get('message')),
    sms_consent: form.get('sms_consent') === 'yes',
    source: 'shakasnoatx.com',
    submitted_at: new Date().toISOString(),
  };

  if (!data.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return back('error=missing');
  if (!env.FORM_WEBHOOK_URL) return back('error=offline');

  const res = await fetch(env.FORM_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) return back('error=send');
  return Response.redirect(new URL('/thanks', request.url).href, 303);
};
