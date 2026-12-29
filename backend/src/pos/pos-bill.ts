import {
  minorUnitFactor,
  roundMoney,
  toMinorUnits,
} from '../common/currency-minor-units';
import { computeOrderTotals } from '../public/order-pricing';

export interface BillLineInput {
  id: number;
  productId: number;
  variantId: number | null;
  customName: string | null;
  name: string;
  variantLabel: string | null;
  quantity: number;
  unitPrice: string | number;
  autoDiscountAmount: string | null;
  autoCombinable: boolean | null;
  taxClassId: number | null;
  taxRate: number;
  note: string | null;
  // Chosen with another line of the bill.
  parentId?: number | null;
  // The normal price, when a price list makes it cheaper.
  listFrom?: string | null;
}

// A special price list, such as VIP.
export interface PriceList {
  id: number;
  name: string;
  percentOff: number;
  prices: { productId: number; variantId: number | null; price: number }[];
}

export interface TaxSettings {
  currency: string;
  taxInclusive: boolean;
}

export interface BillDiscount {
  kind: 'percent' | 'fixed' | 'code';
  // What it takes off these lines.
  amount: string;
  value: string | null;
  code: string | null;
  discountId: number | null;
  reason: string | null;
  // Why a code gives nothing right now.
  problem: string | null;
}

export interface FrozenLine extends BillLineInput {
  unitPrice: string;
  lineTotal: string;
}

export interface Bill {
  currency: string;
  taxInclusive: boolean;
  lines: FrozenLine[];
  // The goods; the service charge is a line of its own and not in here.
  subtotal: string;
  // The list these prices come from, and what it saved.
  priceList?: { id: number; name: string; saved: string } | null;
  service: { percent: number; amount: string } | null;
  discount: BillDiscount | null;
  tax: string;
  taxes: { rate: number; taxable: string; tax: string }[];
  total: string;
}

// A percentage of an amount, counted in the smallest coin: 10 percent of 10.05 is 1.01.
// With decimals it would be 1.00, because 1.005 is a little less inside a computer.
// Mirrored by hand in admin/lib/till.ts.
export function percentOf(
  amount: number,
  percent: number,
  currency: string,
): number {
  const share =
    (toMinorUnits(amount, currency) * Math.round(percent * 100)) / 10_000;
  return roundMoney(Math.round(share) / minorUnitFactor(currency), currency);
}

// A staff discount as money on these lines, never more than they cost.
export function staffDiscount(
  kind: 'percent' | 'fixed',
  value: number,
  subtotal: number,
  currency: string,
): number {
  const raw =
    kind === 'percent'
      ? percentOf(subtotal, Math.min(value, 100), currency)
      : value;
  return roundMoney(Math.max(0, Math.min(raw, subtotal)), currency);
}

// What share of the goods a discount takes, in percent. The cashier limit is judged on
// this, so a fixed amount cannot be used to go around it.
export function discountShare(amount: number, subtotal: number): number {
  return subtotal > 0 ? (amount / subtotal) * 100 : 0;
}

export function goodsTotal(
  lines: { unitPrice: string | number; quantity: number }[],
): number {
  return lines.reduce((sum, l) => sum + Number(l.unitPrice) * l.quantity, 0);
}

// What a list asks for one product. Never more than the shop asks everybody today, and
// never on top of a running sale: the lower of the two counts.
// Mirrored by hand in admin/lib/till.ts (listPrice).
export function listPrice(
  list: Pick<PriceList, 'percentOff' | 'prices'>,
  item: { productId: number; variantId: number | null },
  // What it costs without a sale, and today.
  full: number,
  today: number,
  currency: string,
): number {
  const own = list.prices.filter((p) => p.productId === item.productId);
  const fixed =
    own.find((p) => p.variantId === item.variantId) ??
    own.find((p) => p.variantId === null);
  const wanted = fixed
    ? fixed.price
    : percentOf(full, 100 - list.percentOff, currency);
  return Math.min(wanted, today);
}

// The lines of a bill at the prices of a list. Typed-in items, and what was chosen with
// something else, keep the price they have.
export function withPriceList(
  lines: BillLineInput[],
  list: PriceList,
  currency: string,
): BillLineInput[] {
  return lines.map((l) => {
    if (l.customName !== null || l.parentId) return l;
    const today = Number(l.unitPrice);
    const full = roundMoney(
      today + Number(l.autoDiscountAmount ?? 0),
      currency,
    );
    const price = listPrice(list, l, full, today, currency);
    return price < today
      ? {
          ...l,
          unitPrice: String(price),
          listFrom: String(full),
          // The sale it replaces is not on this line any more.
          autoDiscountAmount: null,
          autoCombinable: null,
        }
      : l;
  });
}

// What the list took off, compared with what everybody pays today.
export const listSaved = (
  before: { unitPrice: string | number; quantity: number }[],
  after: { unitPrice: string | number; quantity: number }[],
  currency: string,
): number => roundMoney(goodsTotal(before) - goodsTotal(after), currency);

// The one place a till bill is added up, with the same totals function as every order.
export function makeBill(
  lines: BillLineInput[],
  settings: TaxSettings,
  discount: BillDiscount | null,
  service: { percent: number; line: BillLineInput } | null = null,
): Bill {
  const { currency, taxInclusive } = settings;
  const money = (n: number) => String(roundMoney(n, currency));
  const all = service ? [...lines, service.line] : lines;
  const totals = computeOrderTotals({
    lines: all.map((l) => ({
      amount: Number(l.unitPrice) * l.quantity,
      taxRate: l.taxRate,
      taxClassId: l.taxClassId,
    })),
    deliveryFee: 0,
    discountAmount: Number(discount?.amount ?? 0),
    taxInclusive,
  });
  return {
    currency,
    taxInclusive,
    lines: all.map((l) => ({
      ...l,
      unitPrice: String(l.unitPrice),
      lineTotal: money(Number(l.unitPrice) * l.quantity),
    })),
    subtotal: money(goodsTotal(lines)),
    service: service
      ? { percent: service.percent, amount: String(service.line.unitPrice) }
      : null,
    discount,
    tax: money(totals.taxAmount),
    taxes: totals.breakdown
      .filter((b) => b.taxRate > 0)
      .map((b) => ({
        rate: b.taxRate,
        taxable: money(b.taxableAmount),
        tax: money(b.taxAmount),
      })),
    total: money(Math.max(0, totals.total)),
  };
}

export const sumMinor = (
  amounts: (string | number | null)[],
  currency: string,
): number =>
  amounts.reduce<number>(
    (sum, a) => sum + toMinorUnits(Number(a ?? 0), currency),
    0,
  );

// A share of what the goods cost after the discount.
export const serviceAmount = (
  percent: number,
  goods: number,
  discount: number,
  currency: string,
): number => percentOf(Math.max(0, goods - discount), percent, currency);
