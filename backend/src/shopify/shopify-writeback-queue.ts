import type { PoolConnection } from 'mysql2/promise';

// Queues a Shopify write-back on the CALLER's transaction, so it commits with the
// Requital change that caused it (delivered, cancelled) or not at all. A plain
// function, not a service: OrdersService calls it and ShopifyModule imports
// OrdersModule, so an injected service would be a dependency cycle (the same
// reason markInvoicesSuperseded is a function).
//
// Idempotent: UNIQUE (orderId, kind), so a second delivered/cancel for the same
// order is a no-op. The worker (ShopifyWritebackService) picks the row up after
// commit, retries with backoff and finally marks it `failed` ("Not synced to
// Shopify", with a Retry button). A failure there never touches the Requital
// order: the staff action already happened.
export type ShopifyWritebackKind = 'fulfill' | 'cancel';

export async function queueShopifyWriteback(
  conn: PoolConnection,
  shopId: number,
  orderId: number,
  kind: ShopifyWritebackKind,
  options: Record<string, unknown> | null = null,
): Promise<boolean> {
  const [res] = await conn.query(
    `INSERT INTO shopifywriteback (shopId, orderId, kind, status, options, nextAttemptAt, updatedAt)
     SELECT ?, o.id, ?, 'pending', ?, ?, ?
       FROM \`order\` o
       JOIN channelorder co ON co.orderId = o.id AND co.shopId = o.shopId AND co.provider = 'shopify'
      WHERE o.id = ? AND o.shopId = ?
     ON DUPLICATE KEY UPDATE shopifywriteback.id = shopifywriteback.id`,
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
  return (res as { affectedRows: number }).affectedRows === 1;
}
