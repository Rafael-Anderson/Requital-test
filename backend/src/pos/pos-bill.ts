import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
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
  service: { percent: number; amount: string } | null;
  discount: BillDiscount | null;
  tax: string;
  taxes: { rate: number; taxable: string; tax: string }[];
  total: string;
}

// A staff discount as money on these lines, never more than they cost.
export function staffDiscount(
  kind: 'percent' | 'fixed',
  value: number,
  subtotal: number,
  currency: string,
): number {
  const raw =
    kind === 'percent' ? (subtotal * Math.min(value, 100)) / 100 : value;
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
): number =>
  roundMoney((Math.max(0, goods - discount) * percent) / 100, currency);
