import {
  inEnglish,
  isolate,
  layOut,
  say,
  msg,
  slotText,
  withoutMarks,
  type Say,
} from '../common/shopper-text';
import type { ShopperLanguage } from '../common/request-language';
import { minorUnitDecimals } from '../common/currency-minor-units';
import { formatMoney } from '../common/money-format';
import { decimalToMinor, minorToDecimal } from '../drivers/cash';

// The customer-facing order emails: the confirmation (the whole order, a Track
// button) and the Track button block the status emails share. Pure functions of
// already-loaded data: nothing here touches the database, the clock or the
// network, so every rendering rule is unit-tested directly.
//
// MONEY. Every figure is read from what the ORDER captured when it was placed
// (priceAtPurchase, deliveryFee, taxAmount, discountAmount, giftCardAmount,
// storeCreditAmount, total, currency). Nothing is recomputed from today's
// catalogue, tax classes or shop settings. Arithmetic is exact integer minor
// units of the order's own currency (KWD has 3 decimals), and text is produced
// through the shared formatMoney helper, which keeps the ISO code ("AED"): an
// email client cannot be relied on to draw the Dirham glyph.
//
// ESCAPING. Every value a customer or merchant typed (names, address, notes,
// gift message, coupon code, product and variant names) goes through esc() before
// it reaches markup, and esc() also escapes quotes so it is safe in attributes.
//
// LANGUAGE. `lang` is the language the order was placed in (order-email-data.ts); every
// text goes through say(), whose Arabic lives in i18n/shopper-arabic.json. A shop whose
// default language is Arabic but that has not turned Arabic on keeps what it always had:
// the English labels, laid out right to left. Customer-typed values carry dir="auto".

export interface OrderEmailLine {
  name: string;
  variantLabel: string | null;
  quantity: number;
  // orderitem.priceAtPurchase: the unit price charged, a decimal string.
  unitPrice: string;
  note: string | null;
  imageUrl: string | null;
}

export interface OrderEmailData {
  orderNumber: number;
  createdAtText: string;
  currency: string;
  orderType: string | null;
  paymentMethod: string | null;
  paymentStatus: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string;
  // The person who gets the order, when it is not the customer. Both NULL = the
  // customer; nothing extra is shown then.
  receiverName: string | null;
  receiverPhone: string | null;
  address: string | null;
  area: string | null;
  regionName: string | null;
  deliveryDateText: string | null;
  deliveryTimeSlot: string | null;
  deliveryNotes: string | null;
  giftMessage: string | null;
  // What the buyer asked to keep from the recipient; '' or absent = nothing.
  giftPromises?: string;
  // What the shopper wrote in the cart.
  cartNote?: string | null;
  pickupOutletName: string | null;
  lines: OrderEmailLine[];
  deliveryFee: string | null;
  taxAmount: string | null;
  discountAmount: string | null;
  discountCode: string | null;
  giftCardAmount: string | null;
  storeCreditAmount: string | null;
  total: string;
  shopName: string;
  shopLogoUrl: string | null;
  shopEmail: string | null;
  shopPhone: string | null;
  // null = the order has no tracking token (never invented from the order id).
  trackUrl: string | null;
  rtl: boolean;
  // Absent = English.
  lang?: ShopperLanguage;
}

const ACCENT = '#0d9488';

export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Customer-typed text in markup: escaped, newlines kept as line breaks, and
// dir="auto" so right-to-left text lays out correctly in a left-to-right email.
function userHtml(value: string): string {
  return `<span dir="auto">${esc(value.trim()).replace(/\r?\n/g, '<br>')}</span>`;
}

// ---- money -----------------------------------------------------------------

// price (decimal string, any precision) x quantity rounded ONCE to the
// currency's minor unit, half up, in exact integer arithmetic. 10.505 x 3 is
// 31.515 -> 31.52, not 3 x round(10.505). Returns null for an unreadable price.
export function lineMinor(
  price: string,
  quantity: number,
  currency: string,
): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(price.trim());
  if (!m || !Number.isInteger(quantity) || quantity < 1) return null;
  const frac = m[2] ?? '';
  const scaled = BigInt(m[1] + frac) * BigInt(quantity);
  const num = scaled * 10n ** BigInt(minorUnitDecimals(currency));
  const den = 10n ** BigInt(frac.length);
  const minor = (num + den / 2n) / den;
  return minor > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(minor);
}

