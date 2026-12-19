// Pure mapping between Requital data and noon payloads. No I/O, unit-tested.
import { minorUnitDecimals, roundMoney } from '../common/currency-minor-units';
import type { CanonicalChannelOrder } from '../channels/channel.types';
import type { NoonFbpiCustomer, NoonFbpiOrder } from './noon-api.client';

// Requital price plus a markup percent, rounded to the currency's minor unit.
// The compare-at price (when above the price) becomes noon's msrp with the same
// markup. null when the price is not a positive number (nothing is sent).
export function noonPrice(
  price: string,
  compareAt: string | null,
  markupPercent: number,
  currency: string,
): { price: string; msrp: string | null } | null {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return null;
  const m =
    Number.isFinite(markupPercent) && markupPercent > 0 ? markupPercent : 0;
  const dp = minorUnitDecimals(currency);
  const apply = (v: number) =>
    roundMoney(v * (1 + m / 100), currency).toFixed(dp);
  const c = compareAt === null ? NaN : Number(compareAt);
  return {
    price: apply(p),
    msrp: Number.isFinite(c) && c > p ? apply(c) : null,
  };
}

// The absolute quantity noon gets: sellable stock minus the safety buffer,
// never below 0. null = not tracked (nothing is sent: noon would otherwise sell
// without limit).
export function noonQty(
  sellable: number | null | undefined,
  buffer: number,
): number | null {
  if (sellable === null || sellable === undefined || !Number.isFinite(sellable))
    return null;
  return Math.max(
    0,
    Math.floor(sellable) - Math.max(0, Math.floor(buffer || 0)),
  );
}

// GetContent -> our review status. Order of the gates (noon docs, go-live):
// content complete, then a valid image, then QC. 'live' only when QC approved
// and the product is active.
export function reviewStatusFrom(content: Record<string, unknown>): {
  status: 'pending' | 'live' | 'rejected' | 'incomplete';
  reasons: string[];
} {
  const qc = (content.qc ?? {}) as {
    status?: unknown;
    rejection_reasons?: unknown;
    comment?: unknown;
  };
  const reasons: string[] = [];
  if (Array.isArray(qc.rejection_reasons)) {
    for (const r of qc.rejection_reasons) {
      const text =
        typeof r === 'string'
          ? r
          : typeof r === 'object' && r
            ? scalarText(
                (r as { message?: unknown; reason?: unknown }).message ??
                  (r as { reason?: unknown }).reason,
              )
            : '';
      if (text) reasons.push(text.slice(0, 300));
    }
  }
  if (typeof qc.comment === 'string' && qc.comment.trim())
    reasons.push(qc.comment.trim().slice(0, 300));
  const qcStatus = scalarText(qc.status);
  if (qcStatus === 'QC_STATUS_REJECTED') return { status: 'rejected', reasons };
  const overall = scalarText(
    (content as { overall_status?: unknown }).overall_status,
  );
  if (qcStatus === 'QC_STATUS_APPROVED' && overall === 'OVERALL_STATUS_ACTIVE')
    return { status: 'live', reasons };
  if (qcStatus === 'QC_STATUS_NOT_ELIGIBLE' || qcStatus === '') {
    const missing = (content as { missing_attributes?: unknown })
      .missing_attributes;
    if (Array.isArray(missing))
      for (const m of missing.slice(0, 20))
        reasons.push(`Missing: ${String(m).slice(0, 100)}`);
    return { status: 'incomplete', reasons };
  }
  return { status: 'pending', reasons };
}

export const ITEM_CONFIRMED = 'MP_ITEM_STATUS_CONFIRMED';
export const ITEM_CANCELLED = 'MP_ITEM_STATUS_CANCELLED';

// A noon FBPI order as the channel framework's canonical order. One canonical
// line per noon item (FBPI items are single units, each with its own
// mp_item_nr); the external item id is the partner SKU, which the listing saved
// as the mapping. Only CONFIRMED items are lines. noon shares the customer's
// name, city and region only (no phone, no street address): those are what is
// stored. TODO-CONFIRM: delivered_invoice_price is read as the per-unit price
// including VAT.
export function canonicalFromNoon(
  order: NoonFbpiOrder,
  customer: NoonFbpiCustomer | null,
): CanonicalChannelOrder {
  const currency = String(order.currency_code || '').toUpperCase();
  const factor = 10 ** minorUnitDecimals(currency);
  const confirmed = (order.items ?? []).filter(
    (i) => i.mp_status === ITEM_CONFIRMED,
  );
  const lines = confirmed.map((i) => {
    const unitMinor = Math.round(Number(i.delivered_invoice_price) * factor);
    return {
      externalItemId: String(i.partner_sku),
      name: String(i.partner_sku),
      quantity: 1,
      unitPriceMinor: unitMinor,
      taxMinor: null,
      discountMinor: null,
      note: null,
    };
  });
  const totalMinor = lines.reduce(
    (sum, l) => sum + l.unitPriceMinor * l.quantity,
    0,
  );
  const name = [customer?.first_name, customer?.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const place = [customer?.city, customer?.administrative_division]
    .filter(Boolean)
    .join(', ');
  return {
    externalOrderId: String(order.fbpi_order_nr),
    displayId: order.mp_order_nr
      ? String(order.mp_order_nr)
      : String(order.fbpi_order_nr),
    externalStatus: 'acknowledged',
    placedAt: isoOrNull(order.order_created_at),
    acceptBy: null,
    scheduledFor: null,
    confirmBy: null,
    currency,
    handover: 'merchant_delivery',
    lines,
    totals: {
      subtotalMinor: totalMinor,
      deliveryFeeMinor: null,
      taxMinor: null,
      discountMinor: null,
      totalMinor,
      commissionMinor: null,
      cashDueMinor: 0,
    },
    customer: {
      name: name || null,
      phone: null,
      address: place || null,
      notes: null,
    },
  };
}

// The earliest "ship before" date of the order's confirmed items, or null.
export function shipBy(order: NoonFbpiOrder): Date | null {
  let best: Date | null = null;
  for (const i of order.items ?? []) {
    if (i.mp_status !== ITEM_CONFIRMED || !i.estimated_shipping_date) continue;
    const d = new Date(i.estimated_shipping_date);
    if (Number.isNaN(d.getTime())) continue;
    if (!best || d < best) best = d;
  }
  return best;
}

// noon's timestamp format is not documented (TODO-CONFIRM); anything Date can
// read becomes ISO, anything else is unknown (null), never invented.
export function isoOrNull(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// A string or number from noon's JSON as text; anything else (an object, null) is ''.
function scalarText(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}
