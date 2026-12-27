import { BadRequestException, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import {
  BillingAccessService,
  billingMode,
  billingWebhookSecret,
} from './billing-access.service';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { BillingNoticesService } from './billing-notices.service';
import { BillingSyncService } from './billing-sync.service';

const logger = createLogger('BillingWebhook');

// The messages to choose in Stripe's webhook settings (docs/reference/billing.md).
export const BILLING_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.pending_update_expired',
  'invoice.finalized',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.payment_action_required',
  'invoice.voided',
  'invoice.marked_uncollectible',
] as const;

// A message from Stripe is only a knock on the door. It is checked, matched to a shop
// through OUR customer list, and then Stripe is asked for the truth (BillingSyncService).
@Injectable()
export class BillingWebhookService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: BillingAccessService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly notices: BillingNoticesService,
    private readonly syncer: BillingSyncService,
  ) {}

  async handle(
    raw: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ received: true; result: string }> {
    const secret = billingWebhookSecret();
    const mode = billingMode();
    let event: Stripe.Event;
    try {
      if (!raw || !signature || !secret || !mode) throw new Error('not set up');
      event = Stripe.webhooks.constructEvent(raw, signature, secret);
    } catch {
      throw new BadRequestException('Invalid signature');
    }
    const done = (result: string) => ({ received: true as const, result });
    if (event.livemode !== (mode === 'live')) return done('other_mode');
    if (!(BILLING_EVENTS as readonly string[]).includes(event.type))
      return done('ignored');
    const seen = await this.db.query<RowDataPacket[]>(
      `SELECT result FROM billingwebhookevent WHERE stripeEventId = ?`,
      [event.id],
    );
    if (seen[0]) return done('duplicate_event');
    const object = event.data.object as { customer?: string | { id: string } };
    const customerId =
      typeof object.customer === 'string'
        ? object.customer
        : object.customer?.id;
    const shops = customerId
      ? await this.db.query<RowDataPacket[]>(
          `SELECT shopId FROM billingcustomer WHERE stripeCustomerId = ? AND mode = ?`,
          [customerId, mode],
        )
      : [];
    const shopId = shops[0]?.shopId as number | undefined;
    if (shopId === undefined) {
      logger.error(
        'Stripe billing message for a customer Requital does not know',
        {
          eventId: event.id,
          type: event.type,
        },
      );
      await this.remember(event, mode, null, 'unmatched');
      return done('unmatched');
    }
    // Switched off: nothing calls Stripe. The daily check catches up once it is on.
    if (!(await this.access.forShop(shopId))) {
      await this.remember(event, mode, shopId, 'switched_off');
      return done('switched_off');
    }
    // An error here answers 500 on purpose: nothing was stored, and Stripe sends it again.
    const out = await this.syncer.sync(
      mode,
      shopId,
      { type: 'stripe', eventId: event.id },
      { event: { id: event.id, type: event.type } },
    );
    if (out.result === 'busy') throw new Error('billing row kept changing');
    if (out.result === 'changed') {
      const row = await this.lifecycle.row(shopId);
      if (row) {
        await this.notices.sendDue(mode, row).catch((err: unknown) =>
          logger.warn('notice after a Stripe message failed', {
            shopId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }
    return done(out.result);
  }

  private async remember(
    event: Stripe.Event,
    mode: string,
    shopId: number | null,
    result: string,
  ) {
    await this.db.execute(
      `INSERT IGNORE INTO billingwebhookevent (stripeEventId, type, mode, shopId, result) VALUES (?, ?, ?, ?, ?)`,
      [event.id, event.type, mode, shopId, result],
    );
  }
}
