import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { BillingSettingsService } from './billing-settings.service';
import {
  FALLBACK_CURRENCY,
  isChargedCountry,
  quote,
  type Quote,
} from './billing-rules';

export interface PlanPriceView extends Quote {
  id: number;
  interval: string;
}
export interface PlanView {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
  orderGuide: number | null;
  features: { key: string; included: boolean }[];
  prices: PlanPriceView[];
}

// What a shop can buy, and what it would pay.
@Injectable()
export class BillingPricesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly settings: BillingSettingsService,
  ) {}

  // Billing country: the one the owner gave us, else the shop's own.
  async shopFacts(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.currency, s.countryCode, d.countryCode AS billingCountry,
              (SELECT c.currency FROM billingcustomer c WHERE c.shopId = s.id AND c.currency IS NOT NULL
                ORDER BY c.mode = 'live' DESC LIMIT 1) AS lockedCurrency
         FROM shop s LEFT JOIN billingdetails d ON d.shopId = s.id WHERE s.id = ?`,
      [shopId],
    );
    const r = rows[0];
    const country = (r?.billingCountry ?? r?.countryCode ?? null) as
      string | null;
    return {
      country,
      charged: isChargedCountry(country),
      shopCurrency: (r?.currency as string | null) ?? null,
      // A Stripe customer keeps the currency of its first invoice for good.
      lockedCurrency: (r?.lockedCurrency as string | null) ?? null,
    };
  }

  async currencyFor(shopId: number): Promise<string | null> {
    const f = await this.shopFacts(shopId);
    if (f.lockedCurrency) return f.lockedCurrency;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT pp.currency FROM planprice pp JOIN plan p ON p.id = pp.planId
        WHERE pp.active = 1 AND p.isSelectable = 1 AND p.status = 'active' AND p.kind = 'standard'`,
    );
    const have = rows.map((r) => r.currency as string);
    return (
      [f.shopCurrency, FALLBACK_CURRENCY].find(
        (c) => !!c && have.includes(c),
      ) ?? null
    );
  }

  // False for a country we do not charge yet, or while no price fits. Such a shop is
  // never reminded, limited or taken offline.
  async canPay(shopId: number): Promise<boolean> {
    return (
      (await this.shopFacts(shopId)).charged &&
      (await this.currencyFor(shopId)) !== null
    );
  }

  async quoteFor(planPriceId: number): Promise<Quote | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT amount, currency FROM planprice WHERE id = ?`,
      [planPriceId],
    );
    if (!rows[0]) return null;
    const { vatPercent } = await this.settings.get();
    return quote(
      Number(rows[0].amount),
      rows[0].currency as string,
      vatPercent,
    );
  }

  async plansFor(shopId: number): Promise<PlanView[]> {
    const currency = await this.currencyFor(shopId);
    if (!currency) return [];
    const [{ vatPercent }, rows, features] = await Promise.all([
      this.settings.get(),
      this.db.query<RowDataPacket[]>(
        `SELECT p.id, p.name, p.description, p.sortOrder, p.orderSoftCeiling,
                pp.id AS priceId, pp.billingInterval, pp.amount
           FROM plan p JOIN planprice pp ON pp.planId = p.id
          WHERE p.kind = 'standard' AND p.status = 'active' AND p.isSelectable = 1
            AND pp.active = 1 AND pp.currency = ?
          ORDER BY p.sortOrder, p.id, pp.billingInterval`,
        [currency],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT planId, featureKey, entitled FROM planfeature`,
      ),
    ]);
    const plans = new Map<number, PlanView>();
    for (const r of rows) {
      const id = r.id as number;
      if (!plans.has(id))
        plans.set(id, {
          id,
          name: r.name as string,
          description: r.description as string | null,
          sortOrder: r.sortOrder as number,
          orderGuide: r.orderSoftCeiling as number | null,
          features: OWNER_FEATURES.map((key) => ({
            key,
            included: Boolean(
              features.find((f) => f.planId === id && f.featureKey === key)
                ?.entitled ?? true,
            ),
          })),
          prices: [],
        });
      plans.get(id)!.prices.push({
        id: r.priceId as number,
        interval: r.billingInterval as string,
        ...quote(Number(r.amount), currency, vatPercent),
      });
    }
    return [...plans.values()];
  }

  // The price a shop may buy: on sale, in its currency. Anything else is "not found".
  async buyable(shopId: number, planPriceId: number) {
    for (const plan of await this.plansFor(shopId)) {
      const price = plan.prices.find((p) => p.id === planPriceId);
      if (price) return { plan, price };
    }
    return null;
  }
}

// Features an owner can switch on alone, so a plan may promise them. Things Requital
// turns on per shop (marketplaces, loyalty) are not promised on the plan page.
export const OWNER_FEATURES = [
  'notify_email',
  'low_stock_digest',
  'abandoned_cart_recovery',
  'customer_survey',
  'slider',
  'notify_customers_whatsapp',
] as const;
