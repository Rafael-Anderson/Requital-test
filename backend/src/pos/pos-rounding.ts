import { toMinorUnits } from '../common/currency-minor-units';

// Coins a shop may round its cash to. Mirrored by hand in admin/lib/cash-count.ts.
const COINS: Record<string, number[]> = {
  AED: [0.25, 0.5, 1],
  SAR: [0.25, 0.5, 1],
  QAR: [0.25, 0.5, 1],
  KWD: [0.005, 0.01, 0.05, 0.1],
  BHD: [0.005, 0.01, 0.025, 0.05, 0.1],
  OMR: [0.005, 0.01, 0.025, 0.05, 0.1],
};
export const roundingCoins = (currency: string) => COINS[currency] ?? [];

// What rounding adds to a cash amount, both in the currency's smallest unit. Half a coin
// goes up. A coin the currency does not have (the shop changed its currency) rounds
// nothing.
export function cashRounding(
  amount: number,
  coin: number | null,
  currency: string,
): number {
  if (coin === null || !roundingCoins(currency).includes(coin)) return 0;
  const step = toMinorUnits(coin, currency);
  return Math.floor((2 * amount + step) / (2 * step)) * step - amount;
}
