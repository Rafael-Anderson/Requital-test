import { Injectable } from '@nestjs/common';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { ShopsubscriptionRow } from '../db/types';

export type Actor =
  | { type: 'merchant'; id: number }
  | { type: 'platform_admin'; id: number }
  | { type: 'stripe'; eventId: string | null }
  | { type: 'system' };

export type SubscriptionPatch = Partial<
  Pick<
    ShopsubscriptionRow,
    | 'planId'
    | 'status'
    | 'source'
    | 'currency'
    | 'billingInterval'
    | 'planPriceId'
    | 'trialStartedAt'
    | 'trialEndsAt'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'cancelAtPeriodEnd'
    | 'cancelledAt'
    | 'stripeSubscriptionId'
    | 'pastDueSince'
    | 'graceEndsAt'
    | 'suspendedSince'
    | 'pendingPlanId'
    | 'pendingPlanPriceId'
    | 'stripeMode'
    | 'stripeScheduleId'
    | 'stripeSyncedAt'
    | 'note'
  >
>;

export interface ChangeReason {
  reason: string;
  actor: Actor;
  metadata?: Record<string, unknown>;
  // Must be said out loud to touch a legacy shop at all.
  leavingLegacy?: boolean;
}

// The ONLY writer of a shop's subscription status and of a billing suspension.
//
// A legacy shop is protected four times: the database refuses a legacy row that is
// anything but active and free (CHECK in the migration), apply() refuses to touch one
// without `leavingLegacy`, the suspend statement only reaches a shop whose own row says
// 'stripe' or 'trial', and a shop with no row has nothing for either statement to match.
@Injectable()
export class BillingLifecycleService {
  constructor(private readonly db: DatabaseService) {}

  async row(
    shopId: number,
    conn?: PoolConnection,
  ): Promise<ShopsubscriptionRow | null> {
    const sql = `SELECT * FROM shopsubscription WHERE shopId = ?`;
    const rows = conn
      ? (
          await conn.query<(ShopsubscriptionRow & RowDataPacket)[]>(sql, [
            shopId,
          ])
        )[0]
      : await this.db.query<(ShopsubscriptionRow & RowDataPacket)[]>(sql, [
          shopId,
        ]);
    return rows[0] ?? null;
  }

  // Moves a shop from exactly the row that was read to the patched one. False when the
  // row changed in between: read again and decide again.
  async apply(
    conn: PoolConnection,
    from: ShopsubscriptionRow,
    patch: SubscriptionPatch,
    why: ChangeReason,
    now = new Date(),
  ): Promise<boolean> {
    if (from.source === 'legacy' && !why.leavingLegacy) {
      throw new Error(`billing refused to change legacy shop ${from.shopId}`);
    }
    const cols = Object.keys(patch) as (keyof SubscriptionPatch)[];
    const [res] = await conn.query<ResultSetHeader>(
      `UPDATE shopsubscription SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')}, version = version + 1
        WHERE shopId = ? AND version = ? AND source = ? AND status = ?`,
      [
        ...cols.map((c) => patch[c] ?? null),
        from.shopId,
        from.version,
        from.source,
        from.status,
      ],
    );
    if (res.affectedRows === 0) return false;
    const status = patch.status ?? from.status;
    const planId = patch.planId ?? from.planId;
    await this.event(conn, from.shopId, from, { status, planId }, why);
    if (status === 'suspended' || status === 'cancelled')
      await this.takeOffline(conn, from.shopId, status, now);
    else await this.bringBack(conn, from.shopId);
    return true;
  }

  private async event(
    conn: PoolConnection,
    shopId: number,
    from: { status: string; planId: number } | null,
    to: { status: string; planId: number },
    why: ChangeReason,
  ) {
    const { actor } = why;
    await conn.query(
      `INSERT INTO subscriptionevent (shopId, fromStatus, toStatus, fromPlanId, toPlanId, reason, actorType, actorId, stripeEventId, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        shopId,
        from?.status ?? null,
        to.status,
        from?.planId ?? null,
        to.planId,
        why.reason,
        actor.type,
        'id' in actor ? actor.id : null,
        actor.type === 'stripe' ? actor.eventId : null,
        why.metadata ? JSON.stringify(why.metadata) : null,
      ],
    );
  }

  // Never overwrites a suspension made by Requital staff.
  private async takeOffline(
    conn: PoolConnection,
    shopId: number,
    status: 'suspended' | 'cancelled',
    now: Date,
  ) {
    const reason = status === 'suspended' ? 'billing' : 'cancelled';
    await conn.query(
      `UPDATE shop s JOIN shopsubscription ss ON ss.shopId = s.id
          SET s.suspendedAt = COALESCE(s.suspendedAt, ?), s.suspensionReason = ?
        WHERE s.id = ? AND ss.source IN ('stripe', 'trial') AND ss.status = ?
          AND (s.suspendedAt IS NULL OR s.suspensionReason IN ('billing', 'cancelled'))`,
      [now, reason, shopId, status],
    );
  }

  // Lifts only what billing did. A shop suspended by staff stays suspended.
  private async bringBack(conn: PoolConnection, shopId: number) {
    await conn.query(
      `UPDATE shop SET suspendedAt = NULL, suspensionReason = NULL
        WHERE id = ? AND suspensionReason IN ('billing', 'cancelled')`,
      [shopId],
    );
  }

  // Billing is being switched off: nobody stays offline because of a system that is off.
  // When it goes on again these shops get a fresh grace period from the sweep.
  async pause(conn: PoolConnection) {
    await conn.query(
      `UPDATE shopsubscription ss JOIN shop s ON s.id = ss.shopId
          SET ss.status = 'past_due', ss.graceEndsAt = NULL, ss.suspendedSince = NULL, ss.version = ss.version + 1,
              s.suspendedAt = NULL, s.suspensionReason = NULL
        WHERE ss.status = 'suspended' AND ss.source IN ('trial', 'stripe') AND s.suspensionReason = 'billing'`,
    );
  }

  // A brand new shop, inside the signup transaction.
  async startTrial(
    conn: PoolConnection,
    shopId: number,
    planId: number,
    days: number,
    now: Date,
  ) {
    const ends = new Date(now.getTime() + days * 86_400_000);
    await conn.query(
      `INSERT INTO shopsubscription (shopId, planId, status, source, trialStartedAt, trialEndsAt)
       VALUES (?, ?, 'trialing', 'trial', ?, ?)`,
      [shopId, planId, now, ends],
    );
    await this.event(
      conn,
      shopId,
      null,
      { status: 'trialing', planId },
      { reason: 'trial_started', actor: { type: 'system' } },
    );
  }
}
