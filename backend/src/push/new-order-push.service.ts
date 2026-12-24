import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import type { TenantContext } from '../common/tenant-context';
import { createLogger } from '../common/logging/logger';
import { DatabaseService } from '../database/database.service';
import { orderTag, PushService } from './push.service';

const logger = createLogger('NewOrderPush');
const SWEEP_MS = 10_000;
const STAFF = `'admin', 'manager', 'branch', 'order_manager', 'cashier'`;

// Tells staff about a new order. It looks for the orders instead of being called by
// whoever makes them, because they come from a dozen places (shop, Shopify, the
// marketplaces, by hand) and a new one would be forgotten.
@Injectable()
export class NewOrderPushService {
  private sweeping = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly push: PushService,
    private readonly branchRoles: BranchRolesService,
  ) {}

  @Interval(SWEEP_MS)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || this.sweeping) return;
    this.sweeping = true;
    try {
      await this.sweep();
    } catch (error) {
      logger.warn('new order sweep failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });
    } finally {
      this.sweeping = false;
    }
  }

  async sweep(): Promise<void> {
    if (!this.push.publicKey()) return;
    const people = await this.db.query<RowDataPacket[]>(
      `SELECT u.id, u.shopId, u.outletId, u.role, MIN(p.createdAt) AS since
         FROM pushsubscription p JOIN user u ON u.id = p.userId AND u.shopId = p.shopId
        WHERE u.disabledAt IS NULL AND u.role IN (${STAFF})
        GROUP BY u.id, u.shopId, u.outletId, u.role`,
    );
    if (!people.length) return;
    const shops = [...new Set(people.map((p) => p.shopId as number))];
    // Old orders stay quiet: a server that was down for an hour must not ring for each.
    const orders = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopId, o.outletId, o.shopOrderNumber, o.orderType, o.createdAt, t.name AS outlet,
              (SELECT COALESCE(SUM(i.quantity), 0) FROM orderitem i WHERE i.orderId = o.id) AS items,
              (SELECT COUNT(*) FROM outlet x WHERE x.shopId = o.shopId) AS outlets
         FROM \`order\` o JOIN outlet t ON t.id = o.outletId
        WHERE o.shopId IN (${shops.map(() => '?').join(', ')}) AND o.status = 'pending'
          AND o.staffPushedAt IS NULL AND o.createdAt > NOW(3) - INTERVAL 10 MINUTE
        ORDER BY o.id LIMIT 100`,
      shops,
    );
    for (const o of orders) {
      // One server announces it, once.
      const mine = await this.db.execute(
        `UPDATE \`order\` SET staffPushedAt = NOW(3) WHERE id = ? AND shopId = ? AND staffPushedAt IS NULL AND status = 'pending'`,
        [o.id, o.shopId],
      );
      if (mine.affectedRows !== 1) continue;
      const to: number[] = [];
      for (const p of people) {
        if (p.shopId !== o.shopId || (p.since as Date) > (o.createdAt as Date))
          continue;
        if (p.role !== 'admin' && p.outletId && p.outletId !== o.outletId)
          continue;
        if (await this.maySee(p, o.outletId as number)) to.push(p.id as number);
      }
      const items = Number(o.items);
      // Never who or where: this shows on a locked screen.
      this.push.notify(o.shopId as number, to, {
        title: `New order #${o.shopOrderNumber}`,
        body: [
          `${items} ${items === 1 ? 'item' : 'items'}, ${o.orderType === 'pickup' ? 'pickup' : 'delivery'}`,
          Number(o.outlets) > 1 ? (o.outlet as string) : null,
        ]
          .filter(Boolean)
          .join(', '),
        url: `/orders?orderId=${o.id}`,
        tag: orderTag(o.id as number),
        ttlSeconds: 1800,
      });
    }
  }

  // A branch role can take the orders of one branch away from somebody.
  private async maySee(p: RowDataPacket, outletId: number): Promise<boolean> {
    const own = await this.branchRoles.resolveEffectivePermissions(
      {
        userId: p.id as number,
        shopId: p.shopId as number,
        role: p.role as string,
      } as TenantContext,
      outletId,
    );
    return own === null || own.has('orders.view');
  }
}
