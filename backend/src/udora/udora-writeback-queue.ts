import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import type { UdoraWritebackKind } from './udora-writeback-gate';

export type { UdoraWritebackKind } from './udora-writeback-gate';

// Queues a Udora write-back on the CALLER's transaction, so it commits with the
// Requital change that caused it or not at all. A plain function, not a service
// (OrdersService calls it and UdoraModule imports OrdersModule: a service would
// be a dependency cycle, the same reason as queueShopifyWriteback).
//
// READ-ONLY MODE IS STRUCTURAL: the INSERT ... SELECT joins the order's own
// linked Udora shop (udoraorderinfo.udoraShopId -> udorashoplink) on
// writeBackEnabled = 1 and an active connection, so while that shop's switch is
// off (the default) nothing is ever queued and the worker never calls accept /
// refuse / courierLeft / pack / finish / uploadPhoto. Turning the switch on
// later does not replay earlier transitions.
//
// Idempotent: UNIQUE (orderId, kind); a second accept for the same order is a
// no-op. A photo may be replaced (`replace`), which re-arms the row.
export const UDORA_WRITEBACK_KINDS: readonly UdoraWritebackKind[] = [
  'accept',
  'refuse',
  'courier_left',
  'pack',
  'finish',
  'photo_before',
  'photo_after',
];

export async function queueUdoraWriteback(
  conn: PoolConnection,
  shopId: number,
  orderId: number,
  kind: UdoraWritebackKind,
  options: Record<string, unknown> | null = null,
  opts: { replace?: boolean } = {},
): Promise<boolean> {
  const onDup = opts.replace
    ? `status = 'pending', options = VALUES(options), attempts = 0, nextAttemptAt = VALUES(nextAttemptAt),
       lockedAt = NULL, lastError = NULL, syncedAt = NULL, updatedAt = VALUES(updatedAt)`
    : 'udorawriteback.id = udorawriteback.id';
  const [res] = await conn.query(
    `INSERT INTO udorawriteback (shopId, orderId, kind, status, options, nextAttemptAt, updatedAt)
     SELECT ?, o.id, ?, 'pending', ?, ?, ?
       FROM \`order\` o
       JOIN channelorder co ON co.orderId = o.id AND co.shopId = o.shopId AND co.provider = 'udora'
       JOIN udoraorderinfo ui ON ui.orderId = o.id AND ui.shopId = o.shopId
       JOIN udorashoplink l ON l.shopId = ui.shopId AND l.udoraShopId = ui.udoraShopId
                           AND l.status = 'linked' AND l.writeBackEnabled = 1
       JOIN udoraconnection uc ON uc.id = l.udoraConnectionId AND uc.status = 'active'
      WHERE o.id = ? AND o.shopId = ?
      LIMIT 1
     ON DUPLICATE KEY UPDATE ${onDup}`,
    [
      shopId,
      kind,
      options ? JSON.stringify(options) : null,
      new Date(),
      new Date(),
      orderId,
      shopId,
    ],
  );
  return (res as { affectedRows: number }).affectedRows >= 1;
}

// The channel link follows the Requital order: confirmed -> 'accepted' (the
// sweep's "still waiting" alert stops), a staff cancel -> 'rejected'. Runs in
// read-only mode too (it is Requital bookkeeping, not a Udora call).
export async function markUdoraLinkState(
  conn: PoolConnection,
  shopId: number,
  orderId: number,
  state: 'accepted' | 'rejected',
): Promise<void> {
  await conn.query(
    `UPDATE channelorder SET state = ?, updatedAt = ?
      WHERE orderId = ? AND shopId = ? AND provider = 'udora'
        AND state IN (${state === 'accepted' ? "'pending_acceptance', 'imported'" : "'pending_acceptance', 'accepted', 'imported'"})`,
    [state, new Date(), orderId, shopId],
  );
}

// Is write-back ON for the linked Udora shop this order came from? Read with
// the pool BEFORE a transaction (the cancel needs a refuse reason only when Udora
// will be told; a read-only order cannot be accepted in Requital).
export async function udoraWriteBackOnForOrder(
  db: DatabaseService,
  shopId: number,
  orderId: number,
): Promise<boolean> {
  const rows = await db.query<RowDataPacket[]>(
    `SELECT 1 FROM udoraorderinfo ui
       JOIN udorashoplink l ON l.shopId = ui.shopId AND l.udoraShopId = ui.udoraShopId
                           AND l.status = 'linked' AND l.writeBackEnabled = 1
       JOIN udoraconnection uc ON uc.id = l.udoraConnectionId AND uc.status = 'active'
      WHERE ui.orderId = ? AND ui.shopId = ? LIMIT 1`,
    [orderId, shopId],
  );
  return rows.length > 0;
}
