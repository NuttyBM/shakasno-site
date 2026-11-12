// All business content lives here. Edit this file, not the page markup.
// Source: scraped from the old shakasnoatx.com (LeadConnector/GoHighLevel) on 2026-11-12.
// Items marked TODO were missing or unreadable on the old site: confirm with the owner.

export const business = {
  name: 'Shaka Sno ATX',
  shortName: 'Shaka Sno',
  tagline: 'Hawaiian shave ice in South Austin',
  description:
    'Indulge in the sweetest moments at Shaka Sno, where every shave ice is crafted with love and premium ingredients.',
  heroBlurb:
    'Refreshing, fluffy Hawaiian shave ice made with high-quality ingredients. Family-owned and local to South Austin.',
  phone: '512-994-0687',
  phoneHref: 'tel:+15129940687',
  smsHref: 'sms:+15129940687',
  // TODO: the old site hid the email behind Cloudflare email protection. Fill in the real address.
  email: '',
  address: {
    street: '12915 Nutty Brown Rd.',
    city: 'Austin',
    region: 'TX',
    zip: '78737',
  },
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=12915+Nutty+Brown+Rd+Austin+TX+78737',
  social: {
    instagram: 'https://www.instagram.com/shakasnoatx/',
    facebook: 'https://www.facebook.com/ShakaSnoATX',
  },
  giftCards: {
    buy: 'https://app.squareup.com/gift/MLMS3G9Y1XGF1/order',
    balance: 'https://app.squareup.com/gift/MLMS3G9Y1XGF1/check-balance',
  },
};

// TODO: the old site had an empty HOURS heading on every page. Add the real schedule here.
// Leave the array empty to show the "check Instagram for today's hours" message instead.
export const hours: { days: string; time: string }[] = [];
export const hoursNote = 'Hours change with the weather and the season. Follow us on Instagram for pop-up openings and today\'s hours.';

export type Treat = { name: string; slug: string; flavors: string; toppings: string; image: string; alt: string };

export const favorites: Treat[] = [
  {
    name: 'Shaka Sno Rainbow',
    slug: 'rainbow',
    flavors: 'Strawberry, banana and blue raspberry',
    toppings: 'Stuffed with vanilla ice cream, topped with fresh strawberries and a snowcap',
    image: '/images/rainbow.png',
    alt: 'Shaka Sno Rainbow shave ice',
  },
  {
    name: 'Sunset on the Peach',
    slug: 'sunset-on-the-peach',
    flavors: 'Peach and strawberry',
    toppings: 'Stuffed with vanilla ice cream, snowcap and fresh peach slices',
    image: '/images/sunset-on-the-peach.png',
    alt: 'Sunset on the Peach shave ice',
  },
  {
    name: 'Hawaiian Delight',
    slug: 'hawaiian-delight',
    flavors: 'Piña colada and vanilla',
    toppings: 'Stuffed with vanilla ice cream, snowcap and toasted coconut',
    image: '/images/hawaiian-delight.png',
    alt: 'Hawaiian Delight shave ice',
  },
  {
    name: 'Cherry Bomb',
    slug: 'cherry-bomb',
    flavors: 'Cherry and vanilla',
    toppings: 'Stuffed with vanilla ice cream and a snowcap',
    image: '/images/cherry-bomb.png',
    alt: 'Cherry Bomb shave ice',
  },
];

export const special = {
  title: 'Limited-time special of the month',
  // TODO: the old site showed this only as an image. Add the name and description so it's readable.
  name: '',
  description: 'Stay tuned for new specials coming soon.',
  image: '/images/special.png',
  alt: 'Shaka Sno special of the month',
};

// TODO: the old /menu page showed the whole menu as a single image. Transcribe it into
// `menuSections` so customers (and Google) can read it. Until then the image is shown.
export const menuImage = { src: '/images/menu-board.png', alt: 'Shaka Sno full menu board' };
export const menuSections: { title: string; note?: string; items: { name: string; price?: string; desc?: string }[] }[] = [];

export const glossary = [
  { term: 'Stuffed', meaning: 'Served over a scoop of ice cream hidden in the bottom of the bowl.' },
  { term: 'Snowcap', meaning: 'Drizzled with sweetened condensed milk on top.' },
  { term: 'Sugar-free', meaning: 'Some flavors are made with monk fruit syrup and no artificial sweeteners.' },
  { term: 'Dye-free', meaning: 'Several natural flavors are colored without artificial dyes.' },
];

export const faqs = [
  {
    q: 'What is Hawaiian shave ice?',
    a: 'Hawaiian shave ice is a traditional frozen treat made from ice shaved so fine it feels like fresh snow, so it soaks up the syrup instead of letting it pool at the bottom. It traces its roots to Japanese kakigōri, brought to Hawaii by plantation workers.',
  },
  {
    q: 'What do "stuffed" and "snowcap" mean?',
    a: '"Stuffed" means your shave ice is served over a scoop of ice cream. "Snowcap" means it is topped with sweetened condensed milk.',
  },
  {
    q: 'Do you have sugar-free or dye-free options?',
    a: 'Yes. Some of our sugar-free flavors use monk fruit syrup with no artificial sweeteners, and several natural flavors are colored without artificial dyes. Just ask at the window.',
  },
  {
    q: 'Are you nut-free?',
    a: 'We don\'t use nuts, and a full ingredient list is available on request.',
  },
  {
    q: 'Can I book Shaka Sno for a private event?',
    a: 'Yes. We\'re usually set up at our regular spot on Nutty Brown Rd., but we can be booked for private events, including school fundraisers, depending on availability.',
  },
];

export const events = {
  headline: 'Bring Hawaiian shave ice to your next event',
  intro: 'Our self-contained trailer rolls up, sets up fast, and serves a crowd. Book early: dates fill fast.',
  types: [
    'School functions',
    'Corporate and employee events',
    'Sports and community gatherings',
    'Milestone parties',
    'Celebrations and weddings',
  ],
  packages: [
    { name: 'Flat event quote', price: 'Custom quote', desc: 'All-inclusive pricing for your event. Your guests eat free.' },
    { name: 'Simple limited menu', price: '$4 each', desc: 'Small bowl, classic flavors. Quick lines for big crowds.' },
    { name: 'Full menu', price: 'Ask for pricing', desc: 'All our favorite flavors and toppings.' },
    { name: 'Fundraiser', price: 'Give-back', desc: 'A percentage of every sale goes back to your school or group.' },
  ],
  why: [
    { title: 'Family-owned', desc: 'Local to South Austin.' },
    { title: '100–150 servings an hour', desc: 'Lines move fast, even at a packed event.' },
    { title: 'Self-contained trailer', desc: 'Minimal setup needed on your end.' },
    { title: 'Allergy-conscious', desc: 'No nuts. Ingredient list available.' },
    { title: 'Fully insured', desc: 'Certificate of insurance (COI) on request.' },
  ],
};

export const jobs = 'Want to join the crew? Get in touch for an application.';

export const nav = [
  { label: 'Menu', href: '/menu' },
  { label: 'Events', href: '/events' },
  { label: 'Gift Cards', href: '/giftcards' },
  { label: 'Contact', href: '/contact-us' },
];
