import { ConflictException } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

// What the rest of the app has to know about an order of a company: its papers and its
// money are kept under Company sales. No services here, so every module can ask.

type Read = (sql: string, params: number[]) => Promise<RowDataPacket[]>;

export async function isCompanyOrder(
  read: Read,
  shopId: number,
  orderId: number,
): Promise<boolean> {
  const rows = await read(
    `SELECT 1 FROM companyorder WHERE orderId = ? AND shopId = ?`,
    [orderId, shopId],
  );
  return rows.length > 0;
}

// Call it after the order's row is locked: an invoice locks the same row before it is made.
// What was invoiced can only change after a credit note.
export async function assertNotInvoiced(
  conn: PoolConnection,
  shopId: number,
  orderId: number,
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT l.id
       FROM companyinvoiceline l
       JOIN companyinvoice i ON i.id = l.invoiceId AND i.kind = 'invoice'
       LEFT JOIN companyinvoiceline c ON c.creditOfLineId = l.id AND c.kind = l.kind
      WHERE l.orderId = ? AND l.shopId = ? AND l.kind IN ('item', 'delivery')
      GROUP BY l.id, l.total
     HAVING l.total - COALESCE(SUM(c.total), 0) > 0
      LIMIT 1`,
    [orderId, shopId],
  );
  if (rows.length)
    throw new ConflictException({
      statusCode: 409,
      code: 'order_invoiced',
      message:
        'This order is on an invoice. Make a credit note for it first, under Company sales.',
    });
}
