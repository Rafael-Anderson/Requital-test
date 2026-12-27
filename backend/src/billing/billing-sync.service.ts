import { Injectable } from '@nestjs/common';
import type Stripe from 'stripe';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError, isLockConflict } from '../database/mysql-errors';
import { createLogger } from '../common/logging/logger';
import type { ShopsubscriptionRow } from '../db/types';
import {
  BillingLifecycleService,
  type Actor,
  type SubscriptionPatch,
} from './billing-lifecycle.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingStripeService } from './billing-stripe.service';
import { addDays, fromMinor, type BillingMode } from './billing-rules';

const logger = createLogger('BillingSync');

export interface BillingCustomer {
  shopId: number;
  mode: BillingMode;
  stripeCustomerId: string;
  currency: string | null;
  checkoutSessionId: string | null;
  leavingLegacyAt: Date | null;
  leavingLegacyBy: number | null;
}

export interface SyncOutcome {
  // 'same' | 'changed' | why nothing could be done
  result:
    | 'same'
    | 'changed'
    | 'no_customer'
    | 'no_subscription'
    | 'not_started'
    | 'unknown_price'
    | 'legacy_not_agreed'
    | 'duplicate_event'
    | 'busy';
  before?: string;
  after?: string;
  // More than one running subscription: a person must look, we never cancel by guess.
  extraSubscriptions?: number;
}

const LIVE = ['active', 'trialing', 'past_due', 'unpaid'];
const at = (unix: number | null | undefined) =>
  unix ? new Date(unix * 1000) : null;
const idOf = (x: string | { id: string } | null | undefined) =>
  typeof x === 'string' ? x : (x?.id ?? null);
const sameTime = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

// Brings one shop in line with what Stripe says NOW. An event, a click and the daily
// check all end here: what a message claims is never stored, so a message that comes
// twice, late or in the wrong order can do no harm.
@Injectable()
export class BillingSyncService {
  constructor(
    private readonly db: DatabaseService,
    private readonly stripe: BillingStripeService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly settings: BillingSettingsService,
  ) {}

  async customer(
    shopId: number,
    mode: BillingMode,
  ): Promise<BillingCustomer | null> {
    const rows = await this.db.query<(BillingCustomer & RowDataPacket)[]>(
      `SELECT shopId, mode, stripeCustomerId, currency, checkoutSessionId, leavingLegacyAt, leavingLegacyBy
         FROM billingcustomer WHERE shopId = ? AND mode = ?`,
      [shopId, mode],
    );
    return rows[0] ?? null;
  }

