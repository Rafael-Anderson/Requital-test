import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';

export type ReadyStepKey =
  | 'products'
  | 'delivery'
  | 'payment'
  | 'look'
  | 'policies'
  | 'email'
  | 'open'
  | 'order';

export interface ReadyStep {
  key: ReadyStepKey;
  done: boolean;
  // How far along, for a step that is counted.
  count?: number;
}

export interface ReadyList {
  active: boolean;
  steps: ReadyStep[];
}

// The three a shopper and a card provider look for first. The other two are optional.
export const READY_POLICIES = ['TERMS', 'PRIVACY', 'REFUND'] as const;

const OVER: ReadyList = { active: false, steps: [] };

interface Facts extends RowDataPacket {
  getReadySince: Date | null;
  getReadyDoneAt: Date | null;
  published: number;
  products: number;
  delivery: number;
  payment: number;
  look: number;
  policies: number;
  email: number;
  orders: number;
}

// What a new shop still has to do before it can sell, read from the shop itself: nothing is
// ticked by hand, so the list cannot say "done" about something that is not. A shop from before
// the list existed has no getReadySince and never sees it. When everything is done (or the owner
// hides it) getReadyDoneAt is written once and the list never returns.
@Injectable()
export class GetReadyService {
  constructor(private readonly db: DatabaseService) {}

  async list(ctx: TenantContext): Promise<ReadyList> {
    const started = await this.db.query<Facts[]>(
      `SELECT getReadySince, getReadyDoneAt FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    if (!started[0]?.getReadySince || started[0].getReadyDoneAt) return OVER;

    const [facts] = await this.db.query<Facts[]>(
      `SELECT s.published,
              (SELECT COUNT(*) FROM product p
                WHERE p.shopId = s.id AND p.systemRole IS NULL) AS products,
              EXISTS (SELECT 1 FROM outlet o
                       WHERE o.shopId = s.id AND o.active = 1
                         AND (o.pickupEnabled = 1 OR (o.deliveryEnabled = 1 AND (
                               o.deliveryRadiusKm IS NOT NULL
                               OR EXISTS (SELECT 1 FROM deliveryzone z
                                           WHERE z.outletId = o.id AND z.isActive = 1))))
                     ) AS delivery,
              (s.deliveryPaymentCashOnDelivery = 1 OR s.deliveryPaymentCardOnDelivery = 1
               OR s.pickupPaymentCashOnPickup = 1 OR s.pickupPaymentCardOnPickup = 1
               OR EXISTS (SELECT 1 FROM shoppaymentprovider g
                           WHERE g.shopId = s.id AND g.enabled = 1
                             AND g.credentials IS NOT NULL)) AS payment,
              EXISTS (SELECT 1 FROM theme t
                       WHERE t.shopId = s.id AND t.isPublished = 1
                         AND t.deletedAt IS NULL) AS look,
              (SELECT COUNT(*) FROM policypage pp
                WHERE pp.shopId = s.id AND pp.type IN (?, ?, ?)
                  AND TRIM(COALESCE(pp.content, '')) <> '') AS policies,
              COALESCE((SELECT u.emailVerified FROM user u
                         WHERE u.id = ? AND u.shopId = s.id), 0) AS email,
              EXISTS (SELECT 1 FROM \`order\` ord WHERE ord.shopId = s.id AND ord.awaitingPayment = 0) AS orders
         FROM shop s WHERE s.id = ?`,
      [...READY_POLICIES, ctx.userId, ctx.shopId],
    );
    const policies = Number(facts.policies);
    const products = Number(facts.products);
    const steps: ReadyStep[] = [
      { key: 'products', done: products > 0, count: products },
      { key: 'delivery', done: Boolean(Number(facts.delivery)) },
      { key: 'payment', done: Boolean(Number(facts.payment)) },
      { key: 'look', done: Boolean(Number(facts.look)) },
      {
        key: 'policies',
        done: policies >= READY_POLICIES.length,
        count: policies,
      },
      { key: 'email', done: Boolean(Number(facts.email)) },
      { key: 'open', done: Boolean(Number(facts.published)) },
      { key: 'order', done: Boolean(Number(facts.orders)) },
    ];
    if (steps.every((s) => s.done)) await this.finish(ctx.shopId);
    return { active: true, steps };
  }

  async hide(ctx: TenantContext): Promise<ReadyList> {
    await this.finish(ctx.shopId);
    return OVER;
  }

  private async finish(shopId: number) {
    await this.db.execute(
      `UPDATE shop SET getReadyDoneAt = ?
        WHERE id = ? AND getReadySince IS NOT NULL AND getReadyDoneAt IS NULL`,
      [new Date(), shopId],
    );
  }
}
