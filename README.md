# Shaka Sno ATX website

Rebuild of shakasnoatx.com (currently a LeadConnector / GoHighLevel funnel) as a fast static site on Cloudflare Workers (static assets + a small Worker for the form). Hawaiian shave ice trailer at 12915 Nutty Brown Rd., Austin, TX 78737.

## Stack & commands

- Astro 7 + Tailwind CSS v4, static output → `dist/`, served by a Cloudflare Worker (`wrangler.jsonc`, same setup as dkd-roofing-site). Node 22.23.4+.
- `npm install` · `npm run dev` (http://localhost:4321) · `npm run build` · `npm run preview`
- `npm run build` first runs `scripts/fetch-images.mjs`, which downloads the original photos from the old site's CDN into `public/images/` if they're missing. **Run it once on a computer with normal internet and commit `public/images/`** so the site stops depending on the old host.
- `npm run dev:worker`: builds and runs the site with the contact form Worker at http://localhost:8788 (put `FORM_WEBHOOK_URL=...` in `.dev.vars` to test). `npm run deploy` deploys from your own machine.

## Self-order kiosk

`kiosk/` is a separate Cloudflare Worker (`truck-kiosk`): customer kiosk, trailer order screen and owner page, built for many trucks. See `kiosk/README.md`.

## Where things live

- `src/data/site.ts`: **all business content** (phone, address, hours, signature bowls, special, FAQ, event packages, gift card links). Edit here, not in page markup. `TODO` comments mark content the old site was missing.
- `src/layouts/Site.astro`: header, footer, mobile Call / Directions / Book bar, SEO tags and LocalBusiness schema.
- `src/pages/`: `/`, `/menu`, `/events`, `/giftcards`, `/contact-us`, `/thanks`, `/privacy-policy`, `404`, `sitemap.xml`.
- `worker/index.ts`: Worker entry; sends `/api/contact` to `worker/contact.ts`, everything else to the built site. The form handler forwards each submission as JSON to `FORM_WEBHOOK_URL`.
- `public/_redirects`: 301s from old URLs (`/home`, `/events-383196`). `public/_headers`: security and cache headers.
- `ss-reference/`: inventory of the old site (text, links, image sources).

## Design: "Island Stand"

- Colors (tokens in `src/styles/global.css`): `logo-teal` (#43b6b5, sampled from the logo) for header, page banners and footer with dark `ink` text; `ocean-950/900/ocean` deep teals, `lagoon`, `hibiscus` (main CTA), `banana` (secondary CTA), `sand`/`shell` backgrounds, `ink` text.
- Rainbow stripe motif (strawberry / banana / blue raspberry) from the signature Shaka Sno Rainbow bowl.
- Mascot: `public/mascot.svg`, a happy rainbow shave ice throwing a shaka (based on the logo). Used on the 404 and thanks pages.
- Type: Fredoka (headings, rounded and friendly), Nunito (body).
- Mobile-first: check every page at 390px.

## Deploy to Cloudflare (Workers)

The Worker `shakasno-site` is connected to this repo (Workers & Pages → shakasno-site → Settings → Build). Every push to `main` builds and deploys.
- Build command: `npm run build` · Deploy command: `npx wrangler deploy` · Node version comes from `.node-version` (Astro 7 needs 22.23.4+).
- Preview URL: `shakasno-site.<account>.workers.dev` (enabled in `wrangler.jsonc`).
- Settings → Variables and secrets: add `FORM_WEBHOOK_URL` (see below). `keep_vars` stops deploys from wiping it.
- When happy, Settings → Domains & Routes → add custom domain `shakasnoatx.com` (+ `www`) and point DNS away from LeadConnector.

### Contact form

The form posts to `/api/contact`, which sends JSON (`name, email, phone, kind, event_date, event_type, guests, message, sms_consent, source, submitted_at`) to `FORM_WEBHOOK_URL`. Easiest options:
- **GoHighLevel inbound webhook** (Automation → Workflow → Inbound Webhook trigger): keeps leads and SMS opt-ins flowing into the CRM you already use.
- Zapier / Make webhook → email, Google Sheet, etc.
Without the variable the form shows "please call or text us" instead of failing silently.

## Improvements over the old site

- **Speed:** static HTML on Cloudflare's edge instead of a heavy funnel builder; images cached a week, assets forever.
- **SEO:** real page titles and descriptions, canonical URLs, Open Graph, `IceCreamShop` + `FAQPage` structured data, sitemap, robots.txt, 301s from old URLs.
- **Mobile:** sticky Call / Directions / Book bar, tap-to-call everywhere, readable layout at 390px.
- **Events page converts better:** packages as cards, "why us" list, and a quote form that asks for date, event type and guest count up front.
- **Fixed broken bits:** Privacy Policy and Terms links pointed to example.com; nav logo linked to `/www.shakasnoatx.com`; HOURS heading was empty on every page; menu page had no menu text.
- **Accessibility:** alt text, skip link, focus styles, semantic headings, `details`-based FAQ that works without JS.
- **Content in one file** (`src/data/site.ts`), so updating the special or hours is a one-line change.

## Open questions (confirm with the owner)

1. **Menu:** the old `/menu` page is a single image. Transcribe it into `menuSections` (flavors, sizes, prices, toppings) so customers and Google can read it.
2. **Hours:** never listed on the old site. Add a regular schedule to `hours`, or keep the "check Instagram" message.
3. **Email:** hidden behind Cloudflare email protection on the old site. Add it to `business.email`.
4. **Special of the month:** only an image on the old site. Add its name and description.
5. **Event pricing:** confirm $4 limited-menu price and what the full menu costs per serving.
6. **Privacy policy:** `/privacy-policy` is a draft (needed for SMS/A2P compliance). Owner should review. The old site's Terms of Service link was a placeholder; add terms only if wanted.
7. **Location:** same address as Pickle Pit Stop. Worth cross-linking the two sites?
8. **Logo:** the old logo PNG is used as-is. A transparent / SVG version would look sharper.
