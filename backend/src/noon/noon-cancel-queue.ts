import type { PoolConnection } from 'mysql2/promise';

// A staff cancel of a noon order: recorded on the CALLER's transaction so it
// commits or rolls back with the cancel. The noon sweep then tells noon (the
// open items are marked out of stock, which cancels them on noon). A plain
// function, not a service, so OrdersService needs no noon import (no cycle).
export async function requestNoonCancel(
  conn: PoolConnection,
  shopId: number,
  orderId: number,
): Promise<void> {
  await conn.query(
    `UPDATE noonorder SET cancelRequestedAt = COALESCE(cancelRequestedAt, ?), updatedAt = ?
      WHERE shopId = ? AND orderId = ? AND cancelSentAt IS NULL`,
    [new Date(), new Date(), shopId, orderId],
  );
}
