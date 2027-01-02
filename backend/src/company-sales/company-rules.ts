import { minorUnitFactor } from '../common/currency-minor-units';
import { addDays } from '../buying/buying-rules';

// The sums of company sales: what a line of an order is worth on an invoice, a deposit
// and taking it off again, how late money is, and when a repeating order comes round.
// Everything is counted in the smallest unit of the currency (fils), so nothing is lost.

export { addDays };

// An amount of a row in the smallest unit of its currency.
export const minorOf = (
  v: string | number | null | undefined,
  currency: string,
): number => Math.round(Number(v ?? 0) * minorUnitFactor(currency));

// ---------------------------------------------------------------- tax number

// Only the shape is checked. Whether the number exists is for the shop to ask.
const TRN_SHAPES: Record<string, { shape: RegExp; words: string }> = {
  AE: { shape: /^\d{15}$/, words: 'A UAE tax number has 15 digits' },
  SA: {
    shape: /^3\d{13}3$/,
    words: 'A Saudi tax number has 15 digits and starts and ends with 3',
  },
  BH: { shape: /^\d{15}$/, words: 'A Bahrain tax number has 15 digits' },
  OM: {
    shape: /^OM\d{10}$/,
    words: 'An Oman tax number is OM and 10 digits',
  },
};

export function cleanTrn(value: string | null | undefined): string | null {
  const v = (value ?? '').replace(/[\s-]/g, '').toUpperCase();
  return v || null;
}

export function trnProblem(
  trn: string | null,
  country: string | null,
): string | null {
  if (!trn) return null;
  const rule = TRN_SHAPES[country ?? 'AE'];
  if (rule) return rule.shape.test(trn) ? null : rule.words;
  return /^[A-Z0-9]{5,30}$/.test(trn)
    ? null
    : 'A tax number has only letters and digits';
}

// ------------------------------------------------------------ sharing amounts

