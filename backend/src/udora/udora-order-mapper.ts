import { ChannelParseError } from '../channels/channel.types';
import { parseCashInput } from '../drivers/cash';

// Pure translation of a Udora `orderItem` (GET /apiseller/orders/view) into the
// shape the importer writes. Nothing is invented: a field Udora did not send, or
// sent blank, is null. Money stays exact (strict decimal -> integer minor units,
// never floats, never rounded: an amount with more decimals than the currency has
// is refused, not guessed).
//
// Documented facts this relies on (seller-docs.flowwow.com, Udora Seller API):
//   - the order has NO total, NO delivery fee and NO order-level currency; each
//     product carries `cost` ("price within the order", a decimal string),
//     `count`, `price` (before discount), `discount` (integer percent) and
//     `currencyCode`. The order total is therefore the sum of cost x count.
//   - phones are '' while the order is New / Completed / cancelled (API FAQ).
//   - `address` separates the street from the details with ';'.
//   - `createdDate`, `deliveryDateFrom/To` are integers with no unit or timezone
//     documented: read as a Unix timestamp (UTC), seconds or milliseconds by
//     magnitude (udoraTimeUnit); the delivery date and slot are then shown in
//     the SHOP's timezone.
//   - `cost` is "Price within the order" (what the customer pays per unit, after
//     the discount); `price` is "Price before discounts" and `discount` the
//     integer percent. Requital charges `cost`; the others are kept for display.
//   - `message` is the postcard text; when present, Udora also adds a product
//     line carrying the postcard (it is imported as an ordinary line).

export interface UdoraLine {
  // offerId (the seller's own id) when set, else 'p:<Udora productId>'.
  externalItemId: string;
  offerId: string | null;
  productId: number | null;
  name: string;
  quantity: number;
  costMinor: number;
  priceMinor: number | null;
  discountPercent: number | null;
  vat: string | null;
}

export interface UdoraContact {
  name: string | null;
  phone: string | null;
}

export interface UdoraOrderData {
  id: number;
  shopId: number;
  status: number;
  createdAt: Date | null;
  deliveryType: number | null;
  deliveryTimeType: number | null;
  deliveryFrom: Date | null;
  deliveryTo: Date | null;
  addressLines: string[];
  courierInfo: string | null;
  shopAdditionalInfo: string | null;
  comment: string | null;
  postcard: string | null;
  photoBeforeUrl: string | null;
  photoAfterUrl: string | null;
  sourceHost: string | null;
  currency: string;
  lines: UdoraLine[];
  totalMinor: number;
  user: UdoraContact;
  recipient: UdoraContact;
}

// Statuses (docs enum) plus 6 and 9, which the API FAQ calls cancelled.
export const UDORA_STATUS_LABELS: Record<number, string> = {
  1: 'New',
  2: 'Accepted',
  3: 'Completed',
  4: 'Handed over for delivery',
  5: 'Before-delivery photo',
  6: 'Cancelled',
  7: 'Waiting for pickup at the shop',
  9: 'Cancelled',
  10: 'Assembled (post)',
  11: 'Being delivered by post',
  12: 'Waiting at the post office',
};

export function udoraStatusLabel(status: number | null): string {
  if (status === null) return 'Unknown';
  return UDORA_STATUS_LABELS[status] ?? `Status ${status}`;
}

export function isUdoraCancelledStatus(status: number | null): boolean {
  return status === 6 || status === 9;
}

export const UDORA_DELIVERY_TYPE_LABELS: Record<number, string> = {
  0: 'Courier not selected',
  1: "Seller's courier",
  2: "Seller's own delivery",
  4: 'Pickup',
  5: 'Udora delivery',
  10: 'Walking courier',
  11: 'Car courier',
  12: 'Courier using transport',
  20: 'Florist on foot',
  21: 'Florist by car',
  22: 'Florist using transport',
  23: 'Yandex Delivery',
  24: 'Florist by bicycle',
  26: 'Gett delivery',
  32: 'SberMarket',
  33: 'Magnit',
  34: 'Digital product',
};

export const UDORA_TIME_TYPE_LABELS: Record<number, string> = {
  0: 'Agree the time with the recipient',
  1: 'As soon as possible',
  2: 'Within a time interval',
};

// Who takes the order to the customer. The shop delivers it itself for these
// types; for pickup, a third-party / Udora courier collecting from the shop and
// digital products the order is 'pickup' in Requital, so it never reaches the
// driver dispatch lists (the same rule the marketplace framework applies).
const MERCHANT_DELIVERS = new Set([0, 1, 2, 10, 11, 12, 20, 21, 22, 24]);

