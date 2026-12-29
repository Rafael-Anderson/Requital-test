import { ConflictException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';

// Paid on a payment page, never at the door or the counter.
export const PAID_ONLINE_METHODS = ['card_online', 'paypal', 'tabby', 'tamara'];
const METHODS = PAID_ONLINE_METHODS.map((m) => `'${m}'`).join(', ');

// Steps that cost the shop something.
export const NEEDS_PAYMENT = ['preparing', 'out_for_delivery', 'delivered'];

export const ORDER_UNPAID = 'order_unpaid';

// Meant to be paid online (chosen at checkout, a custom order's pay link, or a pay link
// made for an order staff entered), with something still to pay. Only paymentStatus
// proves a payment. Always true or false, never NULL: it is also used behind NOT.
export const unpaidOnlineSql = (o: string) =>
  `(${o}.paymentStatus = 'unpaid'
    AND (COALESCE(${o}.paymentMethod, '') IN (${METHODS}) OR (${o}.paymentMethod IS NULL AND ${o}.paymentLinkToken IS NOT NULL))
    AND ${o}.total - COALESCE(${o}.giftCardAmount, 0) - COALESCE(${o}.storeCreditAmount, 0) > 0)`;

// The same, and nobody chose to go on without the money.
export const waitsForMoneySql = (o: string) =>
  `(${unpaidOnlineSql(o)} AND NOT EXISTS (SELECT 1 FROM orderunpaidok k WHERE k.orderId = ${o}.id))`;

type Query = (
  sql: string,
  params: (string | number)[],
) => Promise<RowDataPacket[]>;

// Refuses to prepare or hand over orders that wait for an online payment. Staff can go
// on after giving a reason (OrdersService.allowUnpaid).
export async function assertPaidOnline(
  query: Query,
  shopId: number,
  orderIds: number[],
): Promise<void> {
  if (!orderIds.length) return;
  const rows = await query(
    `SELECT o.id, o.shopOrderNumber FROM \`order\` o
      WHERE o.awaitingPayment = 0 AND o.shopId = ? AND o.id IN (${orderIds.map(() => '?').join(', ')}) AND ${waitsForMoneySql('o')}
      ORDER BY o.id`,
    [shopId, ...orderIds],
  );
  if (!rows.length) return;
  const numbers = rows.map((r) => `#${r.shopOrderNumber as number}`);
  throw new ConflictException({
    statusCode: 409,
    code: ORDER_UNPAID,
    message:
      numbers.length === 1
        ? `Order ${numbers[0]} should be paid online and is not paid yet`
        : `Orders ${numbers.join(', ')} should be paid online and are not paid yet`,
    details: rows.map((r) => ({
      orderId: r.id as number,
      orderNumber: r.shopOrderNumber as number,
    })),
  });
}
