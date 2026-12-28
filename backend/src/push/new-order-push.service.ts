import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import type { TenantContext } from '../common/tenant-context';
import { createLogger } from '../common/logging/logger';
import { OWN_SCREEN_PROVIDERS_SQL } from '../channels/marketplace-channels';
import { pastAcceptBySql } from '../orders/marketplace-waiting';
import {
  effectiveOrderSourceSql,
  ORDER_SOURCES,
} from '../orders/order-sources';
import { DatabaseService } from '../database/database.service';
import { orderTag, PushService } from './push.service';

const logger = createLogger('NewOrderPush');
// A marketplace gives a shop minutes, so a few seconds matter.
const SWEEP_MS = 4_000;
// Somebody told late does not hear it twice within a minute.
const AGAIN_AFTER_SECONDS = 60;
const STAFF = `'admin', 'manager', 'branch', 'order_manager', 'cashier'`;

// Sold on somebody else's platform, with their deadline. Shopify is the shop's own.
const MARKETPLACES: ReadonlyMap<string, string> = new Map(
  ORDER_SOURCES.filter(
    (s) => !['website', 'custom', 'shopify', 'pos'].includes(s.key),
  ).map((s) => [s.key, s.label]),
);

const minutesLeft = (acceptBy: Date | null): string | null => {
  if (!acceptBy) return null;
  const n = Math.floor((acceptBy.getTime() - Date.now()) / 60_000);
  return n < 1
    ? 'less than a minute to accept'
    : `${n} ${n === 1 ? 'minute' : 'minutes'} to accept`;
};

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

  // One shop only for a test, which shares its database with the others.
  async sweep(onlyShopId?: number): Promise<void> {
    if (this.push.silent) return;
    const people = await this.db.query<RowDataPacket[]>(
      `SELECT u.id, u.shopId, u.outletId, u.role, MIN(p.createdAt) AS since
         FROM pushsubscription p JOIN user u ON u.id = p.userId AND u.shopId = p.shopId
        WHERE u.disabledAt IS NULL AND u.role IN (${STAFF})${onlyShopId ? ' AND u.shopId = ?' : ''}
        GROUP BY u.id, u.shopId, u.outletId, u.role`,
      onlyShopId ? [onlyShopId] : [],
    );
    if (!people.length) return;
    await this.newOrders(people);
    await this.notMatched(people);
    await this.stillWaiting(people);
  }

  // Who may see an order of this branch, and was already asking when it came in.
  private async whoFor(
    people: RowDataPacket[],
    shopId: number,
    outletId: number,
    at: Date,
  ): Promise<number[]> {
    const to: number[] = [];
    for (const p of people) {
      if (p.shopId !== shopId || (p.since as Date) > at) continue;
      if (p.role !== 'admin' && p.outletId && p.outletId !== outletId) continue;
      if (await this.maySee(p, outletId)) to.push(p.id as number);
    }
    return to;
  }

  private async newOrders(people: RowDataPacket[]): Promise<void> {
    const shops = [...new Set(people.map((p) => p.shopId as number))];
    // An online order is one from the moment it is paid, and is confirmed at once.
    // Old orders stay quiet: a server that was down for an hour must not ring for each.
    const orders = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopId, o.outletId, o.shopOrderNumber, o.orderType, o.createdAt, t.name AS outlet,
              ${effectiveOrderSourceSql('o')} AS source,
              (SELECT c.acceptBy FROM channelorder c WHERE c.orderId = o.id AND c.shopId = o.shopId LIMIT 1) AS acceptBy,
              EXISTS (SELECT 1 FROM channelorder c WHERE c.orderId = o.id AND c.shopId = o.shopId AND c.staffPushedAt IS NOT NULL) AS told,
              (SELECT COALESCE(SUM(i.quantity), 0) FROM orderitem i WHERE i.orderId = o.id) AS items,
              (SELECT COUNT(*) FROM outlet x WHERE x.shopId = o.shopId) AS outlets
         FROM \`order\` o JOIN outlet t ON t.id = o.outletId
        WHERE o.shopId IN (${shops.map(() => '?').join(', ')}) AND o.awaitingPayment = 0
          AND (o.status = 'pending' OR (o.status = 'confirmed' AND o.onlinePaidAt IS NOT NULL))
          AND o.staffPushedAt IS NULL AND o.createdAt > NOW(3) - INTERVAL 10 MINUTE
          AND NOT ${pastAcceptBySql('o')}
        ORDER BY o.id LIMIT 100`,
      [...shops, new Date()],
    );
    for (const o of orders) {
      // One server announces it, once.
      const mine = await this.db.execute(
        `UPDATE \`order\` SET staffPushedAt = NOW(3) WHERE id = ? AND shopId = ? AND staffPushedAt IS NULL
            AND awaitingPayment = 0 AND status IN ('pending', 'confirmed')`,
        [o.id, o.shopId],
      );
      if (mine.affectedRows !== 1) continue;
      // They were already rung for it, when its items still had to be matched.
      if (Number(o.told) === 1) continue;
      const to = await this.whoFor(
        people,
        o.shopId as number,
        o.outletId as number,
        o.createdAt as Date,
      );
      const marketplace = MARKETPLACES.get(o.source as string);
      const items = Number(o.items);
      // Never who or where: this shows on a locked screen.
      this.push.notify(o.shopId as number, to, {
        topic: marketplace ? 'marketplace' : 'orders',
        title: marketplace
          ? `New ${marketplace} order #${o.shopOrderNumber}`
          : `New order #${o.shopOrderNumber}`,
        body: [
          `${items} ${items === 1 ? 'item' : 'items'}, ${o.orderType === 'pickup' ? 'pickup' : 'delivery'}`,
          Number(o.outlets) > 1 ? (o.outlet as string) : null,
          marketplace ? minutesLeft(o.acceptBy as Date | null) : null,
        ]
          .filter(Boolean)
          .join(', '),
        url: `/orders?orderId=${o.id}`,
        tag: orderTag(o.id as number),
        ttlSeconds: 1800,
      });
    }
  }

  // A marketplace order with an item we do not know yet: no order of ours exists, but
  // the marketplace's clock is running all the same.
  private async notMatched(people: RowDataPacket[]): Promise<void> {
    const shops = [...new Set(people.map((p) => p.shopId as number))];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT c.id, c.shopId, c.outletId, c.provider, c.acceptBy, c.receivedAt
         FROM channelorder c
        WHERE c.shopId IN (${shops.map(() => '?').join(', ')}) AND c.state = 'needs_mapping' AND c.orderId IS NULL
          AND c.staffPushedAt IS NULL AND c.receivedAt > NOW(3) - INTERVAL 10 MINUTE
          AND (c.acceptBy IS NULL OR c.acceptBy > ?) AND c.provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}
        ORDER BY c.id LIMIT 100`,
      [...shops, new Date()],
    );
    for (const c of rows) {
      const mine = await this.db.execute(
        `UPDATE channelorder SET staffPushedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND staffPushedAt IS NULL AND state = 'needs_mapping'`,
        [c.id, c.shopId],
      );
      if (mine.affectedRows !== 1) continue;
      const name = MARKETPLACES.get(c.provider as string) ?? 'Marketplace';
      this.push.notify(
        c.shopId as number,
        await this.whoFor(
          people,
          c.shopId as number,
          c.outletId as number,
          c.receivedAt as Date,
        ),
        {
          topic: 'marketplace',
          title: `New ${name} order needs you`,
          body: [
            'Match its items to accept it',
            minutesLeft(c.acceptBy as Date | null),
          ]
            .filter(Boolean)
            .join(', '),
          url: `/orders/marketplace?order=${c.id}`,
          tag: `marketplace-${c.id}`,
          ttlSeconds: 1800,
        },
      );
    }
  }

  // Half the marketplace's time is gone and nobody has answered: once more. Only where
  // the marketplace gave a deadline; without one there is no "half".
  private async stillWaiting(people: RowDataPacket[]): Promise<void> {
    const shops = [...new Set(people.map((p) => p.shopId as number))];
    const now = new Date();
    // Its own order may be cancelled here while the marketplace still waits.
    const waiting = `c.staffRungAgainAt IS NULL AND c.acceptBy > ?
          AND (c.state = 'needs_mapping' OR (c.state = 'pending_acceptance'
               AND EXISTS (SELECT 1 FROM \`order\` o WHERE o.id = c.orderId AND o.shopId = c.shopId AND o.status = 'pending')))`;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT c.id, c.shopId, c.outletId, c.provider, c.state, c.acceptBy, c.receivedAt, o.id AS orderId, o.shopOrderNumber
         FROM channelorder c LEFT JOIN \`order\` o ON o.id = c.orderId AND o.shopId = c.shopId
        WHERE c.shopId IN (${shops.map(() => '?').join(', ')}) AND ${waiting}
          AND TIMESTAMPDIFF(SECOND, ?, c.acceptBy) * 2 <= TIMESTAMPDIFF(SECOND, c.receivedAt, c.acceptBy)
          AND COALESCE(c.staffPushedAt, o.staffPushedAt) < NOW(3) - INTERVAL ${AGAIN_AFTER_SECONDS} SECOND
          AND c.provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}
        ORDER BY c.acceptBy LIMIT 100`,
      [...shops, now, now],
    );
    for (const c of rows) {
      // Accepted, rejected or cancelled a moment ago: the update finds nothing.
      const mine = await this.db.execute(
        `UPDATE channelorder c SET c.staffRungAgainAt = NOW(3) WHERE c.id = ? AND c.shopId = ? AND ${waiting}`,
        [c.id, c.shopId, now],
      );
      if (mine.affectedRows !== 1) continue;
      const name = MARKETPLACES.get(c.provider as string) ?? 'Marketplace';
      const matched = c.state === 'pending_acceptance';
      this.push.notify(
        c.shopId as number,
        await this.whoFor(
          people,
          c.shopId as number,
          c.outletId as number,
          c.receivedAt as Date,
        ),
        {
          topic: 'marketplace',
          title: matched
            ? `${name} order #${c.shopOrderNumber} is still waiting`
            : `${name} order still needs you`,
          body: [
            matched
              ? 'Nobody has accepted it yet'
              : 'Match its items to accept it',
            minutesLeft(c.acceptBy as Date | null),
          ]
            .filter(Boolean)
            .join(', '),
          url: matched
            ? `/orders?orderId=${c.orderId}`
            : `/orders/marketplace?order=${c.id}`,
          // The same tag: it takes the place of the first one and rings again.
          tag: matched ? orderTag(c.orderId as number) : `marketplace-${c.id}`,
          ttlSeconds: 600,
        },
      );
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
