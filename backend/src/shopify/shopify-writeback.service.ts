import { Injectable, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { storefrontUrl } from '../common/storefront-url';
import { FeaturesService } from '../features/features.service';
import type { ShopifywritebackRow } from '../db/types';
import { ShopifyThrottledError } from './shopify-api.client';
import { SHOPIFY_FLAG } from './shopify-oauth.service';
import { ShopifyStoreService } from './shopify-store.service';

const logger = createLogger('ShopifyWriteback');

export const WRITEBACK_MAX_ATTEMPTS = 6;
const BACKOFF_S = [10, 30, 120, 600, 1800];
const LOCK_STALE_MS = 5 * 60_000;

class PermanentWritebackError extends Error {}

export const FULFILLMENT_ORDERS_QUERY = `
  query($id: ID!) {
    order(id: $id) {
      id
      fulfillmentOrders(first: 20) { nodes { id status supportedActions { action } } }
    }
  }
`;

export const FULFILLMENT_CREATE = `
  mutation($fulfillment: FulfillmentInput!) {
    fulfillmentCreate(fulfillment: $fulfillment) {
      fulfillment { id status }
      userErrors { field message }
    }
  }
`;

export const ORDER_CANCEL = `
  mutation($orderId: ID!, $notifyCustomer: Boolean, $restock: Boolean!, $reason: OrderCancelReason!, $staffNote: String) {
    orderCancel(orderId: $orderId, notifyCustomer: $notifyCustomer, restock: $restock, reason: $reason, staffNote: $staffNote) {
      job { id done }
      orderCancelUserErrors { field message code }
    }
  }
`;

// Runs the write-backs queued by OrdersService (queueShopifyWriteback), after
// the Requital change committed. Retries with backoff; after the last attempt
// the row is `failed` and the order shows "Not synced to Shopify" with a Retry.
// Nothing here ever changes the Requital order.
@Injectable()
export class ShopifyWritebackService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly stores: ShopifyStoreService,
  ) {}

  @Interval(10_000)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.runDue();
  }

  async runDue(): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM shopifywriteback
        WHERE (status = 'pending' AND nextAttemptAt <= ? AND lockedAt IS NULL)
           OR (status = 'pending' AND lockedAt < ?)
        ORDER BY nextAttemptAt ASC LIMIT 20`,
      [new Date(), new Date(Date.now() - LOCK_STALE_MS)],
    );
    let n = 0;
    for (const r of rows) {
      if ((await this.process(r.id as number)) !== 'skipped') n += 1;
    }
    return n;
  }

  async process(id: number): Promise<'synced' | 'retry' | 'failed' | 'skipped'> {
    const now = new Date();
    const claim = await this.db.execute(
      `UPDATE shopifywriteback SET lockedAt = ?, attempts = attempts + 1, updatedAt = ?
        WHERE id = ? AND status = 'pending' AND (lockedAt IS NULL OR lockedAt < ?)`,
      [now, now, id, new Date(now.getTime() - LOCK_STALE_MS)],
    );
    if (claim.affectedRows === 0) return 'skipped';
    const rows = await this.db.query<(ShopifywritebackRow & RowDataPacket)[]>(`SELECT * FROM shopifywriteback WHERE id = ?`, [id]);
    const wb = rows[0];
    try {
      if (!(await this.features.isEnabled(wb.shopId, SHOPIFY_FLAG))) {
        throw new PermanentWritebackError('Shopify is not enabled for this shop');
      }
      if (wb.kind === 'fulfill') await this.fulfill(wb);
      else if (wb.kind === 'cancel') await this.cancel(wb);
      else throw new PermanentWritebackError('unknown write-back');
      await this.db.execute(
        `UPDATE shopifywriteback SET status = 'synced', syncedAt = ?, lastError = NULL, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
        [new Date(), new Date(), id],
      );
      return 'synced';
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      const permanent = e instanceof PermanentWritebackError || wb.attempts >= WRITEBACK_MAX_ATTEMPTS;
      const wait = e instanceof ShopifyThrottledError ? e.retryAfterMs : (BACKOFF_S[Math.min(wb.attempts - 1, BACKOFF_S.length - 1)] ?? 1800) * 1000;
      await this.db.execute(
        `UPDATE shopifywriteback SET status = ?, lastError = ?, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
        [permanent ? 'failed' : 'pending', message, new Date(Date.now() + wait), new Date(), id],
      );
      if (permanent) logger.warn('shopify write-back failed', { shopId: wb.shopId, orderId: wb.orderId, kind: wb.kind });
      return permanent ? 'failed' : 'retry';
    }
  }

  private async orderContext(wb: ShopifywritebackRow) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT si.shopifyOrderGid, o.trackingToken, s.subdomain, s.customDomain, s.customDomainStatus, s.domainType
         FROM \`order\` o
         JOIN channelorder co ON co.orderId = o.id AND co.shopId = o.shopId AND co.provider = 'shopify'
         JOIN shopifyorderinfo si ON si.channelOrderId = co.id
         JOIN shop s ON s.id = o.shopId
        WHERE o.id = ? AND o.shopId = ?`,
      [wb.orderId, wb.shopId],
    );
    if (!rows[0]) throw new PermanentWritebackError('order is not linked to Shopify');
    return rows[0];
  }

  // Creates ONE fulfilment covering every open fulfilment order. Nothing open
  // means Shopify already has it fulfilled (by staff in Shopify, or an earlier
  // attempt that succeeded): that is the answer we wanted.
  private async fulfill(wb: ShopifywritebackRow): Promise<void> {
    const ctx = await this.orderContext(wb);
    const store = await this.stores.findByShop(wb.shopId);
    type FO = { order: { fulfillmentOrders: { nodes: { id: string; status: string; supportedActions: { action: string }[] }[] } } | null };
    const fo = await this.stores.graphql<FO>(wb.shopId, FULFILLMENT_ORDERS_QUERY, { id: ctx.shopifyOrderGid });
    if (!fo.data.order) throw new PermanentWritebackError('order no longer exists in Shopify');
    const open = fo.data.order.fulfillmentOrders.nodes.filter((n) =>
      n.supportedActions.some((a) => a.action === 'CREATE_FULFILLMENT'),
    );
    if (open.length === 0) return;
    const tracking = ctx.trackingToken
      ? storefrontUrl(
          {
            subdomain: ctx.subdomain as string,
            customDomain: ctx.customDomain as string | null,
            customDomainStatus: ctx.customDomainStatus as string | null,
            domainType: ctx.domainType as string | null,
          },
          `/orders/${ctx.trackingToken as string}`,
        )
      : null;
    type FC = { fulfillmentCreate: { userErrors: { message: string }[] } | null };
    const r = await this.stores.graphql<FC>(wb.shopId, FULFILLMENT_CREATE, {
      fulfillment: {
        lineItemsByFulfillmentOrder: open.map((n) => ({ fulfillmentOrderId: n.id })),
        notifyCustomer: !!store?.notifyCustomerOnFulfil,
        ...(tracking && /^https:\/\//.test(tracking) ? { trackingInfo: { url: tracking } } : {}),
      },
    });
    const errs = r.data.fulfillmentCreate?.userErrors ?? [];
    if (errs.length > 0) throw new Error(`Shopify: ${errs[0].message.slice(0, 200)}`);
  }

  // No refund is ever requested (refundMethod omitted); Shopify restocks its own
  // inventory (restock: true, its default in the admin); the customer is not
  // emailed by Shopify.
  private async cancel(wb: ShopifywritebackRow): Promise<void> {
    const ctx = await this.orderContext(wb);
    const opts = (wb.options ?? {}) as { restock?: boolean };
    type OC = { orderCancel: { orderCancelUserErrors: { message: string; code?: string }[] } | null };
    const r = await this.stores.graphql<OC>(wb.shopId, ORDER_CANCEL, {
      orderId: ctx.shopifyOrderGid,
      notifyCustomer: false,
      restock: opts.restock !== false,
      reason: 'OTHER',
      staffNote: 'Cancelled in Requital',
    });
    const errs = r.data.orderCancel?.orderCancelUserErrors ?? [];
    // Already cancelled in Shopify is success.
    if (errs.length > 0 && !errs.every((x) => /already.*cancel/i.test(x.message))) {
      throw new Error(`Shopify: ${errs[0].message.slice(0, 200)}`);
    }
  }

  // Staff "Retry" on a failed (or stuck) write-back.
  async retry(shopId: number, orderId: number, kind: string): Promise<{ status: string }> {
    const res = await this.db.execute(
      `UPDATE shopifywriteback SET status = 'pending', attempts = 0, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ?
        WHERE shopId = ? AND orderId = ? AND kind = ? AND status = 'failed'`,
      [new Date(), new Date(), shopId, orderId, kind],
    );
    if (res.affectedRows === 0) throw new NotFoundException('Nothing to retry');
    const row = await this.db.query<RowDataPacket[]>(`SELECT id FROM shopifywriteback WHERE shopId = ? AND orderId = ? AND kind = ?`, [shopId, orderId, kind]);
    const outcome = await this.process(row[0].id as number);
    return { status: outcome === 'synced' ? 'synced' : outcome === 'failed' ? 'failed' : 'pending' };
  }
}
