import { ConflictException, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { createLogger } from '../common/logging/logger';
import { BillingAccessService } from './billing-access.service';
import { BillingStripeService } from './billing-stripe.service';
import { BillingSyncService } from './billing-sync.service';
import type { BillingMode } from './billing-rules';

const logger = createLogger('BillingCheck');

export interface BillingDifference {
  shopId: number | null;
  what: string;
  // True when our record was wrong and now matches Stripe.
  fixed: boolean;
}

const MAX_DIFFERENCES = 200;
const RUNNING = ['active', 'trialing', 'past_due', 'unpaid'];

// Once a day: does every paying shop here match Stripe, and does Stripe hold anything we
// do not know about. Our record is corrected; money is never moved by this check.
@Injectable()
export class BillingCheckService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly access: BillingAccessService,
    private readonly stripe: BillingStripeService,
    private readonly syncer: BillingSyncService,
  ) {}

  @Cron('23 2 * * *')
  async daily() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('billing-check', 3600, async () => {
      const mode = await this.access.mode();
      if (mode) await this.run(mode);
    });
  }

  async runNow() {
    const mode = await this.access.mode();
    if (!mode) throw new ConflictException('Billing is switched off.');
    let result: Awaited<ReturnType<BillingCheckService['run']>> | null = null;
    await this.scheduler.runLocked('billing-check', 3600, async () => {
      result = await this.run(mode);
    });
    if (!result) throw new ConflictException('A check is already running.');
    return result;
  }

  async run(mode: BillingMode, now = new Date()) {
    const started = await this.db.execute(
      `INSERT INTO billingcheck (mode, startedAt) VALUES (?, ?)`,
      [mode, now],
    );
    const id = started.insertId;
    const differences: BillingDifference[] = [];
    let checked = 0;
    let error: string | null = null;
    try {
      const known = await this.db.query<RowDataPacket[]>(
        `SELECT c.shopId, c.stripeCustomerId, ss.status, ss.source, ss.stripeMode, ss.planId, ss.planPriceId
           FROM billingcustomer c LEFT JOIN shopsubscription ss ON ss.shopId = c.shopId
          WHERE c.mode = ? ORDER BY c.shopId`,
        [mode],
      );
      for (const k of known) {
        const shopId = k.shopId as number;
        if (!(await this.access.forShop(shopId))) continue;
        checked += 1;
        const out = await this.syncer.sync(mode, shopId, { type: 'system' });
        if (out.result === 'changed')
          differences.push({
            shopId,
            fixed: true,
            what:
              out.before === out.after
                ? 'Dates or plan did not match Stripe.'
                : `We had "${out.before}", Stripe says "${out.after}".`,
          });
        if (out.extraSubscriptions)
          differences.push({
            shopId,
            fixed: false,
            what: `${out.extraSubscriptions} subscriptions are running in Stripe. The shop should have one.`,
          });
        if (
          out.result === 'unknown_price' ||
          out.result === 'legacy_not_agreed'
        )
          differences.push({
            shopId,
            fixed: false,
            what:
              out.result === 'unknown_price'
                ? 'The Stripe subscription uses a price that was not made here.'
                : 'Stripe has a subscription for a shop on the free legacy plan. The shop was not changed.',
          });
        if (
          out.result === 'no_subscription' &&
          k.source === 'stripe' &&
          k.stripeMode === mode &&
          k.status !== 'cancelled'
        )
          differences.push({
            shopId,
            fixed: false,
            what: 'We think this shop is paying, but Stripe has no subscription for it.',
          });
      }
      const customers = new Set(known.map((k) => k.stripeCustomerId as string));
      for await (const sub of this.stripe
        .api(mode)
        .subscriptions.list({ status: 'all', limit: 100 })) {
        const customer =
          typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
        if (RUNNING.includes(sub.status) && !customers.has(customer))
          differences.push({
            shopId: null,
            fixed: false,
            what: `Stripe subscription ${sub.id} belongs to no shop here.`,
          });
      }
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    }
    if (error || differences.some((d) => !d.fixed))
      logger.error('the daily billing check needs a person', {
        differences: differences.length,
        error,
      });
    const kept = differences.slice(0, MAX_DIFFERENCES);
    await this.db.execute(
      `UPDATE billingcheck SET finishedAt = ?, checked = ?, differences = ?, error = ? WHERE id = ?`,
      [new Date(), checked, JSON.stringify(kept), error, id],
    );
    return { checked, differences: kept, error };
  }
}
