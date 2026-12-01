import type { PoolConnection } from 'mysql2/promise';

// Queues a Udora write-back on the CALLER's transaction, so it commits with the
// Requital change that caused it or not at all. A plain function, not a service
// (OrdersService calls it and UdoraModule imports OrdersModule: a service would
// be a dependency cycle, the same reason as queueShopifyWriteback).
//
// READ-ONLY MODE IS STRUCTURAL: the INSERT ... SELECT joins udorastore on
// writeBackEnabled = 1, so while the merchant's switch is off (the default)
// nothing is ever queued and the worker never calls accept / refuse /
// courierLeft / finish / uploadPhoto. Turning the switch on later does not
// replay earlier transitions.
//
// Idempotent: UNIQUE (orderId, kind); a second accept for the same order is a
// no-op. A photo may be replaced (`replace`), which re-arms the row.
export type UdoraWritebackKind =
  | 'accept'
  | 'refuse'
  | 'courier_left'
  | 'finish'
  | 'photo_before'
  | 'photo_after';

export const UDORA_WRITEBACK_KINDS: readonly UdoraWritebackKind[] = [
  'accept',
  'refuse',
  'courier_left',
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
       JOIN udorastore us ON us.shopId = o.shopId AND us.status = 'connected' AND us.writeBackEnabled = 1
      WHERE o.id = ? AND o.shopId = ?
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
        AND state IN (${state === 'accepted' ? "'pending_acceptance'" : "'pending_acceptance', 'accepted'"})`,
    [state, new Date(), orderId, shopId],
  );
}
