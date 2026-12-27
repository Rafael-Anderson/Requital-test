import { amountDueMinor, type AmountDueOrder } from './amount-due';
import { decimalToMinor } from '../drivers/cash';

// `order.paidAmount` is the money really received for an order: card or cash, never the
// gift card or store credit part (those are given back on their own). NULL = not recorded.
//
// This assignment freezes it for an order that was paid before the column existed, or paid
// in cash. It goes FIRST in the SET of any UPDATE that is about to change what the order
// costs (an edit, a cancel), while `total` still says what was paid. MySQL reads a SET from
// left to right, so columns assigned after it do not disturb it.
export const FREEZE_PAID_AMOUNT_SQL = `paidAmount = IF(paidAmount IS NULL AND (paymentStatus = 'paid' OR cashCollectedAt IS NOT NULL),
    GREATEST(total - COALESCE(giftCardAmount, 0) - COALESCE(storeCreditAmount, 0), 0), paidAmount)`;

const minorOf = (v: unknown, currency: string) =>
  typeof v === 'string' || typeof v === 'number'
    ? (decimalToMinor(String(v), currency) ?? 0)
    : 0;

// What the shop still owes the customer, in minor units: received, less what the order
// costs now (nothing once cancelled), less what was already given back. Never negative.
// An order with no recorded payment owes nothing that we can know of.
export function owedBackMinor(
  order: AmountDueOrder,
  givenBackMinor: number,
): number {
  if (order.paidAmount == null) return 0;
  const costs = order.status === 'cancelled' ? 0 : amountDueMinor(order);
  return Math.max(
    minorOf(order.paidAmount, order.currency as string) -
      costs -
      givenBackMinor,
    0,
  );
}
