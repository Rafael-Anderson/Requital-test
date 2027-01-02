import type { Role } from './book-accounts';

// Entries are worked out in whole numbers of the smallest unit (fils), so nothing is ever
// rounded while adding. A line is one signed number: above zero is debit, below is credit.

export interface Tags {
  outletId?: number | null;
  labelId?: number | null;
  detail?: string | null;
  customerId?: number | null;
  companyId?: number | null;
  supplierId?: number | null;
  taxKind?: string | null;
  taxRate?: number | null;
}

// Where a line goes: a role, an expense category, or an account a person chose.
export type Target = Role | `cat:${string}` | `acc:${number}`;

export interface Line extends Tags {
  to: Target;
  // Smallest units: debit above zero, credit below.
  amount: number;
  // For a paper in another currency: this line was in the books at another rate already.
  rate?: number;
}

// Something a person has to answer or put right. The text is shown to them.
export class BookProblem extends Error {}

const TAGS: (keyof Tags)[] = [
  'outletId',
  'labelId',
  'detail',
  'customerId',
  'companyId',
  'supplierId',
  'taxKind',
  'taxRate',
];

export const keyOf = (l: Pick<Line, 'to' | 'rate'> & Tags) =>
  [l.to, l.rate ?? '', ...TAGS.map((t) => l[t] ?? '')].join('|');

export const totalOf = (lines: Pick<Line, 'amount'>[]) =>
  lines.reduce((sum, l) => sum + l.amount, 0);

// Lines for the same account and tags become one. Nothing is left of a zero.
export function merge(lines: Line[]): Line[] {
  const by = new Map<string, Line>();
  for (const l of lines) {
    const k = keyOf(l);
    const have = by.get(k);
    if (have) have.amount += l.amount;
    else by.set(k, { ...l });
  }
  return [...by.values()].filter((l) => l.amount !== 0);
}

// What has to be posted so that `posted` becomes `wanted`. This is how every document gets
// into the books: a repeated event finds nothing to do, and a change or a cancelled paper
// is a new entry for exactly the difference.
export const difference = (wanted: Line[], posted: Line[]): Line[] =>
  merge([...wanted, ...posted.map((l) => ({ ...l, amount: -l.amount }))]);

// In the currency of the books. What the rounding leaves goes to exchange differences, so
// the entry still adds up to zero.
export function convert(
  lines: Line[],
  // One unit of the paper's currency, and how many of the smallest units each side has.
  rate: number,
  units = 1,
): Line[] {
  if (rate * units === 1 && lines.every((l) => l.rate === undefined))
    return lines;
  const out = lines.map(({ rate: own, ...l }) => ({
    ...l,
    amount: Math.round(l.amount * (own ?? rate) * units),
  }));
  const left = totalOf(out);
  if (left !== 0) out.push({ to: 'exchange', amount: -left });
  return merge(out);
}

// Splits an amount by weight without losing a unit.
export function shareOut(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.abs(b), 0);
  if (!weights.length) return [];
  if (sum === 0) return weights.map((_, i) => (i === 0 ? amount : 0));
  const sign = amount < 0 ? -1 : 1;
  const whole = Math.abs(amount);
  const exact = weights.map((w) => (whole * Math.abs(w)) / sum);
  const out = exact.map(Math.floor);
  let left = whole - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out.map((x) => x * sign);
}

// ---- days and months, as text ----

export const lastDayOfMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

export const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);

// How many whole months of a schedule are over on this day.
export function monthsDone(
  firstMonth: string,
  months: number,
  day: string,
): number {
  let n = 0;
  while (n < months && lastDayOfMonth(addMonths(firstMonth, n)) <= day) n += 1;
  return n;
}

// The first `done` of `months` equal parts. The last one takes what is left.
export const straightLine = (total: number, months: number, done: number) =>
  done >= months ? total : Math.floor((total * done) / months);