export function orderTypeFor(
  deliveryType: number | null,
): 'delivery' | 'pickup' {
  return deliveryType === null || MERCHANT_DELIVERS.has(deliveryType)
    ? 'delivery'
    : 'pickup';
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? Array.from(t).slice(0, max).join('') : null;
};

const posInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;

// Udora documents createdDate / deliveryDateFrom / deliveryDateTo as integers
// with no unit and no timezone. A Unix timestamp is UTC by definition, so the
// only open question is seconds vs milliseconds, decided by magnitude: a value
// that reads as a date between 2001-09-09 and 2100 in seconds is seconds, one
// that does in milliseconds is milliseconds; anything else (0, negative, a
// date-like 20261201, a value from 1970 or past 2100) is unknown, never guessed.
const SECONDS_MIN = 1_000_000_000; // 2001-09-09
const SECONDS_MAX = 4_102_444_800; // 2100-01-01
export function udoraTimeUnit(v: unknown): 'seconds' | 'milliseconds' | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v))
    return null;
  if (v >= SECONDS_MIN && v < SECONDS_MAX) return 'seconds';
  if (v >= SECONDS_MIN * 1000 && v < SECONDS_MAX * 1000) return 'milliseconds';
  return null;
}

export function udoraTime(v: unknown): Date | null {
  const unit = udoraTimeUnit(v);
  if (unit === null) return null;
  const n = v as number;
  return new Date(unit === 'seconds' ? n * 1000 : n);
}

// Udora status -> the Requital status the order should at least have (theory
// review A1). Requital only ever moves an order FORWARD to follow Udora; it never
// moves one back. null = nothing to mirror (New, or a status we do not know).
// 6 and 9 are cancelled (API FAQ; not in the reference enum).
export type MirroredStatus =
  'confirmed' | 'preparing' | 'out_for_delivery' | 'delivered' | 'cancelled';
export function mirroredRequitalStatus(
  udoraStatus: number | null,
): MirroredStatus | null {
  switch (udoraStatus) {
    case 2: // Accepted
    case 5: // Before-delivery photo
      return 'confirmed';
    case 7: // Waiting for the customer at the shop
    case 10: // Postal: assembled
      return 'preparing';
    case 4: // Handed over for delivery
    case 11: // Postal: being delivered
    case 12: // Postal: waiting at the post office
      return 'out_for_delivery';
    case 3: // Completed
      return 'delivered';
    case 6:
    case 9:
      return 'cancelled';
    default:
      return null;
  }
}

// How far along Udora's own flow a status is (New, Accepted, the in-between
// steps, handed over / posted, Completed, cancelled). Udora never moves an order
// back, so a read that reports an EARLIER status than the one already stored
// (a stale answer, e.g. just after our own accept) is not stored. null = unknown.
export function udoraStatusRank(status: number | null): number | null {
  switch (status) {
    case 1:
      return 0;
    case 2:
      return 1;
    case 5:
    case 7:
    case 10:
      return 2;
    case 4:
    case 11:
    case 12:
      return 3;
    case 3:
      return 4;
    case 6:
    case 9:
      return 5;
    default:
      return null;
  }
}

// Udora statuses after which nothing more happens to the order.
export function isUdoraFinalStatus(status: number | null): boolean {
  return status === 3 || isUdoraCancelledStatus(status);
}

// "ул. Ленина, 1; кв. 5, подъезд 2" -> ["ул. Ленина, 1", "кв. 5, подъезд 2"].
export function splitAddress(address: unknown): string[] {
  if (typeof address !== 'string') return [];
  return address
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .slice(0, 10);
}

function contact(v: unknown): UdoraContact {
  const o = obj(v);
  return { name: text(o.name, 191), phone: text(o.phone, 64) };
}

