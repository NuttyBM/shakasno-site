// Shared types for the kiosk Worker and the per-truck Durable Object.

export interface Env {
  ASSETS: Fetcher;
  TENANT: DurableObjectNamespace;
  AUTH_SECRET: string;
  PLATFORM_KEY: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_API_BASE?: string;
}

export type Role = 'staff' | 'owner';

/** One choice inside an option group, e.g. a flavor. */
export interface Option {
  id: string;
  name: string;
  priceCents: number; // extra charge, usually 0
  color?: string; // swatch shown on the kiosk
  soldOut?: boolean;
}

/** A set of choices an item can use, e.g. "Flavors: pick up to 3". */
export interface OptionGroup {
  id: string;
  name: string;
  min: number;
  max: number;
  options: Option[];
}

export interface Item {
  id: string;
  name: string;
  desc?: string;
  priceCents: number;
  image?: string;
  color?: string;
  soldOut?: boolean;
  hidden?: boolean;
  groupIds: string[];
}

export interface Menu {
  items: Item[];
  groups: OptionGroup[];
}

export interface Branding {
  name: string;
  logo?: string;
  mascot?: string;
  primary: string; // main brand color
  accent: string; // buttons
  background: string;
  text: string;
}

/** A tip button on the kiosk: a percent of the order or a flat amount. */
export interface TipChoice { label: string; percent?: number; cents?: number }

export interface Settings {
  branding: Branding;
  timezone: string;
  cashEnabled: boolean;
  tipChoices: TipChoice[]; // offered on the kiosk; empty = no tip screen
  taxRateBps: number; // 825 = 8.25%
  taxIncluded: boolean; // prices already include tax
  donationPct: number; // shown on reports (school fundraisers)
  currentEvent: string; // label stamped on each order, e.g. "Mills Elementary carnival"
  payments: {
    mode: 'demo' | 'stripe';
    stripeAccountId?: string; // connected account (acct_...); empty = platform account itself
    readerId?: string; // tmr_...
    locationId?: string; // tml_...
    applicationFeeBps?: number; // Bright Lane's cut per card sale, in basis points
    applicationFeeFixedCents?: number;
  };
}

export interface TenantConfig {
  slug: string;
  createdAt: string;
  staffPinHash: string;
  ownerPinHash: string;
  settings: Settings;
}

export type OrderStatus = 'paying' | 'cash_due' | 'paid' | 'done' | 'cancelled' | 'failed';

export interface OrderLine {
  itemId: string;
  name: string;
  qty: number;
  unitCents: number; // item + options
  options: { groupId: string; id: string; name: string; priceCents: number }[];
}

export interface Order {
  id: string;
  number: number;
  day: string; // YYYY-MM-DD in the truck's timezone
  event: string;
  status: OrderStatus;
  payWith: 'card' | 'cash';
  lines: OrderLine[];
  subtotalCents: number;
  taxCents: number; // added on top when prices exclude tax, else the included portion
  tipCents: number;
  totalCents: number;
  paymentIntentId?: string;
  failure?: string;
  createdAt: string;
  paidAt?: string;
  doneAt?: string;
}