  async sync(
    mode: BillingMode,
    shopId: number,
    actor: Actor,
    opts: { event?: { id: string; type: string }; now?: Date } = {},
  ): Promise<SyncOutcome> {
    const customer = await this.customer(shopId, mode);
    if (!customer) return { result: 'no_customer' };
    // Read our row BEFORE asking Stripe and write only if it is still that row. Whoever
    // wrote in between had a newer answer, so ask again.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const row = await this.lifecycle.row(shopId);
      const outcome = await this.once(mode, customer, row, actor, opts);
      if (outcome) return outcome;
    }
    return { result: 'busy' };
  }

  private async once(
    mode: BillingMode,
    customer: BillingCustomer,
    row: ShopsubscriptionRow | null,
    actor: Actor,
    opts: { event?: { id: string; type: string }; now?: Date },
  ): Promise<SyncOutcome | null> {
    const now = opts.now ?? new Date();
    const readAt = new Date();
    const api = this.stripe.api(mode);
    const [subs, invoices] = await Promise.all([
      api.subscriptions.list({
        customer: customer.stripeCustomerId,
        status: 'all',
        limit: 20,
      }),
      api.invoices.list({ customer: customer.stripeCustomerId, limit: 24 }),
    ]);
    const running = subs.data.filter((s) => LIVE.includes(s.status));
    const ours =
      row?.stripeMode === mode && row.stripeSubscriptionId
        ? subs.data.find((s) => s.id === row.stripeSubscriptionId)
        : undefined;
    const sub =
      ours && LIVE.includes(ours.status) ? ours : (running[0] ?? ours);
    const extra =
      running.length > 1 ? { extraSubscriptions: running.length } : {};

    const decided = row
      ? await this.decide(mode, customer, row, sub, now)
      : { result: 'no_subscription' as const };
    return this.db
      .transaction(async (conn) => {
        if (opts.event) {
          try {
            await conn.query(
              `INSERT INTO billingwebhookevent (stripeEventId, type, mode, shopId, result) VALUES (?, ?, ?, ?, ?)`,
              [
                opts.event.id,
                opts.event.type,
                mode,
                customer.shopId,
                'patch' in decided ? 'changed' : decided.result,
              ],
            );
          } catch (err) {
            // Another copy of this message is being, or was, handled.
            if (isDuplicateKeyError(err) || isLockConflict(err))
              return { result: 'duplicate_event' as const };
            throw err;
          }
        }
        await this.mirrorInvoices(conn, mode, customer, invoices.data, readAt);
        if (!('patch' in decided)) return { ...decided, ...extra };
        const ok = await this.lifecycle.apply(
          conn,
          row!,
          decided.patch,
          {
            reason: decided.reason,
            actor,
            leavingLegacy: row!.source === 'legacy',
          },
          now,
        );
        if (!ok) throw new RowChanged();
        await conn.query(
          `UPDATE billingcustomer SET currency = ? WHERE shopId = ? AND mode = ?`,
          [decided.patch.currency ?? customer.currency, customer.shopId, mode],
        );
        return {
          result: 'changed' as const,
          before: row!.status,
          after: decided.patch.status ?? row!.status,
          ...extra,
        };
      })
      .catch((err: unknown) => {
        if (err instanceof RowChanged) return null;
        throw err;
      });
  }

  // What our row should become, or why it stays as it is.
  private async decide(
    mode: BillingMode,
    customer: BillingCustomer,
    row: ShopsubscriptionRow,
    sub: Stripe.Subscription | undefined,
    now: Date,
  ): Promise<
    | { patch: SubscriptionPatch; reason: string }
    | { result: SyncOutcome['result'] }
  > {
    if (!sub) return { result: 'no_subscription' };
    const known =
      row.stripeSubscriptionId === sub.id && row.stripeMode === mode;

    if (sub.status === 'canceled') {
      if (!known) return { result: 'no_subscription' };
      if (row.status === 'cancelled') return { result: 'same' };
      return {
        reason: 'cancelled',
        patch: {
          status: 'cancelled',
          cancelledAt: at(sub.ended_at ?? sub.canceled_at) ?? now,
          cancelAtPeriodEnd: false,
          pendingPlanId: null,
          pendingPlanPriceId: null,
          stripeScheduleId: null,
          stripeSyncedAt: now,
        },
      };
    }
    // 'incomplete' is a first payment that has not worked yet: the shop keeps what it has.
    if (!LIVE.includes(sub.status)) return { result: 'not_started' };
    if (row.source === 'legacy' && !customer.leavingLegacyAt) {
      logger.error(
        'a legacy shop has a Stripe subscription it never agreed to',
        {
          shopId: row.shopId,
        },
      );
      return { result: 'legacy_not_agreed' };
    }

    const item = sub.items.data[0];
    const price = item
      ? await this.stripe.planPriceOf(mode, item.price.id)
      : null;
    if (!price && !known) {
      logger.error('Stripe subscription with a price Requital did not make', {
        shopId: row.shopId,
      });
      return { result: 'unknown_price' };
    }

    const unpaid = sub.status === 'past_due' || sub.status === 'unpaid';
    const wasUnpaid = known && !!row.pastDueSince;
    // Money that arrives while the shop is offline brings it back in this same write;
    // a payment that fails again never makes an offline shop less offline.
    const status = !unpaid
      ? 'active'
      : known && row.status === 'suspended'
        ? 'suspended'
        : 'past_due';
    const pastDueSince = unpaid ? (wasUnpaid ? row.pastDueSince : now) : null;
    const graceEndsAt = unpaid
      ? wasUnpaid && row.graceEndsAt
        ? row.graceEndsAt
        : addDays(now, (await this.settings.get()).paymentGraceDays)
      : null;
    const reached = !!price && price.planPriceId === row.pendingPlanPriceId;
    const schedule = idOf(sub.schedule);
    const keepPending = !!schedule && !reached;
    const patch: SubscriptionPatch = {
      source: 'stripe',
      status,
      stripeMode: mode,
      stripeSubscriptionId: sub.id,
      planId: price?.planId ?? row.planId,
      planPriceId: price?.planPriceId ?? row.planPriceId,
      currency: price?.currency ?? row.currency,
      billingInterval: price?.interval ?? row.billingInterval,
      currentPeriodStart: at(item?.current_period_start),
      currentPeriodEnd: at(item?.current_period_end),
      cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
      cancelledAt: null,
      trialEndsAt: null,
      pastDueSince,
      graceEndsAt,
      suspendedSince: status === 'suspended' ? row.suspendedSince : null,
      pendingPlanId: keepPending ? row.pendingPlanId : null,
      pendingPlanPriceId: keepPending ? row.pendingPlanPriceId : null,
      stripeScheduleId: schedule,
      note: null,
    };
    const same = (Object.keys(patch) as (keyof SubscriptionPatch)[]).every(
      (k) => {
        const a = patch[k] ?? null;
        const b = row[k] ?? null;
        if (a instanceof Date || b instanceof Date)
          return sameTime(a as Date | null, b as Date | null);
        return typeof a === 'boolean' ? a === Boolean(b) : a === b;
      },
    );
    if (same) return { result: 'same' };
    const reason = !known
      ? row.source === 'legacy'
        ? 'left_legacy'
        : 'subscription_started'
      : row.status !== 'active' && status === 'active'
        ? 'payment_received'
        : row.status === 'active' && status === 'past_due'
          ? 'payment_failed'
          : patch.planPriceId !== row.planPriceId
            ? 'plan_changed'
            : patch.cancelAtPeriodEnd !== Boolean(row.cancelAtPeriodEnd)
              ? patch.cancelAtPeriodEnd
                ? 'cancel_scheduled'
                : 'cancel_undone'
              : 'renewed';
    return { patch: { ...patch, stripeSyncedAt: now }, reason };
  }

  private async mirrorInvoices(
    conn: PoolConnection,
    mode: BillingMode,
    customer: BillingCustomer,
    invoices: Stripe.Invoice[],
    readAt: Date,
  ) {
    for (const inv of invoices) {
      if (inv.status === 'draft' || !inv.id) continue;
      const cur = inv.currency.toUpperCase();
      const money = (minor: number | null) => fromMinor(minor ?? 0, cur);
      const tax = (inv.total_taxes ?? []).reduce((n, t) => n + t.amount, 0);
      const params = [
        customer.shopId,
        mode,
        inv.id,
        inv.number,
        inv.status ?? 'open',
        inv.customer_name,
        cur,
        money(inv.total_excluding_tax ?? inv.total - tax),
        money(tax),
        money(inv.total),
        money(inv.amount_paid),
        money(inv.amount_remaining),
        at(inv.status_transitions?.finalized_at) ?? at(inv.created),
        at(inv.status_transitions?.paid_at),
        at(inv.next_payment_attempt),
        readAt,
      ];
      await conn.query(
        `INSERT INTO platforminvoice (shopId, mode, stripeInvoiceId, number, status, billedTo, currency, subtotal, tax, total, amountPaid, amountDue, issuedAt, paidAt, nextAttemptAt, syncedAt)
         VALUES (${params.map(() => '?').join(', ')})
         ON DUPLICATE KEY UPDATE ${KEEP_NEWEST}`,
        params,
      );
    }
  }
}

// A slower, older answer from Stripe never overwrites a newer one. syncedAt comes last:
// MySQL assigns from left to right.
const KEEP_NEWEST = [
  'number',
  'status',
  'amountPaid',
  'amountDue',
  'paidAt',
  'nextAttemptAt',
  'syncedAt',
]
  .map((c) => `${c} = IF(VALUES(syncedAt) >= syncedAt, VALUES(${c}), ${c})`)
  .join(', ');

class RowChanged extends Error {}
