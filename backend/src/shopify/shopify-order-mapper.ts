import { minorUnitDecimals } from '../common/currency-minor-units';
import { ChannelParseError } from '../channels/channel.types';

// One internal shape for a Shopify order, built from either the REST-shaped
// webhook body (orders/create|updated|paid|cancelled) or a GraphQL `Order` node
// (backfill). Money is integer minor units in the order's SHOP currency, parsed
// from Shopify's decimal strings exactly (no floating point, never toFixed).
// null = Shopify did not say (unknown), never 0.
//
// Amounts used: the ORIGINAL order figures (total_price, subtotal, tax,
// discounts, shipping), i.e. what the customer was charged. Refunds are
// reflected by the payment status, not by re-pricing. INFERRED: Shopify's
// semantics of total_price after an order edit; current_* fields are not read.
export interface ShopifyOrderLine {
  lineId: string;
  externalItemId: string;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number | null;
  taxMinor: number | null;
  imageUrl: string | null;
}

export interface ShopifyAddress {
  name: string | null;
  phone: string | null;
  text: string;
  city: string | null;
}

export interface ShopifyOrderData {
  gid: string;
  legacyId: string;
  name: string | null;
  currency: string;
  createdAt: string | null;
  updatedAt: string | null;
  cancelledAt: string | null;
  // lower-case Shopify financial status: pending, authorized, partially_paid,
  // paid, partially_refunded, refunded, voided, expired (or null)
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  gatewayNames: string[];
  note: string | null;
  noteAttributes: { name: string; value: string }[];
  customer: {
    id: string | null;
    name: string | null;
    email: string | null;
    phone: string | null;
  };
  shipping: ShopifyAddress | null;
  lines: ShopifyOrderLine[];
  totals: {
    subtotalMinor: number | null;
    shippingMinor: number | null;
    taxMinor: number | null;
    discountMinor: number | null;
    totalMinor: number;
  };
}

const DECIMAL = /^(\d{1,15})(?:\.(\d{1,12}))?$/;

// "10.50" -> 1050 (AED); "10.505" -> 10505 (KWD). Extra fractional digits must
// be zeros: a figure Shopify reports that the currency cannot hold is refused
// (ChannelParseError -> the event is dead and visible), never rounded.
export function shopifyMoneyToMinor(
  value: unknown,
  currency: string,
): number | null {
  if (value === null || value === undefined || value === '') return null;
  const s = typeof value === 'number' ? String(value) : value;
  if (typeof s !== 'string') return null;
  const m = DECIMAL.exec(s.trim());
  if (!m) throw new ChannelParseError(`unreadable amount for ${currency}`);
  const decimals = minorUnitDecimals(currency);
  const frac = m[2] ?? '';
  if (/[^0]/.test(frac.slice(decimals))) {
    throw new ChannelParseError(`amount has more decimals than ${currency} allows`);
  }
  const minor = BigInt(m[1] + frac.slice(0, decimals).padEnd(decimals, '0'));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ChannelParseError('amount is too large');
  }
  return Number(minor);
}

function str(v: unknown, max = 500): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return s.length === 0 ? null : s.slice(0, max);
}

function idOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return v;
  if (typeof v === 'string') {
    const m = /^gid:\/\/shopify\/[A-Za-z]+\/(\d{1,20})$/.exec(v);
    if (m) return m[1];
  }
  return null;
}

function joinName(first: unknown, last: unknown, whole?: unknown): string | null {
  const w = str(whole, 191);
  if (w) return w;
  const n = [str(first, 95), str(last, 95)].filter(Boolean).join(' ');
  return n.length > 0 ? n : null;
}

function currencyOf(v: unknown): string {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(c)) throw new ChannelParseError('order has no currency');
  return c;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function addressText(a: Obj): string {
  return [
    str(a.address1, 255),
    str(a.address2, 255),
    str(a.city, 120),
    str(a.province, 120),
    str(a.zip, 40),
    str(a.country, 120),
  ]
    .filter(Boolean)
    .join(', ');
}

function attributes(v: unknown, keyName: 'name' | 'key'): { name: string; value: string }[] {
  return arr(v)
    .map((x) => obj(x))
    .map((x) => ({ name: str(x[keyName], 120), value: str(x.value, 1000) }))
    .filter((x): x is { name: string; value: string } => !!x.name && x.value !== null)
    .slice(0, 50);
}

function finish(o: ShopifyOrderData): ShopifyOrderData {
  if (o.lines.length === 0) throw new ChannelParseError('order has no line items');
  if (o.lines.length > 250) throw new ChannelParseError('order has too many line items');
  return o;
}

