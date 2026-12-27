import {
  Injectable,
  ServiceUnavailableException,
  ConflictException,
} from '@nestjs/common';
import Stripe from 'stripe';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { toMinorUnits } from '../common/currency-minor-units';
import { assertOutboundAllowed } from '../common/outbound-guard';
import { billingMode, billingSecretKey } from './billing-access.service';
import type { BillingMode } from './billing-rules';

// A fake Stripe on this machine (test/helpers/fake-billing-stripe.ts). Honoured only for
// a loopback address outside production, so nothing deployed can be pointed elsewhere.
export function fakeBillingStripe() {
  const raw = process.env.BILLING_FAKE_STRIPE_URL?.trim();
  if (!raw || process.env.NODE_ENV === 'production') return null;
  try {
    const u = new URL(raw);
    if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return null;
    return {
      host: u.hostname,
      port: Number(u.port) || 80,
      protocol: 'http' as const,
    };
  } catch {
    return null;
  }
}

type ObjectKind = 'product' | 'price' | 'tax_rate' | 'portal';

// Requital's own Stripe account. The shops' payment keys are never read here, and this
// key is never read by the shops' payment code (tools/check-billing-isolation.js).
@Injectable()
export class BillingStripeService {
  private client?: { key: string; stripe: Stripe };

  constructor(private readonly db: DatabaseService) {}

  // Callers pass the mode they were admitted with, so a key swapped half way through a
  // request can never mix test and live data.
  api(mode: BillingMode): Stripe {
    const key = billingSecretKey();
    if (!key || billingMode() !== mode) {
      throw new ServiceUnavailableException(
        'Payments are being set up. Please try again in a few minutes.',
      );
    }
    const fake = fakeBillingStripe();
    if (!fake) assertOutboundAllowed('stripe');
    if (this.client?.key !== key) {
      this.client = {
        key,
        stripe: new Stripe(key, {
          ...(fake ?? {}),
          timeout: 20_000,
          maxNetworkRetries: 2,
        }),
      };
    }
    return this.client.stripe;
  }

  // ---- things we create once in Stripe ----

  private async ensure(
    mode: BillingMode,
    kind: ObjectKind,
    refKey: string,
    create: (idempotencyKey: string) => Promise<string>,
  ): Promise<string> {
    const read = async () =>
      (
        await this.db.query<RowDataPacket[]>(
          `SELECT stripeId FROM billingstripeobject WHERE mode = ? AND kind = ? AND refKey = ?`,
          [mode, kind, refKey],
        )
      )[0]?.stripeId as string | undefined;
    const known = await read();
    if (known) return known;
    // The same idempotency key gives two simultaneous callers the same Stripe object.
    const id = await create(`requital:${mode}:${kind}:${refKey}`);
    await this.db.execute(
      `INSERT IGNORE INTO billingstripeobject (mode, kind, refKey, stripeId) VALUES (?, ?, ?, ?)`,
      [mode, kind, refKey, id],
    );
    return (await read()) ?? id;
  }

  // The Stripe price of one of our plan prices, made the first time it is needed. A price
  // never changes its amount: a new amount is a new planprice row.
  async priceId(mode: BillingMode, planPriceId: number): Promise<string> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT pp.id, pp.planId, pp.currency, pp.billingInterval, pp.amount, p.name
         FROM planprice pp JOIN plan p ON p.id = pp.planId WHERE pp.id = ?`,
      [planPriceId],
    );
    const p = rows[0];
    if (!p) throw new ConflictException('This price is no longer available.');
    const stripe = this.api(mode);
    return this.ensure(mode, 'price', String(planPriceId), async (key) => {
      const product = await this.ensure(
        mode,
        'product',
        String(p.planId),
        async (productKey) =>
          (
            await stripe.products.create(
              {
                name: `Requital ${p.name as string}`,
                metadata: { requitalPlanId: String(p.planId) },
              },
              { idempotencyKey: productKey },
            )
          ).id,
      );
      const price = await stripe.prices.create(
        {
          product,
          currency: (p.currency as string).toLowerCase(),
          unit_amount: toMinorUnits(Number(p.amount), p.currency as string),
          recurring: { interval: p.billingInterval as 'month' | 'year' },
          tax_behavior: 'exclusive',
          metadata: { requitalPlanPriceId: String(planPriceId) },
        },
        { idempotencyKey: key },
      );
      return price.id;
    });
  }

  taxRateId(mode: BillingMode, country: string, percent: number) {
    return this.ensure(
      mode,
      'tax_rate',
      `${country}:${percent.toFixed(2)}`,
      async (key) =>
        (
          await this.api(mode).taxRates.create(
            {
              display_name: 'VAT',
              percentage: percent,
              inclusive: false,
              country,
            },
            { idempotencyKey: key },
          )
        ).id,
    );
  }

  // Stripe's own pages may only change the card and list invoices: plans and cancelling
  // stay in Requital, so there is one place that decides them.
  portalId(mode: BillingMode) {
    return this.ensure(
      mode,
      'portal',
      'v1',
      async (key) =>
        (
          await this.api(mode).billingPortal.configurations.create(
            {
              features: {
                payment_method_update: { enabled: true },
                invoice_history: { enabled: true },
                customer_update: { enabled: false },
                subscription_cancel: { enabled: false },
                subscription_update: { enabled: false },
              },
            },
            { idempotencyKey: key },
          )
        ).id,
    );
  }

  // Our plan price for a Stripe price id, or null when we did not make it.
  async planPriceOf(mode: BillingMode, stripePriceId: string) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT pp.id, pp.planId, pp.currency, pp.billingInterval, pp.amount, p.sortOrder
         FROM billingstripeobject o
         JOIN planprice pp ON pp.id = CAST(o.refKey AS UNSIGNED)
         JOIN plan p ON p.id = pp.planId
        WHERE o.mode = ? AND o.kind = 'price' AND o.stripeId = ?`,
      [mode, stripePriceId],
    );
    const r = rows[0];
    return r
      ? {
          planPriceId: r.id as number,
          planId: r.planId as number,
          currency: r.currency as string,
          interval: r.billingInterval as string,
          amount: Number(r.amount),
          sortOrder: r.sortOrder as number,
        }
      : null;
  }
}
