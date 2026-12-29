import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';

// The sums of buying, without a database, so each rule is tested on its own.

// What one unit costs after the supplier's discount. A rate: up to 4 decimals.
export function netPrice(price: number, discountPercent = 0): number {
  return (
    Math.round((price * (100 - discountPercent) * 1_000_000) / 100) / 1_000_000
  );
}

// A line, rounded once in its own currency. The price stays a rate.
export function lineMoney(
  quantity: number,
  price: number,
  discountPercent: number,
  currency: string,
): number {
  const factor = minorUnitFactor(currency);
  // Whole ten-thousandths and hundredths of a percent first, so 0.1 + 0.2 never decides
  // which way half a fils goes.
  const p = Math.round(price * 10_000);
  const d = Math.round((100 - discountPercent) * 100);
  const q = Math.round(quantity * 10_000);
  return (
    Number(
      roundDivide(
        BigInt(q) * BigInt(p) * BigInt(d) * BigInt(factor),
        10n ** 12n,
      ),
    ) / factor
  );
}

// Half goes up (away from zero for a negative amount).
export function roundDivide(value: bigint, by: bigint): bigint {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const q = (v * 2n + by) / (by * 2n);
  return neg ? -q : q;
}

export function taxOn(net: number, rate: number, currency: string): number {
  const factor = minorUnitFactor(currency);
  const minor = BigInt(Math.round(net * factor));
  return (
    Number(roundDivide(minor * BigInt(Math.round(rate * 100)), 10_000n)) /
    factor
  );
}

export function addMoney(amounts: number[], currency: string): number {
  const factor = minorUnitFactor(currency);
  return amounts.reduce((s, a) => s + Math.round(a * factor), 0) / factor;
}

// The money for the pieces between `before` and `after` of a line of `ordered` pieces.
// Taken as a difference of running totals, so however an order arrives in parts, the
// parts add up to the line to the last fils.
export function partOfLine(
  lineTotal: number,
  ordered: number,
  before: number,
  after: number,
  currency: string,
): number {
  const factor = minorUnitFactor(currency);
  const total = BigInt(Math.round(lineTotal * factor));
  const upTo = (n: number) => roundDivide(total * BigInt(n), BigInt(ordered));
  return Number(upTo(after) - upTo(before)) / factor;
}

// Splits an amount by weight without losing a fils: everybody gets the whole part, the
// leftover units go to the largest remainders, first line first.
export function split(
  amount: number,
  weights: number[],
  currency: string,
): number[] {
  const factor = minorUnitFactor(currency);
  const total = BigInt(Math.round(amount * factor));
  // Weights with up to 6 decimals (a value or a count).
  const w = weights.map((x) => BigInt(Math.round(Math.max(0, x) * 1_000_000)));
  let sum = w.reduce((a, b) => a + b, 0n);
  if (sum === 0n) {
    w.fill(1n);
    sum = BigInt(w.length);
  }
  const base = w.map((x) => (total * x) / sum);
  const rest = w.map((x, i) => ({ i, r: (total * x) % sum }));
  let left = total - base.reduce((a, b) => a + b, 0n);
  rest.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rest) {
    if (left <= 0n) break;
    base[i] += 1n;
    left -= 1n;
  }
  return base.map((b) => Number(b) / factor);
}

export interface PriceRow {
  id: number;
  supplierId: number;
  ingredientId: number;
  unitName: string | null;
  unitFactor: number;
  minQuantity: number;
  price: number;
  discountPercent: number;
  currency: string;
  leadTimeDays: number | null;
  validFrom: string | null;
  validTo: string | null;
}

// Which of a supplier's prices counts for this many stock units on this day: a price for
// the same unit first, then the biggest quantity step that is reached, then the newest.
export function pickPrice(
  rows: PriceRow[],
  p: {
    stockQuantity: number;
    day: string;
    currency?: string;
    unitFactor?: number;
  },
): PriceRow | null {
  const ok = rows.filter(
    (r) =>
      (!p.currency || r.currency === p.currency) &&
      (!r.validFrom || r.validFrom <= p.day) &&
      (!r.validTo || r.validTo >= p.day) &&
      r.minQuantity * r.unitFactor <= p.stockQuantity,
  );
  if (!ok.length) return null;
  const same = (r: PriceRow) => (p.unitFactor === r.unitFactor ? 0 : 1);
  return [...ok].sort(
    (a, b) =>
      same(a) - same(b) ||
      b.minQuantity * b.unitFactor - a.minQuantity * a.unitFactor ||
      netPrice(a.price, a.discountPercent) / a.unitFactor -
        netPrice(b.price, b.discountPercent) / b.unitFactor ||
      b.id - a.id,
  )[0];
}