// The REST-shaped body Shopify posts to a webhook. Shop-currency amounts are read
// from `*_set.shop_money` when present, else the plain (shop currency) fields.
export function fromWebhookOrder(payload: unknown): ShopifyOrderData {
  const p = obj(payload);
  const legacyId = idOf(p.id);
  if (!legacyId) throw new ChannelParseError('order has no id');
  const currency = currencyOf(p.currency);
  const shop = (set: unknown, plain: unknown) => {
    const amount = obj(obj(set).shop_money).amount;
    return shopifyMoneyToMinor(amount ?? plain, currency);
  };
  const lines: ShopifyOrderLine[] = arr(p.line_items).map((raw, i) => {
    const l = obj(raw);
    const qty = Number(l.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000) {
      throw new ChannelParseError('line has an unreadable quantity');
    }
    const unit = shop(l.price_set, l.price);
    if (unit === null) throw new ChannelParseError('line has no price');
    const taxLines = arr(l.tax_lines).map((t) => obj(t));
    let tax: number | null = null;
    if (taxLines.length > 0) {
      tax = 0;
      for (const t of taxLines) {
        const v = shop(t.price_set, t.price);
        if (v === null) { tax = null; break; }
        tax += v;
      }
    }
    const variantId = idOf(l.variant_id);
    const productId = idOf(l.product_id);
    return {
      lineId: idOf(l.id) ?? `idx${i}`,
      externalItemId: variantId ? `variant:${variantId}` : productId ? `product:${productId}` : `title:${(str(l.title, 150) ?? 'item').toLowerCase()}`,
      title: str(l.title, 191) ?? 'Item',
      variantTitle: str(l.variant_title, 191),
      sku: str(l.sku, 120),
      quantity: qty,
      unitPriceMinor: unit,
      discountMinor: shop(l.total_discount_set, l.total_discount),
      taxMinor: tax,
      imageUrl: null,
    };
  }).filter((l) => l.quantity > 0);
  const sa = p.shipping_address ? obj(p.shipping_address) : null;
  const cust = obj(p.customer);
  return finish({
    gid: str(p.admin_graphql_api_id, 191) ?? `gid://shopify/Order/${legacyId}`,
    legacyId,
    name: str(p.name, 64),
    currency,
    createdAt: str(p.created_at, 40),
    updatedAt: str(p.updated_at, 40),
    cancelledAt: str(p.cancelled_at, 40),
    financialStatus: str(p.financial_status, 32)?.toLowerCase() ?? null,
    fulfillmentStatus: str(p.fulfillment_status, 32)?.toLowerCase() ?? null,
    gatewayNames: arr(p.payment_gateway_names).map((g) => str(g, 100)).filter((g): g is string => !!g).slice(0, 10),
    note: str(p.note, 5000),
    noteAttributes: attributes(p.note_attributes, 'name'),
    customer: {
      id: idOf(cust.id),
      name: joinName(cust.first_name, cust.last_name) ?? (sa ? joinName(sa.first_name, sa.last_name, sa.name) : null),
      email: str(cust.email ?? p.email ?? p.contact_email, 191),
      phone: str(cust.phone ?? p.phone, 40),
    },
    shipping: sa
      ? { name: joinName(sa.first_name, sa.last_name, sa.name), phone: str(sa.phone, 40), text: addressText(sa), city: str(sa.city, 120) }
      : null,
    lines,
    totals: {
      subtotalMinor: shop(p.subtotal_price_set, p.subtotal_price),
      shippingMinor: shop(p.total_shipping_price_set, undefined),
      taxMinor: shop(p.total_tax_set, p.total_tax),
      discountMinor: shop(p.total_discounts_set, p.total_discounts),
      totalMinor: (() => {
        const t = shop(p.total_price_set, p.total_price);
        if (t === null) throw new ChannelParseError('order has no total');
        return t;
      })(),
    },
  });
}

// The GraphQL fields the backfill asks for (see BACKFILL_QUERY).
export const ORDER_NODE_FIELDS = `
  id legacyResourceId name createdAt updatedAt cancelledAt
  displayFinancialStatus displayFulfillmentStatus paymentGatewayNames
  note customAttributes { key value } email phone
  customer { id firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
  shippingAddress { name firstName lastName phone address1 address2 city province zip country }
  subtotalPriceSet { shopMoney { amount currencyCode } }
  totalShippingPriceSet { shopMoney { amount currencyCode } }
  totalTaxSet { shopMoney { amount currencyCode } }
  totalDiscountsSet { shopMoney { amount currencyCode } }
  totalPriceSet { shopMoney { amount currencyCode } }
  lineItems(first: 100) { nodes {
    id title variantTitle sku quantity
    originalUnitPriceSet { shopMoney { amount } }
    totalDiscountSet { shopMoney { amount } }
    taxLines { priceSet { shopMoney { amount } } }
    image { url }
    product { id } variant { id }
  } }
`;