// Shares a whole amount by weight so that the parts always add up to it.
export function share(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

// ---------------------------------------------------------- lines of an order

export interface OrderAmounts {
  total: string | number;
  deliveryFee: string | number | null;
  discountAmount: string | number | null;
  taxAmount: string | number | null;
  currency: string;
}

export interface OrderItemAmounts {
  id: number;
  quantity: number;
  priceAtPurchase: string | number;
  taxClassId: number | null;
  taxRate: string | number | null;
  taxAmount: string | number | null;
}

export interface Amounts {
  net: number;
  tax: number;
  discount: number;
}

export interface OrderPart extends Amounts {
  // NULL: the delivery fee.
  itemId: number | null;
  quantity: number;
  taxClassId: number | null;
  // NULL: not known.
  taxRate: number | null;
}

// An order as lines that add up to exactly its total: each with its share of the order's
// discount and the tax that was saved on it. Nothing is worked out from today's rates.
export function orderParts(
  order: OrderAmounts,
  items: OrderItemAmounts[],
  shopTaxInclusive: boolean,
): { parts: OrderPart[]; taxInclusive: boolean } {
  const minor = (v: string | number | null) => minorOf(v, order.currency);
  const factor = minorUnitFactor(order.currency);
  const goods = items.map((i) =>
    Math.round(Number(i.priceAtPurchase) * i.quantity * factor),
  );
  const goodsSum = goods.reduce((a, b) => a + b, 0);
  const fee = minor(order.deliveryFee);
  const total = minor(order.total);
  const orderTax = minor(order.taxAmount);
  let discount = Math.min(minor(order.discountAmount), goodsSum);
  const charged = goodsSum - discount + fee;
  const near = (n: number) => Math.abs(n - total);
  let taxInclusive =
    orderTax === 0
      ? shopTaxInclusive
      : near(charged) < near(charged + orderTax);
  // A staff discount on a custom order is in the total and nowhere else on the order. When
  // the amounts add up neither with nor without the tax, what is missing is that discount.
  const missing = charged + (shopTaxInclusive ? 0 : orderTax) - total;
  const rounding = items.length + 1;
  if (
    order.discountAmount === null &&
    missing > rounding &&
    missing <= goodsSum &&
    near(charged) > rounding &&
    near(charged + orderTax) > rounding
  ) {
    discount = missing;
    taxInclusive = shopTaxInclusive;
  }
  const off = share(discount, goods);
  const tax = items.map((i) => minor(i.taxAmount));
  let feeTax = orderTax - tax.reduce((a, b) => a + b, 0);
  // A few fils are the rounding of the lines, not a tax on the delivery.
  if (fee === 0 || Math.abs(feeTax) <= items.length) {
    const biggest = tax.indexOf(Math.max(...tax));
    if (biggest >= 0) tax[biggest] += feeTax;
    feeTax = 0;
  }
  const parts: OrderPart[] = items.map((i, n) => ({
    itemId: i.id,
    quantity: i.quantity,
    discount: off[n],
    net: goods[n] - off[n] - (taxInclusive ? tax[n] : 0),
    tax: tax[n],
    taxClassId: i.taxClassId,
    taxRate: i.taxRate === null ? null : Number(i.taxRate),
  }));
  if (fee > 0) {
    const net = fee - (taxInclusive ? feeTax : 0);
    parts.push({
      itemId: null,
      quantity: 1,
      discount: 0,
      net,
      tax: feeTax,
      taxClassId: null,
      taxRate: feeTax > 0 ? Math.round((feeTax / net) * 1000) / 10 : null,
    });
  }
  // Total and tax were each rounded on their own, so they can be one fils apart. The total
  // is what is owed: the biggest line takes the difference.
  const apart = total - parts.reduce((sum, p) => sum + p.net + p.tax, 0);
  if (apart && parts.length) {
    const big = parts.reduce((a, b) => (b.net > a.net ? b : a));
    big.net += apart;
    big.discount -= apart;
  }
  return { parts, taxInclusive };
}

// What `quantity` more pieces of a line are worth, when `done` were invoiced for `soFar`
// already. The last piece takes what is left, so the parts add up to the line.
export function partOf(
  line: OrderPart,
  quantity: number,
  done: number,
  soFar: Amounts,
): Amounts {
  const upTo = (v: number) =>
    done + quantity >= line.quantity
      ? v
      : Math.round((v * (done + quantity)) / line.quantity);
  return {
    net: upTo(line.net) - soFar.net,
    tax: upTo(line.tax) - soFar.tax,
    discount: upTo(line.discount) - soFar.discount,
  };
}

// ------------------------------------------------------------------- deposits

export interface TaxGroup {
  taxClassId: number | null;
  taxRate: number | null;
  net: number;
  tax: number;
}

export const groupKey = (g: Pick<TaxGroup, 'taxClassId' | 'taxRate'>) =>
  `${g.taxClassId ?? ''}:${g.taxRate ?? ''}`;

export function taxGroups(
  lines: Pick<TaxGroup, 'taxClassId' | 'taxRate' | 'net' | 'tax'>[],
): TaxGroup[] {
  const by = new Map<string, TaxGroup>();
  for (const l of lines) {
    const g = by.get(groupKey(l));
    if (g) {
      g.net += l.net;
      g.tax += l.tax;
    } else
      by.set(groupKey(l), {
        taxClassId: l.taxClassId,
        taxRate: l.taxRate,
        net: l.net,
        tax: l.tax,
      });
  }
  return [...by.values()];
}

// A deposit carries the same mix of tax as the order it is for.
export function depositLines(amount: number, order: TaxGroup[]): TaxGroup[] {
  const gross = order.map((g) => g.net + g.tax);
  return share(amount, gross)
    .map((part, i) => {
      const tax =
        gross[i] > 0 ? Math.round((order[i].tax * part) / gross[i]) : 0;
      return { ...order[i], tax, net: part - tax };
    })
    .filter((g) => g.net + g.tax > 0);
}

// How much of the deposits still open is taken off an invoice, for each tax rate.
export function depositOff(invoice: TaxGroup[], open: TaxGroup[]): TaxGroup[] {
  const out: TaxGroup[] = [];
  for (const d of open) {
    const mine = invoice.find((g) => groupKey(g) === groupKey(d));
    if (!mine) continue;
    const has = d.net + d.tax;
    const gross = Math.min(has, mine.net + mine.tax);
    if (gross <= 0) continue;
    const tax = gross === has ? d.tax : Math.round((d.tax * gross) / has);
    out.push({ ...d, tax, net: gross - tax });
  }
  return out;
}

// ------------------------------------------------------------------ money owed

export const AGE_GROUPS = ['notDue', 'd30', 'd60', 'd90', 'older'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

// 0 to 30 days late starts the day after the due date.
export function ageOf(dueOn: string | null, today: string): AgeGroup {
  const late = dueOn ? daysBetween(dueOn, today) : 0;
  if (late <= 0) return 'notDue';
  if (late <= 30) return 'd30';
  if (late <= 60) return 'd60';
  if (late <= 90) return 'd90';
  return 'older';
}

// -------------------------------------------------------------- repeating orders

export interface Repeat {
  every: 'week' | 'month';
  everyCount: number;
  // 1 Monday to 7 Sunday. Only for weeks.
  weekdays: number[];
  startsOn: string;
  endsOn: string | null;
}

const isoWeekday = (day: string) =>
  new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

// The days a repeating order falls on, from one day to another, both included.
export function repeatDays(r: Repeat, from: string, to: string): string[] {
  const last = r.endsOn && r.endsOn < to ? r.endsOn : to;
  const first = from < r.startsOn ? r.startsOn : from;
  const out: string[] = [];
  if (r.every === 'week') {
    const days = r.weekdays.length ? r.weekdays : [isoWeekday(r.startsOn)];
    const monday = addDays(r.startsOn, 1 - isoWeekday(r.startsOn));
    for (let d = first; d <= last; d = addDays(d, 1)) {
      const week = Math.floor(daysBetween(monday, d) / 7);
      if (week % r.everyCount === 0 && days.includes(isoWeekday(d)))
        out.push(d);
    }
    return out;
  }
  const [y, m, day] = r.startsOn.split('-').map(Number);
  for (let n = 0; ; n += r.everyCount) {
    const month = new Date(Date.UTC(y, m - 1 + n, 1));
    // The 31st becomes the last day of a shorter month.
    const end = new Date(
      Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0),
    ).getUTCDate();
    month.setUTCDate(Math.min(day, end));
    const d = month.toISOString().slice(0, 10);
    if (d > last) return out;
    if (d >= first) out.push(d);
  }
}
