import { createHash } from 'crypto';
import {
  ChannelParseError,
  type CanonicalChannelLine,
  type CanonicalChannelOrder,
  type CanonicalOrderStatus,
  type ChannelHandover,
} from '../../channel.types';
import { assertCanonicalOrder } from '../../canonical-order';

// Pure translation of a Deliveroo Order API order object (the webhook's
// `body.order`, and the element of `Get Orders`) into the canonical order.
// Field names and meanings are VERIFIED from the public reference pages
// (order-events-webhook, get-order-v2, 2026-10-21); anything not stated there is
// marked INFERRED. Money is `{fractional, currency_code}` in minor units.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v : null;

interface Money {
  minor: number;
  currency: string;
}

function money(v: unknown): Money | null {
  if (!isObj(v)) return null;
  const f = v.fractional;
  const c = typeof v.currency_code === 'string' ? v.currency_code.trim() : '';
  if (!Number.isSafeInteger(f) || (f as number) < 0) return null;
  if (!/^[A-Za-z]{3}$/.test(c)) return null;
  return { minor: f as number, currency: c.toUpperCase() };
}

function iso(v: unknown): string | null {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;
}

// The id the marketplace holds for the location; the ONLY place the location id
// is read (routing key and nothing else). Webhook shape: body.order.location_id.
// The order object of an Order API event ({event, body: {order}}) or a Picking
// API event ({event, order}, VERIFIED: webhook-receiver-example reference).
export function orderOf(payload: unknown): Obj | null {
  if (!isObj(payload)) return null;
  if (isObj(payload.body) && isObj(payload.body.order))
    return payload.body.order;
  if (isObj(payload.order)) return payload.order;
  return null;
}

export function locationIdOf(payload: unknown): string | null {
  const order = orderOf(payload);
  if (!order) return null;
  const v = order.location_id;
  const s =
    typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : typeof v === 'string'
        ? v
        : null;
  return s !== null && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/.test(s) ? s : null;
}

export function mapStatus(status: unknown): CanonicalOrderStatus {
  // Picking API statuses are documented in upper case (PLACED, ACCEPTED, ...)
  // in one page and lower case in the payload reference: accept both.
  switch (typeof status === 'string' ? status.toLowerCase() : status) {
    case 'placed':
      return 'placed';
    // `confirmed` is the scheduled-order step AFTER acceptance: still accepted.
    case 'accepted':
    case 'confirmed':
      return 'accepted';
    case 'rejected':
      return 'rejected';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    case 'delivered':
      return 'delivered';
    default:
      // `pending` and anything new: keep the vendor word in externalStatus.
      return 'other';
  }
}

// fulfillment_type (VERIFIED enum). Which party delivers decides order.orderType
// (see the plan, section 5.4). `restaurant` = the merchant's own rider.
// INFERRED: autonomous, table_service, catering have no documented meaning for a
// florist; they map to the two handovers that NEVER reach the driver dispatch
// lists, which is the safe direction.
// A Picking order has no fulfillment_type but an order_type (VERIFIED enum:
// delivery / pickup), where pickup means the customer collects it.
function handoverOf(t: unknown, orderType: unknown): ChannelHandover {
  if (t === undefined && orderType === 'pickup') return 'customer_pickup';
  switch (t) {
    case 'restaurant':
      return 'merchant_delivery';
    case 'customer':
    case 'table_service':
      return 'customer_pickup';
    default:
      return 'marketplace_courier';
  }
}

// Acceptance window. VERIFIED (patch-order): "an ASAP order not accepted within
// 10 minutes is rejected automatically; 7 for Kuwait and UAE". There is no
// deadline field in the payload, so it is derived from the placed time. The
// market is the prefix of the order id (`{market}:{uuid}`, VERIFIED format).
// INFERRED: an unknown market uses the shorter window (alerting early is safe).
export function acceptWindowMinutes(orderId: string): number {
  const market = orderId.split(':')[0]?.toUpperCase() ?? '';
  if (market === 'AE' || market === 'KW') return 7;
  return /^[A-Z]{2}$/.test(market) ? 10 : 7;
}

