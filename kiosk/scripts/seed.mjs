// Creates (or with --replace, resets) a truck. Usage:
//   PLATFORM_KEY=... node scripts/seed.mjs [baseUrl] [--replace]
// Default base URL is the local dev server. PINs come from STAFF_PIN / OWNER_PIN (defaults are for local testing only).
const base = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:8790';
const replace = process.argv.includes('--replace');
const key = process.env.PLATFORM_KEY;
if (!key) { console.error('Set PLATFORM_KEY'); process.exit(1); }

// Shaka Sno, the first truck. Flavors are from the website's signature bowls.
// TODO(owner): confirm the school-event menu: which flavors, how many per mini, other sizes and prices, toppings.
// TODO(owner): sales tax rate and whether prices include it (left at 0%).
const shakasno = {
  slug: 'shakasno',
  staffPin: process.env.STAFF_PIN ?? '1111',
  ownerPin: process.env.OWNER_PIN ?? '9999',
  replace,
  settings: {
    branding: {
      name: 'Shaka Sno',
      mascot: '/brands/shakasno/mascot.png', // TODO(owner): add a logo file (PNG/SVG) and set `logo` if wanted
      primary: '#43b6b5',
      accent: '#e8466b',
      background: '#fff6e9',
      text: '#1b2a33',
    },
    timezone: 'America/Chicago',
    cashEnabled: true,
    tipChoices: [{ label: '$1', cents: 100 }, { label: '$2', cents: 200 }],
    taxRateBps: 0,
    taxIncluded: true,
    donationPct: 20,
    currentEvent: '',
    payments: { mode: 'demo' },
  },
  menu: {
    groups: [{
      id: 'flavors', name: 'Flavors', min: 1, max: 3,
      options: [
        { id: 'strawberry', name: 'Strawberry', priceCents: 0, color: '#e63946' },
        { id: 'banana', name: 'Banana', priceCents: 0, color: '#ffd23f' },
        { id: 'blue-raspberry', name: 'Blue Raspberry', priceCents: 0, color: '#2b8cff' },
        { id: 'cherry', name: 'Cherry', priceCents: 0, color: '#b5172f' },
        { id: 'peach', name: 'Peach', priceCents: 0, color: '#ffb27a' },
        { id: 'pina-colada', name: 'Piña Colada', priceCents: 0, color: '#fff3c4' },
        { id: 'vanilla', name: 'Vanilla', priceCents: 0, color: '#f6ead2' },
      ],
    }],
    items: [
      { id: 'mini', name: 'Mini shave ice', desc: 'Small bowl, your choice of flavors', priceCents: 400, color: '#43b6b5', groupIds: ['flavors'] },
    ],
  },
};

const res = await fetch(`${base}/api/platform/tenants`, {
  method: 'POST',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  body: JSON.stringify(shakasno),
});
console.log(res.status, await res.text());
