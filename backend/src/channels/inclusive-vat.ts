import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
import { computeOrderTotals } from '../public/order-pricing';

export interface VatLine {
  // The whole line in minor units: price x quantity.
  amountMinor: number;
  // The rate captured on the line; null = unknown.
  taxRate: number | null;
}

// The VAT contained in the prices of a marketplace order whose prices include it
// (a provider with sendsTaxInclusivePrices: Requital sends price + VAT, so this
// is the exact reverse). The marketplace itself sends no VAT figure.
// The order's discount lowers the base pro rata, as on every other order.
// One line with an unknown rate makes the whole answer unknown (null, never 0).
export function inclusiveVat(
  lines: VatLine[],
  discountMinor: number | null,
  currency: string,
): { taxAmount: number; lines: number[] } | null {
  if (lines.some((l) => l.taxRate === null)) return null;
  const factor = toMinorUnits(1, currency);
  const t = computeOrderTotals({
    lines: lines.map((l) => ({
      amount: l.amountMinor / factor,
      taxRate: l.taxRate as number,
      taxClassId: null,
    })),
    deliveryFee: 0,
    discountAmount: (discountMinor ?? 0) / factor,
    taxInclusive: true,
  });
  return {
    taxAmount: roundMoney(t.taxAmount, currency),
    lines: t.lines.map((l) => roundMoney(l.taxAmount, currency)),
  };
}