// Twenty stems from a supplier who sells boxes of 25: the price is the one of the smallest
// quantity they do sell.
export function priceOrSmallest(
  rows: PriceRow[],
  stockQuantity: number,
  day: string,
): PriceRow | null {
  const at = (n: number) => pickPrice(rows, { stockQuantity: n, day });
  const from = rows
    .map((r) => r.minQuantity * r.unitFactor)
    .sort((a, b) => a - b)
    .find((n) => at(n));
  return at(stockQuantity) ?? (from === undefined ? null : at(from));
}

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

// The day it is at the shop.
export function shopDay(timezone: string | null, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Dubai',
  }).format(at);
}

// ---- the three-way check ----

export type BillPolicy = 'ordered' | 'received';
export type CheckResult = 'pay' | 'wait' | 'look';

export interface CheckedLine {
  description: string;
  ordered: number;
  received: number;
  // On all confirmed bills and this one, less credit notes, in stock units.
  billed: number;
  policy: BillPolicy;
  // Nothing more will come.
  closed: boolean;
  // What the order says for one stock unit, and what this bill says.
  orderPrice: number;
  billPrice: number;
}

export interface Problem {
  code:
    | 'more_than_ordered'
    | 'more_than_received'
    | 'not_received_yet'
    | 'price_higher'
    | 'price_lower';
  result: Exclude<CheckResult, 'pay'>;
  line: string;
  text: string;
}

export function checkLine(l: CheckedLine, tolerancePercent: number): Problem[] {
  const out: Problem[] = [];
  const line = l.description;
  const allowed = l.closed ? l.received : Math.max(l.ordered, l.received);
  if (l.billed > allowed) {
    out.push({
      code: l.closed ? 'more_than_received' : 'more_than_ordered',
      result: 'look',
      line,
      text: l.closed
        ? `Billed for ${l.billed}, received ${l.received}. Nothing more is coming.`
        : `Billed for ${l.billed}, ordered ${l.ordered}.`,
    });
  } else if (l.policy === 'received' && l.billed > l.received) {
    out.push({
      code: 'not_received_yet',
      result: 'wait',
      line,
      text: `Billed for ${l.billed}, received ${l.received} so far.`,
    });
  }
  const diff = l.billPrice - l.orderPrice;
  // A price is a rate with 4 decimals; anything smaller is the way it was divided.
  const free =
    Math.max((l.orderPrice * tolerancePercent) / 100, 0.00006) + 1e-9;
  if (Math.abs(diff) > free) {
    out.push({
      code: diff > 0 ? 'price_higher' : 'price_lower',
      result: 'look',
      line,
      text: `The price is ${diff > 0 ? 'higher' : 'lower'} than on the order.`,
    });
  }
  return out;
}

export function checkResult(problems: Problem[]): CheckResult {
  if (problems.some((p) => p.result === 'look')) return 'look';
  return problems.length ? 'wait' : 'pay';
}

// What a person said yes to. Another difference later asks again.
export function problemsKey(problems: Problem[]): string {
  return problems
    .filter((p) => p.result === 'look')
    .map((p) => `${p.code}:${p.line}:${p.text}`)
    .sort()
    .join('|');
}

// ---- how much to order ----

export interface Need {
  sold: number;
  days: number;
  cover: number;
  stock: number;
  onOrder: number;
}

// Sales of the chosen days, stretched to the days to cover, less what is there and what is
// on its way. Whole units, rounded up.
export function suggestedQuantity(n: Need): number {
  if (n.sold <= 0 || n.days <= 0) return 0;
  const need = Math.ceil((n.sold * n.cover) / n.days - 1e-9);
  return Math.max(0, need - Math.max(0, n.stock) - Math.max(0, n.onOrder));
}

export function toUnits(stockQuantity: number, factor: number): number {
  return Math.ceil(stockQuantity / factor);
}

// How a supplier's bill number is compared: "INV 0012" and "inv-0012" are the same paper.
export function sameNumber(a: string): string {
  return a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export { roundMoney };