// `fallbackCurrency`: the Udora shop's currency from POST /apiseller/shops, used
// only when no product line states one.
export function parseUdoraOrder(
  raw: unknown,
  fallbackCurrency: string | null,
): UdoraOrderData {
  const o = obj(raw);
  const id = posInt(o.id);
  const shopId = posInt(o.shopId);
  const status =
    typeof o.status === 'number' && Number.isInteger(o.status)
      ? o.status
      : null;
  if (id === null || shopId === null || status === null) {
    throw new ChannelParseError(
      'Udora order is missing its id, shopId or status',
    );
  }
  const products = Array.isArray(o.products) ? o.products : [];
  if (products.length === 0 || products.length > 200) {
    throw new ChannelParseError('Udora order has no products (or too many)');
  }
  const codes = new Set<string>();
  for (const p of products) {
    const c = obj(p).currencyCode;
    if (typeof c === 'string' && /^[A-Z]{3}$/.test(c)) codes.add(c);
  }
  if (codes.size > 1) {
    throw new ChannelParseError('Udora order lines carry different currencies');
  }
  const currency = codes.size === 1 ? [...codes][0] : fallbackCurrency;
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    throw new ChannelParseError('Udora order currency is unknown');
  }
  const lines: UdoraLine[] = products.map((p, i) => {
    const l = obj(p);
    const quantity = posInt(l.count);
    if (quantity === null || quantity > 10_000) {
      throw new ChannelParseError(`Udora line ${i + 1} has no valid count`);
    }
    const costMinor =
      typeof l.cost === 'string' ? parseCashInput(l.cost, currency) : null;
    if (costMinor === null) {
      throw new ChannelParseError(
        `Udora line ${i + 1} has no exact cost in ${currency}`,
      );
    }
    const priceMinor =
      typeof l.price === 'string' ? parseCashInput(l.price, currency) : null;
    const discountPercent =
      typeof l.discount === 'string' && /^\d{1,3}$/.test(l.discount)
        ? Number(l.discount)
        : null;
    const offerId = text(l.offerId, 50);
    const productId = posInt(l.productId);
    const externalItemId =
      offerId ?? (productId !== null ? `p:${productId}` : null);
    if (!externalItemId) {
      throw new ChannelParseError(
        `Udora line ${i + 1} has neither offerId nor productId`,
      );
    }
    return {
      externalItemId,
      offerId,
      productId,
      name: text(l.name, 191) ?? 'Udora item',
      quantity,
      costMinor,
      priceMinor,
      discountPercent,
      vat: text(l.vat, 8),
    };
  });
  let total = 0n;
  for (const l of lines) total += BigInt(l.costMinor) * BigInt(l.quantity);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ChannelParseError('Udora order total is out of range');
  }
  return {
    id,
    shopId,
    status,
    createdAt: udoraTime(o.createdDate),
    deliveryType:
      typeof o.deliveryType === 'number' && Number.isInteger(o.deliveryType)
        ? o.deliveryType
        : null,
    deliveryTimeType:
      typeof o.deliveryTimeType === 'number' &&
      [0, 1, 2].includes(o.deliveryTimeType)
        ? o.deliveryTimeType
        : null,
    deliveryFrom: udoraTime(o.deliveryDateFrom),
    deliveryTo: udoraTime(o.deliveryDateTo),
    addressLines: splitAddress(o.address),
    courierInfo: text(o.courierInfo, 2000),
    shopAdditionalInfo: text(o.shopAdditionalInfo, 2000),
    comment: text(o.comment, 2000),
    postcard: text(o.message, 2000),
    photoBeforeUrl: text(o.photoBeforeUrl, 1000),
    photoAfterUrl: text(o.photoAfterUrl, 1000),
    sourceHost: text(o.sourceHost, 64),
    currency,
    lines,
    totalMinor: Number(total),
    user: contact(o.user),
    recipient: contact(o.recipient),
  };
}

// Requital's deliveryDate key and slot label, in the SHOP's timezone. Only an
// interval order (time type 2) with both ends known gets a slot.
export function deliveryWindow(
  d: Pick<UdoraOrderData, 'deliveryFrom' | 'deliveryTo' | 'deliveryTimeType'>,
  timezone: string,
): { date: string | null; slot: string | null } {
  if (!d.deliveryFrom) return { date: null, slot: null };
  let date: string | null = null;
  let tz = timezone;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d.deliveryFrom);
  } catch {
    tz = 'UTC';
  }
  date = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d.deliveryFrom);
  if (d.deliveryTimeType !== 2 || !d.deliveryTo) return { date, slot: null };
  // Same "9:00 AM - 11:00 AM" shape as the storefront slots (time-slots.ts).
  const fmt = (x: Date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(x);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  return { date, slot: `${fmt(d.deliveryFrom)} - ${fmt(d.deliveryTo)}` };
}

// What staff read in the order's notes: the customer's comment and Udora's note
// for the shop, labelled. The courier note is shown separately on the order.
export function udoraNotes(
  d: Pick<UdoraOrderData, 'comment' | 'shopAdditionalInfo'>,
): string | null {
  const parts: string[] = [];
  if (d.comment) parts.push(`Customer comment: ${d.comment}`);
  if (d.shopAdditionalInfo)
    parts.push(`Note for the shop: ${d.shopAdditionalInfo}`);
  return parts.length ? parts.join('\n') : null;
}
