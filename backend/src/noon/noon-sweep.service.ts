import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { SchedulerService } from '../jobs/scheduler.service';
import { noonPlatformEnabled } from './noon-config';
import { NoonCatalogService } from './noon-catalog.service';
import { NoonConnectionsService } from './noon-connections.service';
import { NoonOrdersService } from './noon-orders.service';

const logger = createLogger('NoonSweep');
const RECONCILE_EVERY_MS = 15 * 60_000;
const PRICE_EVERY_MS = 5 * 60_000;

// One locked tick a minute: import received orders and send staff cancels;
// every 5 minutes push changed prices and stock (only changes, batched); every
// 15 minutes reconcile stock against noon's own numbers; alert on orders we
// could not import. Skipped entirely under test and while the platform switch
// is off; a shop whose feature or connection is off gets no calls
// (NoonConnectionsService.session() is null).
@Injectable()
export class NoonSweepService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly connections: NoonConnectionsService,
    private readonly orders: NoonOrdersService,
    private readonly catalog: NoonCatalogService,
  ) {}

  @Cron('* * * * *')
  async tick() {
    if (process.env.NODE_ENV === 'test' || !noonPlatformEnabled()) return;
    await this.scheduler.runLocked('noon-sweep', 55, () => this.runOnce());
  }

  async runOnce(now = Date.now()) {
    const shops = await this.db.query<RowDataPacket[]>(
      `SELECT shopId, lastPriceSyncAt, lastStockSyncAt, lastStockReconcileAt FROM noonconnection
        WHERE enabled = 1 AND credentialsEnc IS NOT NULL`,
    );
    for (const c of shops) {
      const shopId = c.shopId as number;
      try {
        if (!(await this.connections.session(shopId))) continue;
        await this.orders.importPending(shopId);
        await this.orders.alertStuck(shopId);
        const due = (at: Date | null, every: number) =>
          !at || now - new Date(at).getTime() >= every;
        if (due(c.lastPriceSyncAt as Date | null, PRICE_EVERY_MS))
          await this.catalog.syncPrices(shopId);
        if (due(c.lastStockReconcileAt as Date | null, RECONCILE_EVERY_MS)) {
          await this.catalog.syncStock(shopId, { reconcile: true });
        } else if (due(c.lastStockSyncAt as Date | null, PRICE_EVERY_MS)) {
          await this.catalog.syncStock(shopId);
        }
      } catch (e) {
        // One shop's trouble never stops the others or any local operation.
        logger.error('noon sweep failed for a shop', {
          shopId,
          error: e instanceof Error ? e.name : 'unknown',
        });
      }
    }
    await this.db.execute(`DELETE FROM noonsynclog WHERE createdAt < ?`, [
      new Date(now - 30 * 24 * 60 * 60_000),
    ]);
  }
}
