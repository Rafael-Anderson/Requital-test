import { toMajorUnitString } from '../common/currency-minor-units';
import { msg, say } from '../common/shopper-text';
import { meaningfulVariantLabel } from '../common/variant-label';

// Self-contained, printable HTML — no PDF library is installed in this repo
// (checked package.json for puppeteer/@react-pdf/renderer before writing
// this; see InvoicesController's own comment on the /pdf route). Serving
// this directly as text/html gets the same "open it, print it, save it as
// PDF from the browser" outcome without adding a new dependency.
// The owner's Arabic for the names on this document, by their English.
export type InvoiceArabic = Record<string, string>;

export interface InvoiceHtmlData {
  invoiceNumber: string;
  // 'CREDIT_NOTE' reuses this renderer (same layout, same money helpers) rather
  // than forking ~150 lines of CSS and table markup; `creditNote` then carries
  // what it adds. The figures passed in are the credited ones.
  type: 'INVOICE' | 'PACKING_SLIP' | 'CREDIT_NOTE';
  issuedAt: Date;
  creditNote?: {
    originalInvoiceNumber: string;
    originalInvoiceIssuedAt: Date;
    reason: string;
  };
  subtotal: string | number;
  taxAmount: string | number;
  total: string | number;
  // Cash still to collect (total - gift card - store credit). Defaults to
  // `total` for a caller that does not know about tenders.
  amountDue?: string | number;
  // Tax grouped by rate, for the "of which tax" table a VAT invoice needs (and
  // what I18N-9's proper bilingual VAT invoice builds on). Empty or omitted when
  // the order predates B2's per-line capture, in which case only the single Tax
  // total is shown - an invented breakdown would be worse than none.
  taxBreakdown?: {
    taxRate: number;
    taxableAmount: number;
    taxAmount: number;
    // Set only for the delivery row, which has no product tax class.
    label?: string;
  }[];
  // How the order was priced, frozen on the invoice at issue. `subtotal` is the
  // sum of `priceAtPurchase * quantity`, so when this is true that figure
  // ALREADY contains the tax and the Tax row must be shown as a component of the
  // total ("includes tax of X"), not as another addend. Optional so a caller
  // predating the column still renders the exclusive layout, which is the one
  // that was always arithmetically correct.
  taxInclusive?: boolean;
  // The message to the receiver (the gift card text). Printed on the packing slip
  // only: it is private, and no part of an invoice or a credit note.
  giftMessage?: string | null;
  // What the shopper wrote in the cart. Packing slip only, like the gift message.
  cartNote?: string | null;
  // Packing slip only: it goes in the parcel, so the recipient of a gift reads it.
  gift?: { hidePrices: boolean; hideSender: boolean } | null;
  notes: string | null;
  shopName: string;
  shopAddress: string | null;
  shopEmail: string | null;
  // Tax registration number; nothing is printed without one, or on a packing slip.
  shopTrn?: string | null;
  // An invoice issued while the shop had a TRN is called "Tax Invoice". Frozen at issue.
  taxInvoice?: boolean;
  // Set = the labels are printed in English and Arabic together.
  arabic?: InvoiceArabic | null;
  currency: string;
  order: {
    id: number;
    // The merchant-facing number (migration 20260923130000). `id` is still the
    // identity used for lookups; this is what the printed invoice shows.
    shopOrderNumber: number;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    customerAddress: string;
    // The person who gets the order when it is not the customer; both NULL or
    // absent = the customer (nothing extra is printed).
    receiverName?: string | null;
    receiverPhone?: string | null;
    // F9: typed address with no map pin (Maps was unavailable to the shopper).
    // Only the packing slip prints a warning for it.
    addressUnverified?: boolean;
    // NULL for an order placed without a region (pickup, or a country with no region model).
    regionName: string | null;
    area: string | null;
    createdAt: Date;
    deliveryFee: string | number | null;
    discountAmount: string | number | null;
    discountCode: string | null;
    paymentMethod: string | null;
    paymentStatus: string;
    orderitem: {
      productName: string;
      variantLabel: string | null;
      quantity: number;
      priceAtPurchase: string | number;
      autoDiscountAmount: string | number | null;
      // The tax this line actually bore, captured at order time (B2). NULL on
      // every order placed before that capture existed, which means UNKNOWN and
      // is why the Tax column and the breakdown below are both omitted rather
      // than printed as zero for those.
      taxRate?: string | number | null;
      taxAmount?: string | number | null;
    }[];
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// What a person typed. Arabic with English or a number in it is kept in its own order on this
// left to right page.
function typed(value: string): string {
  const html = escapeHtml(value);
  return /[\u0600-\u06ff]/.test(value) ? `<bdi>${html}</bdi>` : html;
}

// Code first, matching how this document has always read, but with the
// currency's own decimal width instead of a hardcoded 2 - a KWD invoice line
// must print three decimals or it states a different amount.
function money(amount: string | number, currency: string): string {
  return `${currency} ${toMajorUnitString(Number(amount), currency)}`;
}

export function renderInvoiceHtml(data: InvoiceHtmlData): string {
  const inArabic = say('ar');
  const arabicSpan = (text: string) =>
    ` <span class="ar" lang="ar" dir="rtl">${text}</span>`;
  // A label, with its Arabic after it when the shop asked for both.
  const both = (english: string) =>
    data.arabic ? english + arabicSpan(inArabic(english)) : english;
  // A name, escaped, with the owner's Arabic after it when there is one.
  const named = (english: string) => {
    const arabic = data.arabic?.[english];
    return typed(english) + (arabic ? arabicSpan(escapeHtml(arabic)) : '');
  };
  const title =
    data.type === 'PACKING_SLIP'
      ? msg('Packing Slip')
      : data.type === 'CREDIT_NOTE'
        ? msg('Credit Note')
        : data.taxInvoice
          ? msg('Tax Invoice')
          : msg('Invoice');
  const showMoney = data.type !== 'PACKING_SLIP';
  const isCod = data.order.paymentMethod === 'cash_on_delivery';
  const isPaid = data.order.paymentStatus === 'paid';
  // A per-line Tax column is only meaningful once at least one line carries the
  // capture; on a pre-B2 order every cell would be an em dash, so the column is
  // dropped entirely instead.
  const showTaxColumn =
    showMoney && data.order.orderitem.some((i) => i.taxAmount != null);
  const arabicItem = (name: string, variant: string | null) => {
    const words = data.arabic ?? {};
    if (!words[name] && !(variant && words[variant])) return '';
    const label = variant && (words[variant] ?? variant);
    return arabicSpan(
      escapeHtml((words[name] ?? name) + (label ? ` - ${label}` : '')),
    );
  };
  const itemRows = data.order.orderitem
    .map((item) => {
      const variant = meaningfulVariantLabel(
        item.productName,
        item.variantLabel,
      );
      const baseName = variant
        ? `${item.productName} - ${variant}`
        : item.productName;
      const hasAutoDiscount =
        item.autoDiscountAmount !== null && Number(item.autoDiscountAmount) > 0;
      const name =
        typed(baseName) +
        arabicItem(item.productName, variant) +
        (hasAutoDiscount
          ? `<br><span class="muted">Auto discount: -${money(item.autoDiscountAmount!, data.currency)} per item</span>`
          : '');
      const priceCell = showMoney
        ? `<td class="num">${money(item.priceAtPurchase, data.currency)}</td><td class="num">${money(Number(item.priceAtPurchase) * item.quantity, data.currency)}</td>`
        : '';
      // Only rendered when this order actually carries the capture. A line whose
      // taxAmount is NULL is unknown, not zero, so it prints an em dash rather
      // than a number nobody recorded.
      const taxCell = showTaxColumn
        ? `<td class="num">${
            item.taxAmount == null
              ? '&mdash;'
              : `${money(item.taxAmount, data.currency)}${
                  item.taxRate == null
                    ? ''
                    : ` <span class="muted">(${Number(item.taxRate)}%)</span>`
                }`
          }</td>`
        : '';
      return `<tr><td>${name}</td><td class="num">${item.quantity}</td>${priceCell}${taxCell}</tr>`;
    })
    .join('');

  // Cash-on-delivery amount due, rendered independently of showMoney —
  // a packing slip hides subtotal/per-item pricing from warehouse/rider
  // staff on purpose (see showMoney above), but the rider still needs to
  // know how much cash to collect, so this is a separate element rather
  // than a reason to flip showMoney itself. Non-COD orders render neither
  // block, on either document type.
  const due = data.amountDue ?? data.total;
  const slipGift = data.type === 'PACKING_SLIP' ? data.gift : null;
  const codBlock =
    !isCod || slipGift?.hidePrices || data.type === 'CREDIT_NOTE'
      ? ''
      : data.type === 'PACKING_SLIP'
        ? isPaid || Number(due) === 0
          ? `<div class="cash-block cash-block-paid">PAID &mdash; no collection required</div>`
          : `<div class="cash-block cash-block-due">CASH TO COLLECT: ${money(due, data.currency)}</div>`
        : `<div class="cash-due-box"><span class="cash-due-label">${both(msg('Cash Due'))}</span><span class="cash-due-amount">${money(due, data.currency)}</span></div>`;

  const line = (v: string | null | undefined) =>
    v ? `${typed(v)}<br />` : '';
  const buyer = [
    data.order.customerName,
    data.order.customerPhone,
    data.order.customerEmail,
  ]
    .map(line)
    .join('\n        ');
  // A gift's slip never carries the buyer's phone or email, and says who sent it
  // only when they agreed to that.
  const giftAddressee = data.order.receiverName
    ? line(data.order.receiverName) + line(data.order.receiverPhone)
    : '';
  const giftMessage = data.giftMessage?.trim();
  const giftBlock =
    data.type === 'PACKING_SLIP' && giftMessage
      ? `<div class="gift-message"><h3>Gift message</h3><p dir="auto">${escapeHtml(giftMessage)}</p></div>`
      : '';
  const cartNote = data.cartNote?.trim();
  const noteBlock =
    data.type === 'PACKING_SLIP' && cartNote && !slipGift
      ? `<div class="gift-message"><h3>Customer note</h3><p dir="auto">${escapeHtml(cartNote)}</p></div>`
      : '';

  // THE ARITHMETIC. This column is something a merchant, a customer and an
  // auditor all read as a sum, so it has to be one.
  //
  // Exclusive pricing: subtotal - discount + delivery + tax = total. Correct as
  // it always was, and rendered unchanged.
  //
  // INCLUSIVE pricing: `subtotal` already contains the tax, so the old layout
  // printed Tax as a further addend and the column overstated the total by
  // exactly the tax. It now reads subtotal - discount + delivery = total, with
  // the tax shown as a labelled component instead of an addend - the ordinary
  // way an inclusive-price VAT invoice states it. No number changes; what
  // changes is that the ones printed now add up.
  const taxRow = data.taxInclusive
    ? `<tr class="tax-included"><td class="label">${both(msg('Includes tax'))}</td><td class="num">${money(data.taxAmount, data.currency)}</td></tr>`
    : `<tr><td class="label">${both(msg('Tax'))}</td><td class="num">${money(data.taxAmount, data.currency)}</td></tr>`;

  // The breakdown by rate. Zero-rated and exempt lines are listed too, with 0
  // tax: on a VAT return "what was zero-rated" is exactly as reportable as what
  // was taxed, which is the whole reason taxclass.type exists.
  const breakdownRows = (data.taxBreakdown ?? [])
    .map(
      (b) =>
        `<tr><td class="label">${
          b.label
            ? both(b.label)
            : `Taxable at ${b.taxRate}%${data.arabic ? arabicSpan(inArabic('Taxable at {rate}%', { rate: b.taxRate })) : ''}`
        }</td><td class="num">${money(
          b.taxableAmount,
          data.currency,
        )}</td><td class="num">${money(b.taxAmount, data.currency)}</td></tr>`,
    )
    .join('');
  const breakdownTable =
    showMoney && breakdownRows
      ? `
    <table class="tax-breakdown">
      <thead>
        <tr><th>${both(msg('Tax summary'))}</th><th class="num">${both(msg('Net'))}</th><th class="num">${both('Tax')}</th></tr>
      </thead>
      <tbody>${breakdownRows}</tbody>
    </table>`
      : '';

  const totalsRows = showMoney
    ? `
      <tr><td class="label">${both(msg('Subtotal'))}</td><td class="num">${money(data.subtotal, data.currency)}</td></tr>
      ${data.order.discountAmount && Number(data.order.discountAmount) > 0 ? `<tr><td class="label">${both(msg('Discount'))}${data.order.discountCode ? ` (${escapeHtml(data.order.discountCode)})` : ''}</td><td class="num">-${money(data.order.discountAmount, data.currency)}</td></tr>` : ''}
      ${data.order.deliveryFee && Number(data.order.deliveryFee) > 0 ? `<tr><td class="label">${both(msg('Delivery'))}</td><td class="num">${money(data.order.deliveryFee, data.currency)}</td></tr>` : ''}
      ${data.taxInclusive ? '' : taxRow}
      <tr class="grand-total"><td class="label">${both(data.type === 'CREDIT_NOTE' ? msg('Total credited') : msg('Total'))}</td><td class="num">${money(data.total, data.currency)}</td></tr>
      ${data.taxInclusive ? taxRow : ''}
    `
    : '';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${title} ${escapeHtml(data.invoiceNumber)}</title>
<style>
  body { font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; color: #18181b; margin: 0; padding: 32px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #18181b; padding-bottom: 16px; margin-bottom: 24px; }
  .shop-name { font-size: 20px; font-weight: 700; margin: 0 0 4px; }
  .address-unverified { margin-top: 8px; padding: 8px 10px; border: 2px solid #b45309; color: #92400e; background: #fffbeb; font-size: 13px; font-weight: 700; }
  .muted { color: #71717a; font-size: 13px; line-height: 1.5; }
  .doc-title { font-size: 24px; font-weight: 700; text-align: right; margin: 0; }
  .doc-number { text-align: right; color: #71717a; font-size: 13px; }
  .addresses { display: flex; justify-content: space-between; gap: 32px; margin-bottom: 24px; }
  .addresses h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #71717a; margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #71717a; border-bottom: 1px solid #e4e4e7; padding: 8px 4px; }
  td { padding: 8px 4px; border-bottom: 1px solid #f4f4f5; font-size: 14px; }
  .num { text-align: right; }
  .totals { width: 280px; margin-left: auto; }
  .totals td { border-bottom: none; padding: 4px; }
  .totals .label { color: #71717a; }
  .tax-breakdown { width: 280px; margin-left: auto; margin-top: 14px; font-size: 12px; }
  .tax-breakdown th { text-align: left; padding: 4px; border-bottom: 1px solid #e4e4e7; }
  .tax-breakdown th.num, .tax-breakdown td.num { text-align: right; }
  .tax-breakdown td { padding: 4px; border-bottom: none; }
  .tax-breakdown .label { color: #71717a; }
  .grand-total td { font-weight: 700; font-size: 16px; border-top: 2px solid #18181b; padding-top: 8px; }
  .notes { margin-top: 24px; font-size: 13px; color: #52525b; white-space: pre-wrap; }
  .gift-message { margin: 24px 0; padding: 16px 20px; border: 2px dashed #18181b; border-radius: 8px; break-inside: avoid; }
  .gift-message h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #71717a; margin: 0 0 8px; }
  .gift-message p { margin: 0; text-align: start; unicode-bidi: plaintext; font-size: 17px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .cash-due-box { width: 280px; margin-left: auto; margin-top: 12px; padding: 12px 16px; border: 2px solid #18181b; border-radius: 6px; display: flex; justify-content: space-between; align-items: baseline; }
  .cash-due-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #71717a; }
  .cash-due-amount { font-size: 20px; font-weight: 700; }
  .cash-block { margin-top: 16px; padding: 20px; border-radius: 8px; text-align: center; font-size: 26px; font-weight: 800; letter-spacing: 0.02em; }
  .cash-block-due { background: #18181b; color: #ffffff; }
  .cash-block-paid { background: #ecfdf5; color: #047857; border: 2px solid #047857; }
  @media print { body { padding: 0; } .cash-block-due { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }${data.arabic ? "\n  .ar { display: block; font-family: 'Segoe UI', Tahoma, 'Noto Naskh Arabic', Arial, sans-serif; letter-spacing: 0; text-transform: none; line-height: 1.6; text-align: left; }\n  .num .ar, .doc-title .ar { text-align: right; }\n  .totals, .tax-breakdown, .cash-due-box { width: 340px; }" : ''}
</style>
</head>
<body>
  <div class="header">
    <div>
      <p class="shop-name">${named(data.shopName)}</p>
      ${data.shopAddress ? `<p class="muted">${typed(data.shopAddress)}</p>` : ''}
      ${data.shopEmail ? `<p class="muted">${escapeHtml(data.shopEmail)}</p>` : ''}
      ${showMoney && data.shopTrn ? `<p class="muted">TRN: ${escapeHtml(data.shopTrn)}${data.arabic ? arabicSpan(`${inArabic('Tax registration number')}: ${escapeHtml(data.shopTrn)}`) : ''}</p>` : ''}
    </div>
    <div>
      <p class="doc-title">${both(title)}</p>
      <p class="doc-number">${escapeHtml(data.invoiceNumber)}</p>
      <p class="doc-number">${data.issuedAt.toLocaleDateString()}</p>
    </div>
  </div>

  <div class="addresses">
    <div>
      <h3>${slipGift ? 'Deliver to' : both(msg('Bill To'))}</h3>
      <p class="muted">
        ${slipGift ? giftAddressee : buyer}
        ${typed(data.order.customerAddress)}<br />
        ${[data.order.area, data.order.regionName].flatMap((v) => (v ? [typed(v)] : [])).join(', ')}${data.order.regionName && data.arabic?.[data.order.regionName] ? arabicSpan(escapeHtml(data.arabic[data.order.regionName])) : ''}
      </p>
      ${
        slipGift
          ? slipGift.hideSender
            ? ''
            : `<h3>From</h3><p class="muted">${typed(data.order.customerName)}</p>`
          : data.order.receiverName && data.order.receiverPhone
          ? `<h3>${both(msg('Receiver'))}</h3><p class="muted"><strong>${typed(data.order.receiverName)}</strong><br />${escapeHtml(data.order.receiverPhone)}</p>`
          : ''
      }
      ${
        data.type === 'PACKING_SLIP' && data.order.addressUnverified
          ? '<p class="address-unverified">Address not verified on a map, please confirm with the customer</p>'
          : ''
      }
    </div>
    <div>
      <h3>${both(msg('Order'))}</h3>
      <p class="muted">
        Order #${data.order.shopOrderNumber}<br />
        ${data.order.createdAt.toLocaleDateString()}
        ${
          data.creditNote
            ? `<br />Against invoice ${escapeHtml(data.creditNote.originalInvoiceNumber)} (${data.creditNote.originalInvoiceIssuedAt.toLocaleDateString()})<br />Reason: ${escapeHtml(data.creditNote.reason)}`
            : ''
        }
      </p>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>${both(msg('Item'))}</th>
        <th class="num">${both(msg('Qty'))}</th>
        ${showMoney ? `<th class="num">${both(msg('Price'))}</th><th class="num">${both('Total')}</th>` : ''}
        ${showTaxColumn ? `<th class="num">${both('Tax')}</th>` : ''}
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>

  ${showMoney ? `<table class="totals">${totalsRows}</table>` : ''}
  ${breakdownTable}

  ${noteBlock}${giftBlock}

  ${codBlock}

  ${data.notes ? `<p class="notes">${typed(data.notes)}</p>` : ''}
</body>
</html>`;
}