function minorOf(value: string | null, currency: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  return decimalToMinor(value, currency);
}

function money(minor: number, currency: string): string {
  return formatMoney(minorToDecimal(minor, currency), currency);
}

// ---- the bill --------------------------------------------------------------

export type BillRowKind = 'normal' | 'discount' | 'total' | 'due' | 'note';

export interface BillRow {
  label: string;
  value: string;
  kind: BillRowKind;
}

const PAY_AT_DOOR = new Set([
  'cash_on_delivery',
  'card_on_delivery',
  'cash_on_pickup',
  'card_on_pickup',
]);

export function isPayAtDoor(paymentMethod: string | null): boolean {
  return paymentMethod !== null && PAY_AT_DOOR.has(paymentMethod);
}

// The mode the stored total was built in is not recorded on the order (the shop
// setting can have been flipped since), so it is read off the order's own
// captured figures: an inclusive total is goods less discount plus delivery, an
// exclusive one adds the tax on top. Same rule as the returns refund.
function isTaxInclusive(p: {
  subtotal: number;
  discount: number;
  delivery: number;
  tax: number;
  total: number;
}): boolean {
  const inclusiveTotal = p.subtotal - Math.min(p.discount, p.subtotal) + p.delivery;
  return (
    Math.abs(p.total - inclusiveTotal) <
    Math.abs(p.total - (inclusiveTotal + p.tax))
  );
}

// Subtotal, discount, delivery, tax, total, then what was paid by gift card and
// store credit, then (for pay at the door, or when a tender reduced it) what is
// still due. Every row appears only when the order has something to say about it:
// a NULL figure is UNKNOWN and is left out, never shown as zero.
export function buildBillRows(d: OrderEmailData): BillRow[] {
  const cur = d.currency;
  const rows: BillRow[] = [];
  const t = say(d.lang);
  // A price keeps its own reading order inside Arabic: "-10.00 AED", not "AED 10.00-".
  const shown = (v: string) => (d.lang === 'ar' ? isolate(v) : v);

  let subtotal = 0;
  for (const l of d.lines) {
    subtotal += lineMinor(l.unitPrice, l.quantity, cur) ?? 0;
  }
  const discount = Math.max(minorOf(d.discountAmount, cur) ?? 0, 0);
  const deliveryKnown = minorOf(d.deliveryFee, cur);
  const delivery = Math.max(deliveryKnown ?? 0, 0);
  const tax = Math.max(minorOf(d.taxAmount, cur) ?? 0, 0);
  const total = minorOf(d.total, cur) ?? 0;
  const gift = Math.max(minorOf(d.giftCardAmount, cur) ?? 0, 0);
  const credit = Math.max(minorOf(d.storeCreditAmount, cur) ?? 0, 0);

  rows.push({ label: t('Subtotal'), value: shown(money(subtotal, cur)), kind: 'normal' });
  if (discount > 0) {
    rows.push({
      label: d.discountCode
        ? t('Discount ({code})', { code: d.discountCode })
        : t('Discount'),
      value: shown(`-${money(discount, cur)}`),
      kind: 'discount',
    });
  }
  if (d.orderType === 'delivery' && deliveryKnown !== null) {
    rows.push({
      label: t('Delivery fee'),
      value: delivery > 0 ? shown(money(delivery, cur)) : t('Free'),
      kind: 'normal',
    });
  }
  if (tax > 0) {
    const inclusive = isTaxInclusive({ subtotal, discount, delivery, tax, total });
    rows.push({
      label: inclusive ? t('VAT (included in the prices)') : t('VAT'),
      value: shown(money(tax, cur)),
      kind: 'normal',
    });
  }
  rows.push({ label: t('Total'), value: shown(money(total, cur)), kind: 'total' });
  if (gift > 0) {
    rows.push({ label: t('Paid by gift card'), value: shown(`-${money(gift, cur)}`), kind: 'discount' });
  }
  if (credit > 0) {
    rows.push({ label: t('Paid by store credit'), value: shown(`-${money(credit, cur)}`), kind: 'discount' });
  }
  const due = Math.max(total - gift - credit, 0);
  if (isPayAtDoor(d.paymentMethod)) {
    rows.push({
      label:
        d.orderType === 'pickup'
          ? t('Amount due on pickup')
          : t('Amount due on delivery'),
      value: shown(money(due, cur)),
      kind: 'due',
    });
  } else if (gift > 0 || credit > 0) {
    rows.push({ label: t('Amount to pay'), value: shown(money(due, cur)), kind: 'due' });
  }
  return rows;
}