export function fromGraphqlOrder(node: unknown): ShopifyOrderData {
  const n = obj(node);
  const legacyId = idOf(n.legacyResourceId) ?? idOf(n.id);
  if (!legacyId) throw new ChannelParseError('order has no id');
  const totalSet = obj(obj(n.totalPriceSet).shopMoney);
  const currency = currencyOf(totalSet.currencyCode);
  const money = (set: unknown) => shopifyMoneyToMinor(obj(obj(set).shopMoney).amount, currency);
  const lines: ShopifyOrderLine[] = arr(obj(n.lineItems).nodes).map((raw, i) => {
    const l = obj(raw);
    const qty = Number(l.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000) {
      throw new ChannelParseError('line has an unreadable quantity');
    }
    const unit = money(l.originalUnitPriceSet);
    if (unit === null) throw new ChannelParseError('line has no price');
    const taxLines = arr(l.taxLines).map((t) => obj(t));
    let tax: number | null = null;
    if (taxLines.length > 0) {
      tax = 0;
      for (const t of taxLines) {
        const v = money(t.priceSet);
        if (v === null) { tax = null; break; }
        tax += v;
      }
    }
    const variantId = idOf(obj(l.variant).id);
    const productId = idOf(obj(l.product).id);
    const image = str(obj(l.image).url, 1000);
    return {
      lineId: idOf(l.id) ?? `idx${i}`,
      externalItemId: variantId ? `variant:${variantId}` : productId ? `product:${productId}` : `title:${(str(l.title, 150) ?? 'item').toLowerCase()}`,
      title: str(l.title, 191) ?? 'Item',
      variantTitle: str(l.variantTitle, 191),
      sku: str(l.sku, 120),
      quantity: qty,
      unitPriceMinor: unit,
      discountMinor: money(l.totalDiscountSet),
      taxMinor: tax,
      imageUrl: image && /^https:\/\//.test(image) ? image : null,
    };
  }).filter((l) => l.quantity > 0);
  const sa = n.shippingAddress ? obj(n.shippingAddress) : null;
  const cust = obj(n.customer);
  const lower = (v: unknown) => str(v, 32)?.toLowerCase() ?? null;
  const total = money(n.totalPriceSet);
  if (total === null) throw new ChannelParseError('order has no total');
  return finish({
    gid: str(n.id, 191) ?? `gid://shopify/Order/${legacyId}`,
    legacyId,
    name: str(n.name, 64),
    currency,
    createdAt: str(n.createdAt, 40),
    updatedAt: str(n.updatedAt, 40),
    cancelledAt: str(n.cancelledAt, 40),
    financialStatus: lower(n.displayFinancialStatus),
    fulfillmentStatus: lower(n.displayFulfillmentStatus),
    gatewayNames: arr(n.paymentGatewayNames).map((g) => str(g, 100)).filter((g): g is string => !!g).slice(0, 10),
    note: str(n.note, 5000),
    noteAttributes: attributes(n.customAttributes, 'key'),
    customer: {
      id: idOf(cust.id),
      name: joinName(cust.firstName, cust.lastName) ?? (sa ? joinName(sa.firstName, sa.lastName, sa.name) : null),
      // Customer.email / Customer.phone are deprecated (Admin API 2026-10);
      // defaultEmailAddress / defaultPhoneNumber replace them. Same precedence
      // as before: the customer's own value, else the order's.
      email: str(obj(cust.defaultEmailAddress).emailAddress ?? n.email, 191),
      phone: str(obj(cust.defaultPhoneNumber).phoneNumber ?? n.phone, 40),
    },
    shipping: sa
      ? { name: joinName(sa.firstName, sa.lastName, sa.name), phone: str(sa.phone, 40), text: addressText(sa), city: str(sa.city, 120) }
      : null,
    lines,
    totals: {
      subtotalMinor: money(n.subtotalPriceSet),
      shippingMinor: money(n.totalShippingPriceSet),
      taxMinor: money(n.totalTaxSet),
      discountMinor: money(n.totalDiscountsSet),
      totalMinor: total,
    },
  });
}

// Shopify's financial status -> Requital's payment status (unpaid | paid |
// refunded). Shopify's own status is ALSO stored and shown as-is; this is only
// the Requital field the order screens and the cash gates read.
//   paid, partially_refunded            -> paid (money was taken)
//   refunded                            -> refunded
//   pending (incl. COD), authorized, partially_paid, voided, expired, unknown
//                                       -> unpaid
export function mapPaymentStatus(financial: string | null): 'unpaid' | 'paid' | 'refunded' {
  if (financial === 'paid' || financial === 'partially_refunded') return 'paid';
  if (financial === 'refunded') return 'refunded';
  return 'unpaid';
}

// A gateway name Shopify uses for cash on delivery ("Cash on Delivery (COD)").
export function isCashOnDelivery(gatewayNames: string[]): boolean {
  return gatewayNames.some((g) => /cash on delivery|\bcod\b/i.test(g));
}
