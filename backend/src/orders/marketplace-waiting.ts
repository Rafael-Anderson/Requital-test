import type { RowDataPacket } from 'mysql2/promise';
import { OWN_SCREEN_PROVIDERS_SQL } from '../channels/marketplace-channels';
import type { DatabaseService } from '../database/database.service';

// A marketplace order nobody accepted or rejected yet. `id` is the channelorder id:
// POST /channels/orders/:id/accept|reject is the only way, so the marketplace is told.
export interface MarketplaceWaiting {
  id: number;
  // NULL = the marketplace gave no deadline.
  acceptBy: Date | null;
}

export async function loadMarketplaceWaiting(
  db: DatabaseService,
  orderIds: number[],
): Promise<Map<number, MarketplaceWaiting>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db.query<RowDataPacket[]>(
    `SELECT id, orderId, acceptBy FROM channelorder
      WHERE orderId IN (${orderIds.map(() => '?').join(', ')})
        AND state = 'pending_acceptance' AND provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}`,
    orderIds,
  );
  return new Map(
    rows.map((r) => [
      r.orderId as number,
      { id: r.id as number, acceptBy: r.acceptBy as Date | null },
    ]),
  );
}

// True for an order whose time to accept has passed. Takes one parameter: now.
export const pastAcceptBySql = (order: string) =>
  `EXISTS (SELECT 1 FROM channelorder late
            WHERE late.orderId = ${order}.id AND late.shopId = ${order}.shopId
              AND late.state = 'pending_acceptance' AND late.acceptBy <= ?
              AND late.provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL})`;
