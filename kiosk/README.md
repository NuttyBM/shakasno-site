# Truck kiosk

Self-order kiosk for food trucks: customers order and pay on a tablet, the crew sees orders on a trailer screen and only hands them out. Built for Shaka Sno first and set up for many trucks from day one, so it can be offered to other trucks (Bright Lane).

One Cloudflare Worker serves every truck. Each truck ("tenant") has its own Durable Object holding its settings, menu and orders, and its own Stripe account through Stripe Connect.

## Screens (per truck)

| Address | Device | What it does |
|---|---|---|
| `/t/<truck>/kiosk` | Customer tablet | Pick items and flavors, tip, pay by card on the reader or choose "cash at the window". Shows the order number. Resets after 90 s idle. |
| `/t/<truck>/kds` | Trailer screen | Live orders over a WebSocket. Cash orders show as **Cash due** until the crew taps **Got the cash**; paid orders show under **Make these** until **Handed out**. Sold-out switches. Beeps on new orders. |
| `/t/<truck>/board` | Optional TV | "Making" and "Ready!" numbers. |
| `/t/<truck>/admin` | Owner's phone | Sales by day or by event (card vs cash, tips, tax, school give-back %, flavor counts, orders by hour), menu editor, settings, PINs. |

Each device logs in once with a PIN (staff PIN for kiosk/kds/board, owner PIN for admin) and stays logged in for 120 days.

## Payments

- **Demo mode** (default): no real charges. Card orders go through after 4 seconds or with the test button. Use it to practice.
- **Stripe mode**: server-driven Stripe Terminal with a **Stripe Reader S700**. The Worker creates a card-present PaymentIntent on the truck's connected account (with an optional Bright Lane `application_fee_amount`) and pushes it to the reader. Card data never touches this code. Payment status is polled by the kiosk and also updated by the webhook. Declined cards can be retried or switched to cash; switching cancels the card payment.
- Cash orders cost nothing to process and are only "paid" once staff confirm they took the cash.

## Run it locally

```sh
cd kiosk
npm install
cp .dev.vars.example .dev.vars   # set AUTH_SECRET and PLATFORM_KEY
npm run dev                      # http://localhost:8790
PLATFORM_KEY=<same as .dev.vars> npm run seed   # creates the "shakasno" truck (staff PIN 1111, owner PIN 9999)
```

Then open http://localhost:8790/t/shakasno/kiosk, `/kds` and `/admin`. `npm test` runs the end-to-end test against a fake Stripe server (no account needed). `npm run check` type-checks.

## Deploy (Cloudflare)

1. Workers & Pages → Create → connect this repo, **root directory `kiosk`**, build command empty, deploy command `npx wrangler deploy`. It deploys as a separate Worker named `truck-kiosk`, next to the website.
2. Settings → Variables and secrets: `AUTH_SECRET` and `PLATFORM_KEY` (long random strings), later `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
3. Create Shaka Sno on the live Worker with real PINs: `STAFF_PIN=.... OWNER_PIN=.... PLATFORM_KEY=... node scripts/seed.mjs https://truck-kiosk.<account>.workers.dev`
4. Optional: add a custom domain like `order.shakasnoatx.com` or a Bright Lane domain.

## Stripe setup (once)

1. Create the platform Stripe account (Bright Lane) and turn on **Connect** (Express accounts). Use test keys first.
2. Add a Connect webhook pointing at `https://<worker>/api/stripe/webhook` for `payment_intent.succeeded` and `payment_intent.payment_failed` on connected accounts; save its signing secret as `STRIPE_WEBHOOK_SECRET`.
3. For each truck (Bright Lane admin API, `Authorization: Bearer $PLATFORM_KEY`):
   - `POST /api/platform/tenants/<truck>/stripe/account` with `{"name","email"}` → returns an onboarding link the owner fills in (bank account, tax ID).
   - Turn on the S700, get its registration code, then `POST /api/platform/tenants/<truck>/stripe/reader` with `{"registrationCode","label","account":"acct_...","address":{"line1","city","state","postal"}}`. This switches the truck to Stripe mode. In test mode Stripe offers simulated readers; see Stripe's Terminal docs for the current simulated registration code.
   - Optional Bright Lane fee: `POST /api/platform/tenants/<truck>/payments` with `{"applicationFeeBps": 50}` (0.5%) and/or `{"applicationFeeFixedCents": 5}`.
4. To run Shaka Sno on the platform account itself (no Connect), skip the account step and leave `account` out when registering the reader.

## New truck

`POST /api/platform/tenants` with `{ slug, staffPin, ownerPin, settings, menu }` (see `scripts/seed.mjs` for the shape). Put its logo or mascot under `public/brands/<truck>/` or use any image URL.

## Internet at events

Kiosk, reader and trailer screen all join the trailer's Wi-Fi (phone hotspot, Starlink later). The kiosk keeps the last menu on the tablet; if the connection drops it tells customers to order at the window, and the trailer screen reconnects on its own and falls back to polling. Stripe sells cellular service for readers as a backup.

## Open items (owner)

- School-event menu: which flavors, how many per mini (set to 1 to 3), other sizes and prices, toppings. Edit in the owner page.
- Sales tax rate and whether prices include it (set to 0%).
- A logo file for the welcome screen (the mascot is used for now).
- Which tip buttons to show (set to $1 and $2).

## Code

- `src/worker.ts`: routes, PIN login tokens, Bright Lane admin API, Stripe webhook.
- `src/tenant.ts`: the per-truck Durable Object (SQLite): menu, orders, pricing, payment flow, reports, live updates.
- `src/stripe.ts`: small Stripe REST client (Terminal + Connect) and webhook signature check.
- `public/`: plain HTML/JS/CSS, no build step. `common.js` has the shared API, login and live-feed code.