// ---- payment wording -------------------------------------------------------

const METHOD_LABELS: Record<string, string> = {
  card_online: msg('Card (online)'),
  cash_on_delivery: msg('Cash on delivery'),
  card_on_delivery: msg('Card on delivery'),
  cash_on_pickup: msg('Cash on pickup'),
  card_on_pickup: msg('Card on pickup'),
  on_account: msg('On account, by invoice'),
  paypal: 'PayPal',
  tabby: 'Tabby',
  tamara: 'Tamara',
};

export function paymentMethodLabel(
  method: string | null,
  t: Say = inEnglish,
): string | null {
  if (!method) return null;
  const label = METHOD_LABELS[method];
  return label ? t(label) : method.replace(/_/g, ' ');
}

export function paymentStatusLabel(d: {
  paymentStatus: string;
  paymentMethod: string | null;
  orderType: string | null;
}, t: Say = inEnglish): string {
  switch (d.paymentStatus) {
    case 'paid':
      return t('Paid');
    case 'refunded':
      return t('Refunded');
    case 'partially_refunded':
      return t('Partially refunded');
    case 'unpaid':
      return isPayAtDoor(d.paymentMethod)
        ? d.orderType === 'pickup'
          ? t('To be paid on pickup')
          : t('To be paid on delivery')
        : t('Awaiting payment');
    default:
      return d.paymentStatus.replace(/_/g, ' ');
  }
}

// ---- the Track your order block --------------------------------------------

