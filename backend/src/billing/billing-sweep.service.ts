import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { createLogger } from '../common/logging/logger';
import type { ShopsubscriptionRow } from '../db/types';
import { BillingAccessService } from './billing-access.service';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { BillingNoticesService } from './billing-notices.service';
import { BillingPricesService } from './billing-prices.service';
import { BillingService } from './billing.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingStripeService } from './billing-stripe.service';
import { BillingSyncService } from './billing-sync.service';
import { addDays, type BillingMode } from './billing-rules';

const logger = createLogger('BillingSweep');

// Time passing: trials end, grace runs out, reminders go out. Runs every hour and acts
// only on shops whose own row says 'trial', 'stripe' or 'comp' with an end date. A legacy
// shop, or a shop with no row, is not in the list at all.
@Injectable()
export class BillingSweepService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly access: BillingAccessService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly notices: BillingNoticesService,
    private readonly prices: BillingPricesService,
    private readonly billing: BillingService,
    private readonly settings: BillingSettingsService,
    private readonly stripe: BillingStripeService,
    private readonly syncer: BillingSyncService,
  ) {}

  @Cron('11 * * * *')
  async tick() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('billing-sweep', 1800, async () => {
      await this.run();
    });
  }

  @Cron('41 6 * * *')
  async daily() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('billing-usage-sweep', 1800, () =>
      this.usageNotices(),
    );
  }

  // `shopIds` narrows a run to those shops (tests).
  async run(now = new Date(), shopIds?: number[]) {
    if (!(await this.access.mode())) return;
    for (const row of await this.candidates(shopIds)) {
      // One shop's problem never stops the others.
      try {
        await this.shop(row, now);
      } catch (err) {
        logger.error('billing sweep failed for a shop', {
          shopId: row.shopId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private candidates(shopIds?: number[]) {
    if (shopIds && !shopIds.length) return Promise.resolve([]);
    return this.db.query<(ShopsubscriptionRow & RowDataPacket)[]>(
      `SELECT * FROM shopsubscription
        WHERE (source IN ('trial', 'stripe') OR (source = 'comp' AND trialEndsAt IS NOT NULL))
          ${shopIds ? `AND shopId IN (${shopIds.map(() => '?').join(', ')})` : ''}
        ORDER BY shopId`,
      shopIds ?? [],
    );
  }

  private async shop(row: ShopsubscriptionRow, now: Date) {
    const mode = await this.access.forShop(row.shopId);
    if (!mode) return;
    // Test subscriptions are ignored once the keys are live, and the other way round.
    if (row.source === 'stripe' && row.stripeMode !== mode) return;
    const current = (await this.step(mode, row, now)) ?? row;
    // Never remind somebody who has no way to pay.
    if (
      current.source === 'stripe' ||
      current.status === 'cancelled' ||
      (await this.prices.canPay(row.shopId))
    )
      await this.notices.sendDue(mode, current, now);
  }

  // At most one step per run. Returns the new row when something changed.
  private async step(
    mode: BillingMode,
    row: ShopsubscriptionRow,
    now: Date,
  ): Promise<ShopsubscriptionRow | null> {
    const s = await this.settings.get();
    const system = { type: 'system' as const };
    const move = async (
      patch: Parameters<BillingLifecycleService['apply']>[2],
      reason: string,
    ) => {
      const ok = await this.db.transaction((conn) =>
        this.lifecycle.apply(conn, row, patch, { reason, actor: system }, now),
      );
      return ok ? this.lifecycle.row(row.shopId) : null;
    };
    const over = (d: Date | null) => !!d && d.getTime() <= now.getTime();

    const free =
      (row.source === 'trial' && row.status === 'trialing') ||
      (row.source === 'comp' && row.status === 'active');
    if (free && over(row.trialEndsAt)) {
      if (row.cancelAtPeriodEnd)
        return move(
          {
            source: 'trial',
            status: 'cancelled',
            cancelledAt: now,
            cancelAtPeriodEnd: false,
          },
          'trial_cancelled',
        );
      // A shop we cannot take money from stays online for free.
      if (!(await this.prices.canPay(row.shopId))) return null;
      return move(
        {
          source: 'trial',
          status: 'past_due',
          pastDueSince: now,
          graceEndsAt: addDays(now, s.trialGraceDays),
        },
        'trial_ended',
      );
    }

    if (row.status === 'past_due' && !row.graceEndsAt)
      return move(
        {
          pastDueSince: row.pastDueSince ?? now,
          graceEndsAt: addDays(
            now,
            row.source === 'stripe' ? s.paymentGraceDays : s.trialGraceDays,
          ),
        },
        'grace_restarted',
      );

    if (row.status === 'past_due' && over(row.graceEndsAt)) {
      if (row.source === 'stripe') {
        // Ask Stripe once more. If it cannot be reached this throws, and nobody is
        // taken offline on a guess.
        const seen = await this.syncer.sync(mode, row.shopId, system, { now });
        const fresh = await this.lifecycle.row(row.shopId);
        if (
          seen.result === 'busy' ||
          !fresh ||
          fresh.status !== 'past_due' ||
          !over(fresh.graceEndsAt)
        )
          return fresh;
        row = fresh;
      } else if (!(await this.prices.canPay(row.shopId))) return null;
      return move({ status: 'suspended', suspendedSince: now }, 'grace_ended');
    }

    if (
      row.status === 'suspended' &&
      row.suspendedSince &&
      over(addDays(row.suspendedSince, s.cancelAfterDays))
    ) {
      if (row.source === 'trial')
        return move({ status: 'cancelled', cancelledAt: now }, 'never_paid');
      const seen = await this.syncer.sync(mode, row.shopId, system, { now });
      const fresh = await this.lifecycle.row(row.shopId);
      if (seen.result === 'busy' || fresh?.status !== 'suspended') return fresh;
      await this.cancelInStripe(mode, fresh.stripeSubscriptionId!);
      await this.syncer.sync(mode, row.shopId, system, { now });
      return this.lifecycle.row(row.shopId);
    }
    return null;
  }

  // Ends a subscription nobody paid for, and drops its unpaid invoices so Stripe stops
  // trying the card.
  async cancelInStripe(mode: BillingMode, subscriptionId: string) {
    const api = this.stripe.api(mode);
    const open = await api.invoices.list({
      subscription: subscriptionId,
      status: 'open',
      limit: 20,
    });
    await api.subscriptions.cancel(subscriptionId, {
      invoice_now: false,
      prorate: false,
    });
    for (const inv of open.data)
      if (inv.id) await api.invoices.voidInvoice(inv.id);
  }

  // One friendly email per level and month. Only messages: order creation never looks at
  // any of this.
  async usageNotices(now = new Date(), shopIds?: number[]) {
    if (!(await this.access.mode())) return;
    for (const row of await this.candidates(shopIds)) {
      try {
        if (row.status !== 'active' && row.status !== 'trialing') continue;
        if (!(await this.access.forShop(row.shopId))) continue;
        const u = await this.billing.getUsage(row.shopId, now);
        if (!u.level || !u.ceiling) continue;
        const sub = await this.billing.getSubscription(row.shopId);
        await this.notices.sendUsage(
          row.shopId,
          sub.plan!.name,
          u.periodKey,
          u.level,
          u.used,
          u.ceiling,
        );
      } catch (err) {
        logger.error('usage notice failed for a shop', {
          shopId: row.shopId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
}