// Picking orders carry their own deadline: `eta` holds start_picking_by and
// end_picking_by (VERIFIED, orca-jit-orders). Extended for just-in-time orders,
// so it wins over the derived window. The latest one is when it is rejected.
function pickingDeadline(eta: unknown): string | null {
  const times = (Array.isArray(eta) ? eta : [])
    .filter(isObj)
    .map((e) => Date.parse(typeof e.timestamp === 'string' ? e.timestamp : ''))
    .filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

function modifierText(mods: unknown, depth = 0): string[] {
  if (!Array.isArray(mods) || depth > 6) return [];
  const out: string[] = [];
  for (const m of mods) {
    if (!isObj(m)) continue;
    const name = str(m.name);
    const q = Number.isSafeInteger(m.quantity) ? (m.quantity as number) : 1;
    if (name) out.push(q > 1 ? `${name} x${q}` : name);
    out.push(...modifierText(m.modifiers, depth + 1));
  }
  return out;
}

// unit_price + each modifier's unit_price x quantity (nested). Used only to
// cross-check item.total_price (see lineUnitPrice).
function computedUnit(item: Obj, cur: string, depth = 0): number {
  const base = money(item.unit_price);
  let sum = base && base.currency === cur ? base.minor : 0;
  if (Array.isArray(item.modifiers) && depth < 6) {
    for (const m of item.modifiers) {
      if (!isObj(m)) continue;
      const q = Number.isSafeInteger(m.quantity) ? (m.quantity as number) : 1;
      sum += computedUnit(m, cur, depth + 1) * q;
    }
  }
  return sum;
}

// Per-unit price including modifiers, before discount. VERIFIED: item.total_price
// is "price per unit including the item's modifiers, before discounts; multiply
// by quantity" for live orders, but "already the line total, do not multiply" for
// TEST orders (get-order-v2). A quantity above 1 whose total_price equals
// computed-unit x quantity is the test-order shape, so the computed unit price is
// used there. INFERRED: modifier.quantity is per one parent unit.
// A Picking item says it outright: total_unit_price is "what is charged per unit
// including modifiers" (VERIFIED, picking-v2 references), so it wins. It is also
// the only correct one for a replacement whose price Deliveroo lowered.
function lineUnitPrice(item: Obj, qty: number, cur: string): number {
  const charged = money(item.total_unit_price);
  if (charged && charged.currency === cur) return charged.minor;
  const computed = computedUnit(item, cur);
  const total = money(item.total_price);
  if (!total || total.currency !== cur) return computed;
  if (qty > 1 && computed > 0 && total.minor === computed * qty)
    return computed;
  return total.minor;
}

// Items without a pos_item_id cannot be mapped by a stable id. INFERRED: a stable
// synthetic id from the item name lets the merchant map it once; it never maps to
// a product by itself, so the order waits in needs_mapping.
function externalItemIdOf(item: Obj): string {
  const id = item.pos_item_id;
  if (typeof id === 'string' && id.trim().length > 0 && id.length <= 191)
    return id;
  if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
  const name = (str(item.name) ?? 'unnamed').trim().toLowerCase();
  return `name:${createHash('sha256').update(name).digest('hex').slice(0, 24)}`;
}

function mapLine(item: unknown, cur: string): CanonicalChannelLine {
  if (!isObj(item)) throw new ChannelParseError('an item is not an object');
  const qty = item.quantity;
  if (!Number.isSafeInteger(qty) || (qty as number) < 1)
    throw new ChannelParseError('an item has no valid quantity');
  const notes: string[] = [];
  const mods = modifierText(item.modifiers);
  if (mods.length) notes.push(`+ ${mods.join(', ')}`);
  const vw = item.variable_weight;
  if (isObj(vw) && vw.is_variable_weight === true && isObj(vw.final_weight)) {
    const w = vw.final_weight;
    if (typeof w.value === 'number')
      notes.push(`Weight ${w.value} ${str(w.unit_of_measure) ?? ''}`.trim());
  }
  const disc = money(item.discount_amount);
  return {
    externalItemId: externalItemIdOf(item),
    name: str(item.name) ?? 'Item',
    quantity: qty as number,
    unitPriceMinor: lineUnitPrice(item, qty as number, cur),
    discountMinor: disc && disc.currency === cur ? disc.minor : null,
    // VERIFIED: the order schema carries no tax field.
    taxMinor: null,
    note: notes.length ? notes.join(' | ') : null,
  };
}

// What the customer pays once items were changed. total_price stays what it was
// when the order was placed (VERIFIED: "unaffected by substitutions"), so for an
// order with archived (changed) items the "after substitutions" total is used.
function wasChanged(o: Obj): boolean {
  return Array.isArray(o.archived_items) && o.archived_items.length > 0;
}

// 0 while something is still on the order is "not worked out" (the sandbox sends
// it, 2026-12-23), never a free order.
function totalAfterChange(o: Obj): Money | null {
  const total = money(o.total_after_substitutions);
  const left = (Array.isArray(o.items) ? o.items : []).filter(isLive);
  return total && total.minor === 0 && left.length > 0 ? null : total;
}

function chargedTotal(o: Obj): Money | null {
  return (wasChanged(o) ? totalAfterChange(o) : null) ?? money(o.total_price);
}

// An item changed to nothing can stay in the list with quantity 0 (VERIFIED:
// "quantity ... 0 if removed").
const isLive = (i: unknown) => !(isObj(i) && i.quantity === 0);

// Whether every item says which line it is. The Orders API sends the same order
// without item ids (seen live, 2026-12-23): such a list cannot be compared line by
// line with the stored one, so it never changes items.
export function hasItemIds(order: unknown): boolean {
  const items = isObj(order) && Array.isArray(order.items) ? order.items : [];
  return items.filter(isLive).every((i) => isObj(i) && !!str(i.id));
}

// The lines and money of a Picking order, to compare with what the Requital
// order holds. No customer data. Null when the payload does not carry them.
export type SnapshotLine = CanonicalChannelLine & {
  // Deliveroo's id for the line. Absent on a snapshot stored before it was kept.
  itemId?: string | null;
};

export interface OrderSnapshot {
  lines: SnapshotLine[];
  currency: string;
  // NULL: items were changed but Deliveroo did not send the new total.
  totalMinor: number | null;
  discountMinor: number | null;
  // Deliveroo says at least one item was changed.
  changed: boolean;
}

export interface SnapshotInfo {
  snapshot: OrderSnapshot;
  // Every id the payload lists, a removed one (quantity 0) included.
  itemIds: string[];
  // Ids Deliveroo itself says were changed, replaced or removed: a payload that
  // still lists one is older. An id that is only absent is NOT one of these.
  retiredIds: string[];
  updatedAtMs: number | null;
}

// The id a changed item says it stands for (VERIFIED, picking-v2 references:
// `amends` and `original` on an item).
function replacedIds(item: unknown): string[] {
  if (!isObj(item)) return [];
  return [item.amends, item.original]
    .map((x) => (isObj(x) ? str(x.id) : str(x)))
    .filter((x): x is string => !!x && x !== item.id);
}

// `answer`: the payload is Deliveroo's answer to our own change, where an empty
// list can mean the only changed item was removed.
export function orderSnapshot(
  order: unknown,
  answer = false,
): SnapshotInfo | null {
  if (!isObj(order) || !Array.isArray(order.items)) return null;
  const changed = wasChanged(order);
  if (order.items.length === 0 && !changed && !answer) return null;
  const total = chargedTotal(order);
  if (!total) return null;
  const cur = total.currency;
  const ids = (v: unknown) =>
    (Array.isArray(v) ? v : [])
      .filter(isObj)
      .map((i) => str(i.id))
      .filter((x): x is string => !!x);
  let lines: SnapshotLine[];
  try {
    lines = order.items.filter(isLive).map((i) => ({
      ...mapLine(i, cur),
      itemId: isObj(i) ? str(i.id) : null,
    }));
  } catch {
    return null;
  }
  const discount = money(order.offer_discount);
  const itemIds = ids(order.items);
  return {
    snapshot: {
      lines,
      currency: cur,
      totalMinor: changed && !totalAfterChange(order) ? null : total.minor,
      discountMinor:
        discount && discount.currency === cur ? discount.minor : null,
      changed,
    },
    itemIds,
    retiredIds: [
      ...ids(order.archived_items),
      ...order.items.flatMap(replacedIds),
    ].filter((i) => !itemIds.includes(i)),
    // The answers to a change carry 0, which is "not said" (sandbox, 2026-12-23).
    updatedAtMs:
      Number.isSafeInteger(order.updated_at_epoch_ms) &&
      (order.updated_at_epoch_ms as number) > 0
        ? (order.updated_at_epoch_ms as number)
        : null,
  };
}

export function mapDeliverooOrder(o: unknown): CanonicalChannelOrder {
  if (!isObj(o)) throw new ChannelParseError('order is not an object');
  const id = str(o.id);
  if (!id || id.length > 191) throw new ChannelParseError('order.id missing');

  // Which total is "what the customer paid" is an open question (plan Q5):
  // total_price is "including fees and discounts deducted"; partner_order_total
  // is the total after substitutions. INFERRED: total_price.
  const total = chargedTotal(o);
  if (!total) throw new ChannelParseError('order.total_price missing');
  const cur = total.currency;
  const m = (v: unknown): number | null => {
    const x = money(v);
    return x && x.currency === cur ? x.minor : null;
  };

  const log = Array.isArray(o.status_log) ? o.status_log : [];
  const placedAt =
    log
      .filter((e): e is Obj => isObj(e) && e.status === 'placed' && !!iso(e.at))
      .map((e) => e.at as string)
      .sort()[0] ?? null;
  const asap = o.asap !== false;
  const acceptBy =
    pickingDeadline(o.eta) ??
    (asap && placedAt
      ? new Date(
          Date.parse(placedAt) + acceptWindowMinutes(id) * 60_000,
        ).toISOString()
      : null);
  const scheduledFor = asap
    ? null
    : (iso(o.prepare_for) ?? iso(o.start_preparing_at));
  // Scheduled orders must be CONFIRMED after acceptance (VERIFIED: the confirm step
  // exists). UNVERIFIED which field carries the deadline: `confirm_at` is read
  // first; `start_preparing_at` (confirm before it) is the fallback, so the
  // merchant is alerted early rather than never. An ASAP order has none.
  const confirmBy = asap
    ? null
    : (iso(o.confirm_at) ?? iso(o.start_preparing_at));

  const delivery = isObj(o.delivery) ? o.delivery : null;
  const cust = isObj(o.customer) ? o.customer : null;
  const address = delivery
    ? [delivery.line1, delivery.line2, delivery.city, delivery.postcode]
        .map(str)
        .filter((x): x is string => !!x)
        .join(', ')
    : '';
  const notes = [
    str(o.order_notes),
    delivery ? str(delivery.note) : null,
    isObj(o.remake_details) && str(o.remake_details.parent_order_id)
      ? `Remake of order ${str(o.remake_details.parent_order_id)}`
      : null,
  ].filter((x): x is string => !!x);

  const items = (Array.isArray(o.items) ? o.items : []).filter(isLive);
  const order: CanonicalChannelOrder = {
    externalOrderId: id,
    displayId: str(o.display_id) ?? str(o.order_number),
    externalStatus: (str(o.status) ?? 'placed').slice(0, 32),
    placedAt,
    acceptBy,
    scheduledFor,
    confirmBy,
    currency: cur,
    handover: handoverOf(o.fulfillment_type, o.order_type),
    lines: items.map((i) => mapLine(i, cur)),
    totals: {
      subtotalMinor: m(o.subtotal),
      // VERIFIED only for restaurant-fulfilled orders (delivery.delivery_fee).
      deliveryFeeMinor: delivery ? m(delivery.delivery_fee) : null,
      discountMinor: m(o.offer_discount),
      // VERIFIED ABSENT from the order schema: tax and commission stay NULL.
      taxMinor: null,
      commissionMinor: null,
      totalMinor: total.minor,
      cashDueMinor: m(o.cash_due),
    },
    customer: {
      name:
        str(cust?.first_name) ??
        (delivery ? str(delivery.customer_name) : null),
      phone:
        str(cust?.contact_number) ??
        (delivery ? str(delivery.contact_number) : null),
      address: address || null,
      notes: notes.length ? notes.join(' | ') : null,
    },
  };
  assertCanonicalOrder(order);
  return order;
}