// A bulletproof button (a table cell, so it survives clients that drop CSS on a
// link) with the plain URL beneath it. Shared by the confirmation and the status
// emails so the block cannot drift between them.
export function renderTrackBlockHtml(url: string, t: Say = inEnglish): string {
  const href = esc(url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 12px;"><tr><td style="border-radius:6px;background-color:${ACCENT};"><a href="${href}" style="display:inline-block;padding:14px 32px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:6px;">${t('Track your order')}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">${t('Or copy this link into your browser:')}</p>
<p style="margin:0;font-size:12px;color:#666666;font-family:monospace;word-break:break-all;"${t === inEnglish ? '' : ' dir="ltr"'}><a href="${href}" style="color:#666666;text-decoration:underline;">${esc(url)}</a></p>`;
}

export function renderTrackBlockText(url: string, t: Say = inEnglish): string {
  return `${t('Track your order')}: ${url}`;
}

// ---- Customer and Receiver --------------------------------------------------

export interface PeopleInput {
  customerName: string;
  customerEmail: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
}

// True only when BOTH are present (the API stores them together).
export function hasReceiver(p: {
  receiverName: string | null;
  receiverPhone: string | null;
}): boolean {
  return Boolean((p.receiverName ?? '').trim() && (p.receiverPhone ?? '').trim());
}

// A "Customer" (name, email) and a "Receiver" (name, phone) block, shared by the
// confirmation and the out-for-delivery emails so they cannot drift. Empty string
// when no receiver is set: an order for the customer themselves is unchanged.
// Every value is customer-typed, so every value is escaped.
export function renderPeopleBlockHtml(
  p: PeopleInput,
  align: string,
  t: Say = inEnglish,
): string {
  if (!hasReceiver(p)) return '';
  const customer: string[] = [detailRow(t('Name'), userHtml(p.customerName), align)];
  if (p.customerEmail) customer.push(detailRow(t('Email'), userHtml(p.customerEmail), align));
  const receiver: string[] = [
    detailRow(t('Name'), userHtml(p.receiverName as string), align),
    detailRow(t('Phone'), userHtml(p.receiverPhone as string), align),
  ];
  return `${sectionTitle(t('Customer'), align)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${customer.join('\n')}</table>
${sectionTitle(t('Receiver'), align)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${receiver.join('\n')}</table>`;
}

export function renderPeopleBlockText(
  p: PeopleInput,
  t: Say = inEnglish,
): string[] {
  if (!hasReceiver(p)) return [];
  const out = [heading('Customer', t), `${t('Name')}: ${oneLine(p.customerName)}`];
  if (p.customerEmail) out.push(`${t('Email')}: ${oneLine(p.customerEmail)}`);
  out.push('', heading('Receiver', t), `${t('Name')}: ${oneLine(p.receiverName as string)}`, `${t('Phone')}: ${oneLine(p.receiverPhone as string)}`);
  return out;
}

// The plain-text part shouts its headings in English; Arabic has no capitals.
function heading(english: string, t: Say): string {
  const said = t(english);
  return said === english ? english.toUpperCase() : said;
}

// ---- the confirmation email ------------------------------------------------

function detailRow(label: string, valueHtml: string, align: string): string {
  return `<tr><td style="padding:4px 0;font-size:13px;color:#666666;width:38%;vertical-align:top;text-align:${align};">${esc(label)}</td><td style="padding:4px 0;font-size:14px;color:#111111;vertical-align:top;text-align:${align};">${valueHtml}</td></tr>`;
}

function sectionTitle(title: string, align: string): string {
  return `<p style="margin:24px 0 8px;font-size:13px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#111111;text-align:${align};">${esc(title)}</p>`;
}

function httpsOnly(url: string | null): string | null {
  return url && /^https:\/\//i.test(url) ? url : null;
}

function lineHtml(l: OrderEmailLine, currency: string, start: string, end: string): string {
  const total = lineMinor(l.unitPrice, l.quantity, currency);
  const img = httpsOnly(l.imageUrl);
  const thumb = img
    ? `<img src="${esc(img)}" width="56" height="56" alt="${esc(l.name)}" style="display:block;width:56px;height:56px;object-fit:cover;border-radius:4px;border:0;">`
    : '';
  const variant = l.variantLabel
    ? `<div style="font-size:13px;color:#666666;">${userHtml(l.variantLabel)}</div>`
    : '';
  const note = l.note
    ? `<div style="font-size:12px;color:#666666;font-style:italic;">${userHtml(l.note)}</div>`
    : '';
  return `<tr>
<td width="64" style="padding:10px 0;border-bottom:1px solid #eeeeee;vertical-align:top;">${thumb}</td>
<td style="padding:10px 8px;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:${start};font-size:14px;color:#111111;"><div style="font-weight:600;">${userHtml(l.name)}</div>${variant}<div style="font-size:13px;color:#666666;">${l.quantity} &times; ${esc(formatMoney(l.unitPrice, currency))}</div>${note}</td>
<td style="padding:10px 0;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:${end};font-size:14px;font-weight:600;color:#111111;white-space:nowrap;">${total === null ? '' : esc(money(total, currency))}</td>
</tr>`;
}

function deliveryAddressText(d: OrderEmailData): string | null {
  const parts = [d.address, d.area, d.regionName]
    .map((p) => (p ?? '').trim())
    .filter((p) => p.length > 0);
  // The street address often already names the area or region: say each once.
  const seen = new Set<string>();
  const unique = parts.filter((p) => {
    const key = p.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.length > 0 ? unique.join(', ') : null;
}

export function renderOrderConfirmationHtml(d: OrderEmailData): string {
  const start = d.rtl ? 'right' : 'left';
  const end = d.rtl ? 'left' : 'right';
  const dir = d.rtl ? 'rtl' : 'ltr';
  const isPickup = d.orderType === 'pickup';
  const t = say(d.lang);

  const header = d.shopLogoUrl && httpsOnly(d.shopLogoUrl)
    ? `<img src="${esc(d.shopLogoUrl)}" alt="${esc(d.shopName)}" height="44" style="display:inline-block;max-height:44px;max-width:240px;border:0;">`
    : `<span style="color:#ffffff;font-size:22px;font-weight:600;">${esc(d.shopName)}</span>`;
  const headerBg = d.shopLogoUrl && httpsOnly(d.shopLogoUrl) ? '#ffffff' : ACCENT;

  const rows = buildBillRows(d)
    .map((r) => {
      const heavy = r.kind === 'total' || r.kind === 'due';
      const color = r.kind === 'discount' ? '#0d7a4a' : '#111111';
      const top = r.kind === 'total' ? 'border-top:2px solid #111111;' : '';
      return `<tr><td style="padding:6px 0;${top}font-size:${heavy ? 15 : 14}px;font-weight:${heavy ? 700 : 400};color:${color};text-align:${start};">${esc(r.label)}</td><td style="padding:6px 0;${top}font-size:${heavy ? 15 : 14}px;font-weight:${heavy ? 700 : 400};color:${color};text-align:${end};white-space:nowrap;">${esc(r.value)}</td></tr>`;
    })
    .join('\n');

  const items = d.lines.map((l) => lineHtml(l, d.currency, start, end)).join('\n');

  const method = paymentMethodLabel(d.paymentMethod, t);
  const payment: string[] = [];
  if (method) payment.push(detailRow(t('Payment method'), esc(method), start));
  payment.push(detailRow(t('Payment status'), esc(paymentStatusLabel(d, t)), start));

  // The Receiver section (name, phone) only when one is set. The Customer section
  // above keeps its own name, email and phone exactly as before.
  const receiverHtml = hasReceiver(d)
    ? `${sectionTitle(t('Receiver'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${detailRow(t('Name'), userHtml(d.receiverName as string), start)}${detailRow(t('Phone'), userHtml(d.receiverPhone as string), start)}</table>`
    : '';
  const customer: string[] = [detailRow(t('Name'), userHtml(d.customerName), start)];
  if (d.customerEmail) customer.push(detailRow(t('Email'), userHtml(d.customerEmail), start));
  if (d.customerPhone) customer.push(detailRow(t('Phone'), userHtml(d.customerPhone), start));

  const fulfilment: string[] = [];
  if (isPickup) {
    fulfilment.push(detailRow(t('Method'), t('Pickup'), start));
    if (d.pickupOutletName) fulfilment.push(detailRow(t('Pickup location'), userHtml(d.pickupOutletName), start));
  } else {
    fulfilment.push(detailRow(t('Method'), t('Delivery'), start));
    const address = deliveryAddressText(d);
    if (address) fulfilment.push(detailRow(t('Delivery address'), userHtml(address), start));
  }
  if (d.deliveryDateText) {
    fulfilment.push(detailRow(isPickup ? t('Pickup date') : t('Delivery date'), esc(d.deliveryDateText), start));
  }
  if (d.deliveryTimeSlot) {
    fulfilment.push(detailRow(isPickup ? t('Pickup time') : t('Delivery time'), userHtml(slotText(d.deliveryTimeSlot, d.lang ?? 'en')), start));
  }
  if (d.deliveryNotes && d.deliveryNotes.trim()) {
    fulfilment.push(detailRow(t('Delivery notes'), userHtml(d.deliveryNotes), start));
  }
  if (d.giftPromises) fulfilment.push(detailRow(t('Gift'), esc(d.giftPromises), start));
  if (d.giftMessage && d.giftMessage.trim()) {
    fulfilment.push(detailRow(t('Gift message'), userHtml(d.giftMessage), start));
  }
  if (d.cartNote?.trim()) {
    fulfilment.push(detailRow(t('Order note'), userHtml(d.cartNote), start));
  }

  const contactBits: string[] = [];
  if (d.shopEmail) contactBits.push(esc(d.shopEmail));
  if (d.shopPhone) contactBits.push(esc(d.shopPhone));
  const contact = contactBits.length
    ? `<p style="margin:24px 0 0;font-size:13px;color:#666666;text-align:${start};">${t('Questions about your order? Contact {shop}: {contact}', { shop: esc(d.shopName), contact: contactBits.join(' &middot; ') })}</p>`
    : '';

  const track = d.trackUrl
    ? `<div style="margin:20px 0 4px;text-align:${start};">${renderTrackBlockHtml(d.trackUrl, t)}</div>`
    : '';

  return layOut(d.lang, `<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${t('Order #{number} from {shop}', { number: d.orderNumber, shop: esc(d.shopName) })}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="${dir}" style="background-color:#f4f4f4;padding:24px 8px;direction:${dir};"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:${headerBg};height:60px;text-align:center;vertical-align:middle;padding:8px 16px;border-bottom:3px solid ${ACCENT};">${header}</td></tr>
<tr><td style="padding:28px 24px 8px;text-align:${start};">
<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: userHtml(d.customerName) })}</p>
<p style="margin:0;font-size:15px;line-height:1.5;color:#111111;">${t("Thanks for your order. We've received it.")}</p>
<p style="margin:12px 0 0;font-size:14px;color:#444444;">${t('Order {number}', { number: `<strong>#${d.orderNumber}</strong>` })} &middot; ${esc(d.createdAtText)}</p>
${track}
</td></tr>
<tr><td style="padding:0 24px;">
${sectionTitle(t('Your items'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${items}
</table>
${sectionTitle(t('Order summary'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows}
</table>
${sectionTitle(t('Payment'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${payment.join('\n')}</table>
${sectionTitle(isPickup ? t('Pickup details') : t('Delivery details'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${fulfilment.join('\n')}</table>
${sectionTitle(t('Customer'), start)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${customer.join('\n')}</table>
${receiverHtml}
${contact}
</td></tr>
<tr><td style="padding:24px 24px 0;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:20px 24px 32px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">${t('This email was sent by {shop} via Requital.', { shop: esc(d.shopName) })}</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`, false);
}

// ---- the date or time changed ------------------------------------------------

// To the BUYER only. It names the new date and time and nothing about who the order
// is for: a gift's receiver is never written to and never mentioned here.
export interface OrderMovedWas {
  dateText: string | null;
  slot: string | null;
}

function movedRows(d: OrderEmailData, was: OrderMovedWas): [string, string][] {
  const t = say(d.lang);
  const slot = (v: string) => slotText(oneLine(v), d.lang ?? 'en');
  const rows: [string, string][] = [];
  if (d.deliveryDateText) rows.push([t('New date'), d.deliveryDateText]);
  if (d.deliveryTimeSlot) rows.push([t('New time'), slot(d.deliveryTimeSlot)]);
  const before = [was.dateText, was.slot ? slot(was.slot) : null]
    .filter(Boolean)
    .join(d.lang === 'ar' ? '، ' : ', ');
  if (before) rows.push([t('Before'), before]);
  return rows;
}

export function orderMovedSubject(d: OrderEmailData): string {
  const t = say(d.lang);
  const number = d.orderNumber;
  return withoutMarks(
    d.orderType === 'pickup'
      ? t('New pickup time for your order #{number}', { number })
      : t('New delivery time for your order #{number}', { number }),
  );
}

const movedLine = (d: OrderEmailData) => {
  const t = say(d.lang);
  const p = { number: d.orderNumber, shop: d.shopName };
  return d.orderType === 'pickup'
    ? t('The pickup time of your order #{number} from {shop} has changed.', p)
    : t('The delivery time of your order #{number} from {shop} has changed.', p);
};

export function renderOrderMovedHtml(
  d: OrderEmailData,
  was: OrderMovedWas,
): string {
  const t = say(d.lang);
  const start = d.rtl ? 'right' : 'left';
  const dir = d.rtl ? 'rtl' : 'ltr';
  const logo = httpsOnly(d.shopLogoUrl);
  const header = logo
    ? `<img src="${esc(logo)}" alt="${esc(d.shopName)}" height="44" style="display:inline-block;max-height:44px;max-width:240px;border:0;">`
    : `<span style="color:#ffffff;font-size:22px;font-weight:600;">${esc(d.shopName)}</span>`;
  const contact = [d.shopEmail, d.shopPhone].filter((v): v is string => !!v);
  return layOut(d.lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="${dir}" style="background-color:#f4f4f4;padding:24px 8px;direction:${dir};"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:${logo ? '#ffffff' : ACCENT};height:60px;text-align:center;vertical-align:middle;padding:8px 16px;border-bottom:3px solid ${ACCENT};">${header}</td></tr>
<tr><td style="padding:28px 24px 8px;text-align:${start};">
<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: userHtml(d.customerName) })}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${esc(movedLine(d))}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${movedRows(d, was)
    .map(([label, value]) => detailRow(label, userHtml(value), start))
    .join('')}</table>
${d.trackUrl ? `<div style="margin:20px 0 0;">${renderTrackBlockHtml(d.trackUrl, t)}</div>` : ''}
${contact.length ? `<p style="margin:20px 0 0;font-size:13px;color:#666666;">${t('If this does not suit you, contact {shop}: {contact}', { shop: esc(d.shopName), contact: contact.map(esc).join(' &middot; ') })}</p>` : ''}
</td></tr>
<tr><td style="padding:24px 24px 32px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">${t('This email was sent by {shop} via Requital.', { shop: esc(d.shopName) })}</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`, false);
}

export function renderOrderMovedText(
  d: OrderEmailData,
  was: OrderMovedWas,
): string {
  const t = say(d.lang);
  const contact = [d.shopEmail, d.shopPhone].filter((v): v is string => !!v);
  return [
    t('Hi {name},', { name: oneLine(d.customerName) }),
    '',
    movedLine(d),
    '',
    ...movedRows(d, was).map(([label, value]) => `${label}: ${value}`),
    ...(d.trackUrl ? ['', renderTrackBlockText(d.trackUrl, t)] : []),
    ...(contact.length
      ? ['', t('If this does not suit you, contact {shop}: {contact}', { shop: d.shopName, contact: contact.join(' | ') })]
      : []),
  ].join('\n');
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function renderOrderConfirmationText(d: OrderEmailData): string {
  const t = say(d.lang);
  const out: string[] = [];
  out.push(t('Hi {name},', { name: oneLine(d.customerName) }));
  out.push('');
  out.push(t("Thanks for your order. We've received it."));
  out.push(`${t('Order {number}', { number: `#${d.orderNumber}` })} - ${d.createdAtText} - ${d.shopName}`);
  if (d.trackUrl) {
    out.push('');
    out.push(renderTrackBlockText(d.trackUrl, t));
  }
  out.push('');
  out.push(heading('Your items', t));
  for (const l of d.lines) {
    const total = lineMinor(l.unitPrice, l.quantity, d.currency);
    const variant = l.variantLabel ? ` (${oneLine(l.variantLabel)})` : '';
    out.push(
      `- ${oneLine(l.name)}${variant}: ${l.quantity} x ${formatMoney(l.unitPrice, d.currency)}${total === null ? '' : ` = ${money(total, d.currency)}`}`,
    );
    if (l.note) out.push(`  ${t('Note')}: ${oneLine(l.note)}`);
  }
  out.push('');
  out.push(heading('Order summary', t));
  for (const r of buildBillRows(d)) out.push(`${r.label}: ${r.value}`);
  out.push('');
  out.push(heading('Payment', t));
  const method = paymentMethodLabel(d.paymentMethod, t);
  if (method) out.push(`${t('Payment method')}: ${method}`);
  out.push(`${t('Payment status')}: ${paymentStatusLabel(d, t)}`);
  out.push('');
  const isPickup = d.orderType === 'pickup';
  out.push(isPickup ? heading('Pickup details', t) : heading('Delivery details', t));
  if (isPickup) {
    if (d.pickupOutletName) out.push(`${t('Pickup location')}: ${oneLine(d.pickupOutletName)}`);
  } else {
    const address = deliveryAddressText(d);
    if (address) out.push(`${t('Delivery address')}: ${oneLine(address)}`);
  }
  if (d.deliveryDateText) out.push(`${isPickup ? t('Pickup date') : t('Delivery date')}: ${d.deliveryDateText}`);
  if (d.deliveryTimeSlot) out.push(`${isPickup ? t('Pickup time') : t('Delivery time')}: ${slotText(oneLine(d.deliveryTimeSlot), d.lang ?? 'en')}`);
  if (d.deliveryNotes && d.deliveryNotes.trim()) out.push(`${t('Delivery notes')}: ${oneLine(d.deliveryNotes)}`);
  if (d.giftPromises) out.push(`${t('Gift')}: ${d.giftPromises}`);
  if (d.giftMessage && d.giftMessage.trim()) out.push(`${t('Gift message')}: ${oneLine(d.giftMessage)}`);
  if (d.cartNote?.trim()) out.push(`${t('Order note')}: ${oneLine(d.cartNote)}`);
  out.push('');
  out.push(heading('Customer', t));
  out.push(`${t('Name')}: ${oneLine(d.customerName)}`);
  if (d.customerEmail) out.push(`${t('Email')}: ${oneLine(d.customerEmail)}`);
  if (d.customerPhone) out.push(`${t('Phone')}: ${oneLine(d.customerPhone)}`);
  if (hasReceiver(d)) {
    out.push('');
    out.push(heading('Receiver', t));
    out.push(`${t('Name')}: ${oneLine(d.receiverName as string)}`);
    out.push(`${t('Phone')}: ${oneLine(d.receiverPhone as string)}`);
  }
  const contactBits = [d.shopEmail, d.shopPhone].filter((v): v is string => !!v);
  if (contactBits.length) {
    out.push('');
    out.push(t('Questions about your order? Contact {shop}: {contact}', { shop: d.shopName, contact: contactBits.join(' | ') }));
  }
  return out.join('\n');
}
