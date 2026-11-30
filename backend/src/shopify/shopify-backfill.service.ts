import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { FeaturesService } from '../features/features.service';
import type { ShopifystoreRow } from '../db/types';
import {
  ShopifyAccessDeniedError,
  ShopifyThrottledError,
  ShopifyUnauthorizedError,
  type GraphqlResult,
} from './shopify-api.client';
import { ORDER_NODE_FIELDS, fromGraphqlOrder } from './shopify-order-mapper';
import { ShopifyImportService } from './shopify-import.service';
import { SHOPIFY_FLAG } from './shopify-oauth.service';
import { ShopifyStoreService, type LoadedStore } from './shopify-store.service';

const logger = createLogger('ShopifyBackfill');

export const BACKFILL_DAYS = 60;
export const BACKFILL_PAGE_SIZE = 25;
// Keep this many cost points in reserve so webhooks-driven calls (write-back)
// never starve.
const COST_RESERVE = 200;

export const BACKFILL_QUERY = `
  query Backfill($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes { ${ORDER_NODE_FIELDS} }
    }
  }
`;

// The last 60 days of orders, one page at a time. The cursor is stored after
// EVERY page, so a crash, a deploy or a throttle resumes where it stopped;
// orders already imported are skipped (the import is idempotent anyway).
// Throttling follows Shopify's cost-based limit: when the bucket would run low
// the next page waits for it to refill (restoreRate), and a THROTTLED answer
// waits as long as Shopify says.
@Injectable()
export class ShopifyBackfillService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly stores: ShopifyStoreService,
    private readonly importer: ShopifyImportService,
  ) {}

  async start(shopId: number): Promise<void> {
    await this.db.execute(
      `UPDATE shopifystore SET backfillStatus = 'running', backfillCursor = NULL, backfillSince = ?, backfillImported = 0,
              backfillSkipped = 0, backfillFailed = 0, backfillStartedAt = ?, backfillFinishedAt = NULL, backfillNextAt = ?, backfillError = NULL
        WHERE shopId = ? AND status = 'connected'`,
      [new Date(Date.now() - BACKFILL_DAYS * 86_400_000), new Date(), new Date(), shopId],
    );
  }

  @Interval(15_000)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.runDue();
  }

  async runDue(maxPages = 4): Promise<number> {
    const due = await this.db.query<(ShopifystoreRow & RowDataPacket)[]>(
      `SELECT * FROM shopifystore WHERE backfillStatus = 'running' AND status = 'connected'
         AND (backfillNextAt IS NULL OR backfillNextAt <= ?) ORDER BY backfillNextAt ASC LIMIT 10`,
      [new Date()],
    );
    let pages = 0;
    for (const s of due) {
      for (let i = 0; i < maxPages; i++) {
        const more = await this.runPage(s.shopId);
        pages += 1;
        if (!more) break;
      }
    }
    return pages;
  }

  // One page. Returns true when another page can run right away.
  async runPage(shopId: number): Promise<boolean> {
    const store = await this.stores.findByShop(shopId);
    if (!store || store.backfillStatus !== 'running' || store.status !== 'connected') return false;
    if (!(await this.features.isEnabled(shopId, SHOPIFY_FLAG))) {
      await this.finish(store.id, 'failed', 'Shopify is not enabled for this shop');
      return false;
    }
    const since = (store.backfillSince ?? new Date(Date.now() - BACKFILL_DAYS * 86_400_000)).toISOString();
    type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: unknown[] } };
    let res: GraphqlResult<Page> & { loaded: LoadedStore };
    try {
      res = await this.stores.graphql<Page>(shopId, BACKFILL_QUERY, {
        first: BACKFILL_PAGE_SIZE,
        after: store.backfillCursor,
        query: `created_at:>='${since}'`,
      });
    } catch (e) {
      if (e instanceof ShopifyThrottledError) {
        await this.db.execute(`UPDATE shopifystore SET backfillNextAt = ? WHERE id = ?`, [new Date(Date.now() + e.retryAfterMs), store.id]);
        return false;
      }
      if (e instanceof ShopifyUnauthorizedError) {
        // needs_reauth already recorded; the backfill resumes from its cursor
        // after Reconnect (status running is kept, the cursor too).
        return false;
      }
      if (e instanceof ShopifyAccessDeniedError) {
        // A scope or protected-data refusal, not a token problem: say so and try
        // again in an hour instead of every minute.
        await this.db.execute(
          `UPDATE shopifystore SET backfillNextAt = ?, backfillError = ? WHERE id = ?`,
          [new Date(Date.now() + 3_600_000), e.message.slice(0, 500), store.id],
        );
        return false;
      }
      await this.db.execute(
        `UPDATE shopifystore SET backfillNextAt = ?, backfillError = ? WHERE id = ?`,
        [new Date(Date.now() + 60_000), (e instanceof Error ? e.message : 'error').slice(0, 500), store.id],
      );
      return false;
    }
    if (res.denied?.length) {
      // Protected customer data not approved yet: Shopify still answers, with
      // the customer fields null (exactly what its webhooks deliver too).
      logger.warn('shopify backfill: fields withheld by Shopify', { shopId, fields: res.denied.slice(0, 10).join(',') });
    }
    const conn = res.loaded.conn;
    let imported = 0;
    let skipped = 0;
    let failed = 0;
    for (const node of res.data.orders?.nodes ?? []) {
      try {
        const d = fromGraphqlOrder(node);
        if (await this.importer.findLink(conn.id, d.legacyId)) {
          skipped += 1;
          continue;
        }
        const hash = createHash('sha256').update(JSON.stringify(node)).digest('hex');
        const out = await this.importer.upsert(conn, d, hash);
        if (out === 'duplicate') skipped += 1;
        else imported += 1;
      } catch (e) {
        failed += 1;
        logger.warn('shopify backfill order failed', { shopId, error: e instanceof Error ? e.message.slice(0, 160) : 'error' });
      }
    }
    const info = res.data.orders?.pageInfo;
    const more = !!info?.hasNextPage && !!info.endCursor;
    // Wait for the bucket to refill when the next page would dip into the reserve.
    let wait = 0;
    const { available, restoreRate, requested } = res.cost;
    if (available !== null && restoreRate && requested !== null && available - requested < COST_RESERVE) {
      wait = Math.ceil(((COST_RESERVE + requested - available) / restoreRate) * 1000);
    }
    await this.db.execute(
      `UPDATE shopifystore SET backfillCursor = ?, backfillImported = backfillImported + ?, backfillSkipped = backfillSkipped + ?,
              backfillFailed = backfillFailed + ?, backfillNextAt = ?, backfillError = NULL, lastSyncAt = ?
        WHERE id = ? AND backfillStatus = 'running'`,
      [more ? info!.endCursor!.slice(0, 1000) : store.backfillCursor, imported, skipped, failed, new Date(Date.now() + wait), new Date(), store.id],
    );
    if (!more) await this.finish(store.id, 'done', null);
    return more && wait === 0;
  }

  private async finish(id: number, status: 'done' | 'failed', error: string | null): Promise<void> {
    await this.db.execute(
      `UPDATE shopifystore SET backfillStatus = ?, backfillFinishedAt = ?, backfillCursor = NULL, backfillError = ? WHERE id = ? AND backfillStatus = 'running'`,
      [status, new Date(), error, id],
    );
  }
}
