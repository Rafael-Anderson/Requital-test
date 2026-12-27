import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type Stripe from 'stripe';
import type { RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../audit-log/audit-log.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { toMinorUnits } from '../common/currency-minor-units';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import type { ShopsubscriptionRow } from '../db/types';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { BillingAccessService } from './billing-access.service';
import {
  BillingLifecycleService,
  type SubscriptionPatch,
} from './billing-lifecycle.service';
import { BillingNoticesService, planPageUrl } from './billing-notices.service';
import { BillingPricesService } from './billing-prices.service';
import { BillingService } from './billing.service';
import { BillingStripeService } from './billing-stripe.service';
import { BillingSweepService } from './billing-sweep.service';
import { BillingSyncService } from './billing-sync.service';
import { BillingSettingsService } from './billing-settings.service';
import type { BillingDetailsDto, ConfirmChangeDto } from './dto/billing.dto';
import {
  KEEP_DATA_DAYS,
  addDays,
  changeStarts,
  fromMinor,
  isChargedCountry,
  usageShare,
  type BillingMode,
} from './billing-rules';

const logger = createLogger('BillingOwner');

const later = (code: string, message: string) =>
  new ConflictException({ statusCode: 409, code, message });

// Everything the owner of a shop can do with their own plan. Every method takes the
// signed-in user; no shop, customer, invoice or price id from the request is believed.
@Injectable()
export class BillingOwnerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: BillingAccessService,
    private readonly audit: AuditLogService,
    private readonly billing: BillingService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly notices: BillingNoticesService,
    private readonly prices: BillingPricesService,
    private readonly settings: BillingSettingsService,
    private readonly stripe: BillingStripeService,
    private readonly sweep: BillingSweepService,
    private readonly syncer: BillingSyncService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  // ---- reading ----

  // For the admin shell on every page: is billing visible here, and is there something
  // to say. Two small reads, and nothing at all for a legacy shop.
  async banner(ctx: TenantContext) {
    const mode = await this.access.forShop(ctx.shopId);
    if (!mode) return { open: false as const };
    const row = await this.lifecycle.row(ctx.shopId);
    const quiet = { open: true as const, message: null };
    if (!row || row.source === 'legacy') return quiet;
    if (row.source === 'stripe' && row.stripeMode !== mode) return quiet;
    if (row.status === 'past_due' && (await this.canPay(row)))
      return {
        open: true as const,
        message: {
          kind: row.source === 'trial' ? 'trial_over' : 'payment_failed',
          date: row.graceEndsAt,
        },
      };
    if (
      row.trialEndsAt &&
      (row.status === 'trialing' || row.source === 'comp') &&
      !row.cancelAtPeriodEnd &&
      row.trialEndsAt > new Date() &&
      row.trialEndsAt < addDays(new Date(), 14) &&
      (await this.canPay(row))
    )
      return {
        open: true as const,
        message: { kind: 'trial', date: row.trialEndsAt },
      };
    if (row.cancelAtPeriodEnd)
      return {
        open: true as const,
        message: {
          kind: 'ending',
          date: row.trialEndsAt ?? row.currentPeriodEnd,
        },
      };
    const usage = await this.billing.getUsage(ctx.shopId);
    if (usage.level)
      return {
        open: true as const,
        message: {
          kind: 'usage',
          date: null,
          level: usage.level,
          used: usage.used,
          guide: usage.ceiling,
        },
      };
    return quiet;
  }

  private async canPay(row: ShopsubscriptionRow) {
    return row.source === 'stripe' || (await this.prices.canPay(row.shopId));
  }

  async overview(ctx: TenantContext) {
    const mode = await this.access.require(ctx.shopId);
    const [row, plans, details, usage, invoices, facts, settings] =
      await Promise.all([
        this.lifecycle.row(ctx.shopId),
        this.prices.plansFor(ctx.shopId),
        this.details(ctx.shopId),
        this.billing.getUsage(ctx.shopId),
        this.invoices(ctx.shopId, mode),
        this.prices.shopFacts(ctx.shopId),
        this.settings.get(),
      ]);
    const planNames = new Map(
      (await this.db.query<RowDataPacket[]>(`SELECT id, name FROM plan`)).map(
        (p) => [p.id as number, p.name as string],
      ),
    );
    const stripe = row?.source === 'stripe' && row.stripeMode === mode;
    const [price, pendingPrice] = await Promise.all([
      stripe && row.planPriceId ? this.prices.quoteFor(row.planPriceId) : null,
      row?.pendingPlanPriceId
        ? this.prices.quoteFor(row.pendingPlanPriceId)
        : null,
    ]);
    const kind = !row || row.source === 'legacy' ? 'legacy' : row.source;
    return {
      testMode: mode === 'test',
      canManage: this.mayManage(ctx),
      kind,
      status: row?.status ?? 'active',
      plan:
        kind === 'legacy' || !row
          ? null
          : { id: row.planId, name: planNames.get(row.planId) ?? '' },
      interval: stripe ? row.billingInterval : null,
      planPriceId: stripe ? row.planPriceId : null,
      price,
      // The next payment, or null when none is coming.
      nextPayment:
        stripe && row.status === 'active' && !row.cancelAtPeriodEnd
          ? { date: row.currentPeriodEnd, ...(pendingPrice ?? price) }
          : null,
      pending:
        row?.pendingPlanId && row.pendingPlanPriceId
          ? {
              plan: planNames.get(row.pendingPlanId) ?? '',
              date: row.currentPeriodEnd,
              price: pendingPrice,
            }
          : null,
      trialEndsAt: row?.trialEndsAt ?? null,
      endsAt: row?.cancelAtPeriodEnd
        ? (row.trialEndsAt ?? row.currentPeriodEnd)
        : null,
      offlineAt: row?.status === 'past_due' ? row.graceEndsAt : null,
      cancelledAt: row?.cancelledAt ?? null,
      dataKeptUntil: row?.cancelledAt
        ? addDays(row.cancelledAt, KEEP_DATA_DAYS)
        : null,
      // Two different reasons to have nothing to buy.
      countryCharged: facts.charged,
      canPay: facts.charged && plans.length > 0,
      vatPercent: settings.vatPercent,
      plans,
      details,
      usage: {
        period: usage.periodKey,
        used: usage.used,
        guide: kind === 'legacy' ? null : usage.ceiling,
        percent:
          kind === 'legacy' ? null : usageShare(usage.used, usage.ceiling),
      },
      invoices,
    };
  }

  private async details(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.name, s.trn, s.countryCode AS shopCountry, d.*,
              (SELECT u.email FROM user u WHERE u.shopId = s.id AND u.role = 'admin' AND u.email IS NOT NULL
                ORDER BY u.isOwner DESC, u.id ASC LIMIT 1) AS ownerEmail
         FROM shop s LEFT JOIN billingdetails d ON d.shopId = s.id WHERE s.id = ?`,
      [shopId],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException('Shop not found');
    const saved = r.shopId != null;
    const s = (v: unknown) => (v as string | null) ?? '';
    return {
      saved,
      legalName: saved ? s(r.legalName) : s(r.name),
      email: saved ? s(r.email) : s(r.ownerEmail),
      extraEmail: s(r.extraEmail),
      countryCode: s(saved ? r.countryCode : r.shopCountry),
      city: s(r.city),
      address: s(r.address),
      taxId: saved ? s(r.taxId) : s(r.trn),
    };
  }

  private async invoices(shopId: number, mode: BillingMode) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, number, status, currency, total, amountDue, issuedAt FROM platforminvoice
        WHERE shopId = ? AND mode = ? AND status <> 'void' ORDER BY issuedAt DESC, id DESC LIMIT 24`,
      [shopId, mode],
    );
    return rows.map((r) => ({
      id: r.id as number,
      number: r.number as string | null,
      paid: r.status === 'paid',
      currency: r.currency as string,
      total: Number(r.total),
      amountDue: Number(r.amountDue),
      issuedAt: r.issuedAt as Date,
    }));
  }

  async card(ctx: TenantContext) {
    const mode = await this.access.require(ctx.shopId);
    const customer = await this.syncer.customer(ctx.shopId, mode);
    if (!customer) return { card: null };
    const pm = await this.defaultCard(
      mode,
      customer.stripeCustomerId,
      ctx.shopId,
    );
    return {
      card: pm?.card
        ? {
            brand: pm.card.brand,
            last4: pm.card.last4,
            expMonth: pm.card.exp_month,
            expYear: pm.card.exp_year,
          }
        : null,
    };
  }

  private async defaultCard(
    mode: BillingMode,
    customerId: string,
    shopId: number,
  ): Promise<Stripe.PaymentMethod | null> {
    const api = this.stripe.api(mode);
    const row = await this.lifecycle.row(shopId);
    const customer = await api.customers.retrieve(customerId, {
      expand: ['invoice_settings.default_payment_method'],
    });
    const own =
      !('deleted' in customer && customer.deleted) &&
      customer.invoice_settings.default_payment_method;
    if (own && typeof own !== 'string') return own;
    if (row?.stripeMode !== mode || !row.stripeSubscriptionId) return null;
    const sub = await api.subscriptions.retrieve(row.stripeSubscriptionId, {
      expand: ['default_payment_method'],
    });
    const pm = sub.default_payment_method;
    return pm && typeof pm !== 'string' ? pm : null;
  }

  // ---- changing ----

  private mayManage(ctx: TenantContext) {
    return !!ctx.isOwner && ctx.impersonatedByPlatformAdminId === undefined;
  }

  // Only the owner may start, change or end a plan. Staff who sign in "as" the shop from
  // Requital never can.
  private assertOwner(ctx: TenantContext) {
    if (!this.mayManage(ctx))
      throw new ForbiddenException(
        'Only the owner of this shop can change the plan.',
      );
  }

  // Any admin may settle a bill that is already there.
  private assertPayer(ctx: TenantContext) {
    if (ctx.impersonatedByPlatformAdminId !== undefined)
      throw new ForbiddenException('Requital staff cannot pay for a shop.');
  }

  async saveDetails(ctx: TenantContext, dto: BillingDetailsDto) {
    this.assertOwner(ctx);
    const mode = await this.access.require(ctx.shopId);
    const before = await this.details(ctx.shopId);
    if (dto.countryCode === 'AE' && dto.taxId && !/^\d{15}$/.test(dto.taxId))
      throw fieldError('taxId', 'A UAE tax number (TRN) has 15 digits.');
    const customer = await this.syncer.customer(ctx.shopId, mode);
    if (
      customer?.currency &&
      isChargedCountry(before.countryCode) &&
      !isChargedCountry(dto.countryCode)
    )
      throw fieldError(
        'countryCode',
        'Contact Requital support to move a paid plan to another country.',
      );
    if (before.saved && (await this.twoFactor.isEnrolled(ctx.userId))) {
      if (!dto.code)
        throw new BadRequestException({
          statusCode: 400,
          code: 'two_factor_code_needed',
          message: 'Enter a code from your authenticator app.',
          fieldErrors: { code: 'Enter a code from your authenticator app.' },
        });
      await this.checkCode(ctx.userId, dto.code);
    }
    const v = (s: string | undefined) => s?.trim() || null;
    await this.db.execute(
      `REPLACE INTO billingdetails (shopId, legalName, email, extraEmail, countryCode, city, address, taxId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ctx.shopId,
        dto.legalName.trim(),
        dto.email.trim(),
        v(dto.extraEmail),
        dto.countryCode,
        v(dto.city),
        v(dto.address),
        v(dto.taxId),
      ],
    );
    if (customer)
      await this.pushDetails(mode, customer.stripeCustomerId, ctx.shopId);
    await this.audit.logCtx(ctx, {
      action: 'billing.details_saved',
      entityType: 'billing',
    });
    return this.details(ctx.shopId);
  }

  private async checkCode(userId: number, code: string) {
    try {
      await this.twoFactor.verifyLoginCode(userId, code);
    } catch (err) {
      // Never a 401 here: the admin would think the session is over.
      const message =
        err instanceof HttpException && err.getStatus() !== 401
          ? err.message
          : 'That code is not right. Try the newest one.';
      throw fieldError('code', message);
    }
  }

  private async pushDetails(
    mode: BillingMode,
    customerId: string,
    shopId: number,
  ) {
    const d = await this.details(shopId);
    const api = this.stripe.api(mode);
    await api.customers.update(customerId, customerFields(d));
    const have = await api.customers.listTaxIds(customerId, { limit: 10 });
    const want = d.countryCode === 'AE' && d.taxId ? d.taxId : null;
    if (want && have.data.some((t) => t.value === want)) return;
    if (want)
      await api.customers.createTaxId(customerId, {
        type: 'ae_trn',
        value: want,
      });
    for (const t of have.data)
      await api.customers.deleteTaxId(customerId, t.id);
  }

  private async ensureCustomer(mode: BillingMode, shopId: number) {
    const known = await this.syncer.customer(shopId, mode);
    if (known) return known;
    const d = await this.details(shopId);
    const created = await this.stripe.api(mode).customers.create(
      {
        ...customerFields(d),
        metadata: { requitalShopId: String(shopId) },
        ...(d.countryCode === 'AE' && d.taxId
          ? { tax_id_data: [{ type: 'ae_trn' as const, value: d.taxId }] }
          : {}),
      },
      { idempotencyKey: `requital:${mode}:customer:${shopId}` },
    );
    try {
      await this.db.execute(
        `INSERT INTO billingcustomer (shopId, mode, stripeCustomerId) VALUES (?, ?, ?)`,
        [shopId, mode, created.id],
      );
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
    return (await this.syncer.customer(shopId, mode))!;
  }

  // First payment, or coming back after leaving. Opens Stripe's own payment page.
  async checkout(ctx: TenantContext, planPriceId: number, leaving: boolean) {
    this.assertOwner(ctx);
    const mode = await this.access.require(ctx.shopId);
    const row = await this.lifecycle.row(ctx.shopId);
    if (
      row?.source === 'stripe' &&
      row.stripeMode === mode &&
      row.status !== 'cancelled'
    )
      throw later(
        'already_paying',
        'You already have a plan. Reload this page.',
      );
    const details = await this.details(ctx.shopId);
    if (!details.saved)
      throw later('details_needed', 'Fill in your billing details first.');
    if (!isChargedCountry(details.countryCode))
      throw later(
        'country_not_open',
        'We cannot take payments from your country yet. Your shop stays open for free.',
      );
    const buy = await this.prices.buyable(ctx.shopId, planPriceId);
    if (!buy) throw new NotFoundException('This plan is no longer on sale.');
    const legacy = !row || row.source === 'legacy';
    if (legacy && !leaving)
      throw new BadRequestException({
        statusCode: 400,
        code: 'leaving_legacy',
        message:
          'Confirm that you want to give up your free plan. You cannot go back to it.',
      });

    const customer = await this.ensureCustomer(mode, ctx.shopId);
    const api = this.stripe.api(mode);
    // One open payment page at a time, so nobody can pay for two plans.
    if (customer.checkoutSessionId) {
      const old = await api.checkout.sessions.retrieve(
        customer.checkoutSessionId,
      );
      if (old.status === 'complete') {
        const seen = await this.syncer.sync(mode, ctx.shopId, {
          type: 'merchant',
          id: ctx.userId,
        });
        if (seen.result === 'changed')
          throw later(
            'already_paying',
            'Your payment went through. Reload this page.',
          );
      }
      if (old.status === 'open') await api.checkout.sessions.expire(old.id);
    }
    const { vatPercent } = await this.settings.get();
    const [price, taxRate] = await Promise.all([
      this.stripe.priceId(mode, planPriceId),
      vatPercent > 0
        ? this.stripe.taxRateId(mode, details.countryCode, vatPercent)
        : null,
    ]);
    const session = await api.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.stripeCustomerId,
      line_items: [{ price, quantity: 1 }],
      payment_method_types: ['card'],
      subscription_data: {
        metadata: { requitalShopId: String(ctx.shopId) },
        ...(taxRate ? { default_tax_rates: [taxRate] } : {}),
      },
      success_url: planPageUrl('?paid=1'),
      cancel_url: planPageUrl(),
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    });
    const claimed = await this.db.execute(
      `UPDATE billingcustomer SET checkoutSessionId = ?, leavingLegacyAt = IF(?, ?, leavingLegacyAt), leavingLegacyBy = IF(?, ?, leavingLegacyBy)
        WHERE shopId = ? AND mode = ? AND checkoutSessionId <=> ?`,
      [
        session.id,
        legacy,
        new Date(),
        legacy,
        ctx.userId,
        ctx.shopId,
        mode,
        customer.checkoutSessionId,
      ],
    );
    if (!claimed.affectedRows) {
      await api.checkout.sessions.expire(session.id);
      throw later(
        'try_again',
        'A payment page was opened just now. Try again.',
      );
    }
    await this.audit.logCtx(ctx, {
      action: 'billing.checkout_opened',
      entityType: 'billing',
      metadata: {
        plan: buy.plan.name,
        interval: buy.price.interval,
        total: buy.price.total,
        currency: buy.price.currency,
      },
    });
    return { url: session.url! };
  }

  // The owner's running Stripe subscription, freshly compared with Stripe.
  private async running(ctx: TenantContext) {
    const mode = await this.access.require(ctx.shopId);
    await this.syncer.sync(mode, ctx.shopId, {
      type: 'merchant',
      id: ctx.userId,
    });
    const row = await this.lifecycle.row(ctx.shopId);
    if (
      row?.source !== 'stripe' ||
      row.stripeMode !== mode ||
      !row.stripeSubscriptionId ||
      row.status === 'cancelled'
    )
      throw later('no_plan', 'You do not have a paid plan.');
    return { mode, row, subId: row.stripeSubscriptionId };
  }

  private async plannedChange(ctx: TenantContext, planPriceId: number) {
    this.assertOwner(ctx);
    const { mode, row, subId } = await this.running(ctx);
    if (row.status !== 'active')
      throw later('pay_first', 'Pay the open invoice before you change plan.');
    if (row.cancelAtPeriodEnd)
      throw later('cancelling', 'Keep your plan first, then change it.');
    const buy = await this.prices.buyable(ctx.shopId, planPriceId);
    if (!buy) throw new NotFoundException('This plan is no longer on sale.');
    if (planPriceId === row.planPriceId)
      throw later('same_plan', 'This is already your plan.');
    const current = await this.db.query<RowDataPacket[]>(
      `SELECT id, sortOrder, name FROM plan WHERE id = ?`,
      [row.planId],
    );
    const starts = changeStarts(
      {
        planId: row.planId,
        sortOrder: current[0].sortOrder as number,
        interval: row.billingInterval ?? 'month',
      },
      {
        planId: buy.plan.id,
        sortOrder: buy.plan.sortOrder,
        interval: buy.price.interval,
      },
    );
    return { mode, row, subId, buy, starts };
  }

  private async previewNow(
    mode: BillingMode,
    subId: string,
    price: string,
    prorationDate: number,
  ) {
    const api = this.stripe.api(mode);
    const sub = await api.subscriptions.retrieve(subId);
    const itemId = sub.items.data[0].id;
    const inv = await api.invoices.createPreview({
      subscription: subId,
      subscription_details: {
        items: [{ id: itemId, price }],
        proration_behavior: 'always_invoice',
        proration_date: prorationDate,
      },
    });
    const cur = inv.currency.toUpperCase();
    const tax = (inv.total_taxes ?? []).reduce((n, t) => n + t.amount, 0);
    return {
      itemId,
      schedule: sub.schedule,
      dueNow: {
        currency: cur,
        subtotal: fromMinor(inv.total - tax, cur),
        tax: fromMinor(tax, cur),
        total: fromMinor(inv.amount_due, cur),
      },
    };
  }

  // Exactly what will be charged and when, before the owner confirms.
  async preview(ctx: TenantContext, planPriceId: number) {
    const { mode, row, subId, buy, starts } = await this.plannedChange(
      ctx,
      planPriceId,
    );
    const mine = (await this.prices.plansFor(ctx.shopId)).find(
      (p) => p.id === row.planId,
    );
    const losing = buy.plan.features
      .filter(
        (f) =>
          !f.included &&
          (mine?.features.find((m) => m.key === f.key)?.included ?? true),
      )
      .map((f) => f.key);
    const base = {
      plan: buy.plan.name,
      interval: buy.price.interval,
      price: buy.price,
      losing,
    };
    if (starts === 'period_end')
      return { ...base, starts, date: row.currentPeriodEnd, dueNow: null };
    const prorationDate = Math.floor(Date.now() / 1000);
    const { dueNow } = await this.previewNow(
      mode,
      subId,
      await this.stripe.priceId(mode, planPriceId),
      prorationDate,
    );
    // A new interval starts a new period today; the same interval keeps its date.
    const next =
      buy.price.interval === row.billingInterval
        ? row.currentPeriodEnd
        : addInterval(new Date(), buy.price.interval);
    return {
      ...base,
      starts,
      date: new Date(),
      dueNow,
      prorationDate,
      nextDate: next,
    };
  }

  async change(ctx: TenantContext, dto: ConfirmChangeDto) {
    const { mode, row, subId, buy, starts } = await this.plannedChange(
      ctx,
      dto.planPriceId,
    );
    const api = this.stripe.api(mode);
    const price = await this.stripe.priceId(mode, dto.planPriceId);
    const actor = { type: 'merchant' as const, id: ctx.userId };
    const log = () =>
      this.audit.logCtx(ctx, {
        action: 'billing.plan_changed',
        entityType: 'billing',
        metadata: { plan: buy.plan.name, interval: buy.price.interval, starts },
      });
    if (starts === 'now') {
      if (!dto.prorationDate || dto.expectedTotal === undefined)
        throw new BadRequestException('Look at the amount before you confirm.');
      const age = Date.now() / 1000 - dto.prorationDate;
      if (age > 1800 || age < -60)
        throw later('look_again', 'The amount has changed. Check it again.');
      const now = await this.previewNow(mode, subId, price, dto.prorationDate);
      if (
        toMinorUnits(now.dueNow.total, now.dueNow.currency) !==
        toMinorUnits(dto.expectedTotal, now.dueNow.currency)
      )
        throw later('look_again', 'The amount has changed. Check it again.');
      if (row.stripeScheduleId)
        await api.subscriptionSchedules.release(row.stripeScheduleId);
      let sub: Stripe.Subscription;
      try {
        // The new plan starts only when it is paid. If the card fails, the old plan
        // stays and the invoice waits for the owner.
        sub = await api.subscriptions.update(
          subId,
          {
            items: [{ id: now.itemId, price }],
            proration_behavior: 'always_invoice',
            proration_date: dto.prorationDate,
            payment_behavior: 'pending_if_incomplete',
            expand: ['latest_invoice'],
          },
          {
            idempotencyKey: `requital:change:${subId}:${row.version}:${dto.planPriceId}:${dto.prorationDate}`,
          },
        );
      } catch (err) {
        throw stripeRefused(err);
      }
      await this.syncer.sync(mode, ctx.shopId, actor);
      const inv = sub.latest_invoice;
      if (sub.pending_update && inv && typeof inv !== 'string') {
        return { result: 'pay' as const, url: inv.hosted_invoice_url };
      }
      await log();
      return { result: 'done' as const };
    }

    // Later: Stripe itself switches the price on the renewal day.
    const schedule = row.stripeScheduleId
      ? await api.subscriptionSchedules.retrieve(row.stripeScheduleId)
      : await api.subscriptionSchedules.create({ from_subscription: subId });
    const phase =
      schedule.phases.find(
        (p) => p.start_date === schedule.current_phase?.start_date,
      ) ?? schedule.phases[0];
    const taxRates = (phase.default_tax_rates ?? []).map((t) =>
      typeof t === 'string' ? t : t.id,
    );
    await api.subscriptionSchedules.update(schedule.id, {
      end_behavior: 'release',
      proration_behavior: 'none',
      phases: [
        {
          items: phase.items.map((i) => ({
            price: typeof i.price === 'string' ? i.price : i.price.id,
            quantity: i.quantity ?? 1,
          })),
          start_date: phase.start_date,
          end_date: phase.end_date,
          default_tax_rates: taxRates,
          proration_behavior: 'none',
        },
        {
          items: [{ price, quantity: 1 }],
          duration: {
            interval: buy.price.interval as 'month' | 'year',
            interval_count: 1,
          },
          default_tax_rates: taxRates,
          proration_behavior: 'none',
        },
      ],
    });
    await this.patch(
      ctx,
      {
        pendingPlanId: buy.plan.id,
        pendingPlanPriceId: dto.planPriceId,
        stripeScheduleId: schedule.id,
      },
      'change_scheduled',
    );
    await log();
    return { result: 'done' as const };
  }

  // Our own note beside Stripe's truth, retried when a message from Stripe lands between.
  private async patch(
    ctx: TenantContext,
    patch: SubscriptionPatch,
    reason: string,
  ) {
    for (let i = 0; i < 4; i += 1) {
      const row = await this.lifecycle.row(ctx.shopId);
      if (!row) break;
      const ok = await this.db.transaction((conn) =>
        this.lifecycle.apply(conn, row, patch, {
          reason,
          actor: { type: 'merchant', id: ctx.userId },
        }),
      );
      if (ok) return;
    }
    throw later('try_again', 'Something else changed just now. Try again.');
  }

  async undoChange(ctx: TenantContext) {
    this.assertOwner(ctx);
    const { mode, row } = await this.running(ctx);
    if (!row.stripeScheduleId || !row.pendingPlanId)
      throw later('nothing_to_undo', 'There is no change to undo.');
    await this.stripe
      .api(mode)
      .subscriptionSchedules.release(row.stripeScheduleId);
    await this.patch(
      ctx,
      { pendingPlanId: null, pendingPlanPriceId: null, stripeScheduleId: null },
      'change_undone',
    );
    return { result: 'done' as const };
  }

  async cancel(ctx: TenantContext, why: string | undefined) {
    this.assertOwner(ctx);
    const mode = await this.access.require(ctx.shopId);
    let row = await this.lifecycle.row(ctx.shopId);
    if (!row || row.source === 'legacy' || row.source === 'comp')
      throw later(
        'nothing_to_cancel',
        'Your plan is free. There is nothing to cancel.',
      );
    const log = () =>
      this.audit.logCtx(ctx, {
        action: 'billing.cancelled',
        entityType: 'billing',
        metadata: why ? { reason: why } : undefined,
      });
    const done = { result: 'done' as const };
    if (row.source === 'trial') {
      if (row.status === 'cancelled' || row.cancelAtPeriodEnd) return done;
      await this.patch(
        ctx,
        row.status === 'trialing'
          ? { cancelAtPeriodEnd: true }
          : { status: 'cancelled', cancelledAt: new Date() },
        'cancel_scheduled',
      );
      await log();
      return done;
    }
    const live = await this.running(ctx);
    row = live.row;
    const api = this.stripe.api(mode);
    if (row.cancelAtPeriodEnd) return done;
    if (row.stripeScheduleId)
      await api.subscriptionSchedules.release(row.stripeScheduleId);
    // Paid: runs to the end of the paid time. Unpaid: ends now, and the open bill goes.
    if (row.status === 'active')
      await api.subscriptions.update(live.subId, {
        cancel_at_period_end: true,
        ...(why ? { cancellation_details: { comment: why } } : {}),
      });
    else await this.sweep.cancelInStripe(mode, live.subId);
    await this.syncer.sync(mode, ctx.shopId, {
      type: 'merchant',
      id: ctx.userId,
    });
    await log();
    return done;
  }

  async undoCancel(ctx: TenantContext) {
    this.assertOwner(ctx);
    const mode = await this.access.require(ctx.shopId);
    const row = await this.lifecycle.row(ctx.shopId);
    if (!row?.cancelAtPeriodEnd)
      throw later('nothing_to_undo', 'Your plan is not ending.');
    if (row.source === 'trial')
      await this.patch(ctx, { cancelAtPeriodEnd: false }, 'cancel_undone');
    else {
      const { subId } = await this.running(ctx);
      await this.stripe
        .api(mode)
        .subscriptions.update(subId, { cancel_at_period_end: false });
      await this.syncer.sync(mode, ctx.shopId, {
        type: 'merchant',
        id: ctx.userId,
      });
    }
    await this.audit.logCtx(ctx, {
      action: 'billing.cancel_undone',
      entityType: 'billing',
    });
    return { result: 'done' as const };
  }

  // ---- paying and papers ----

  // Stripe's page for the unpaid invoice (it also takes another card).
  async payLink(ctx: TenantContext) {
    this.assertPayer(ctx);
    const { mode, subId, row } = await this.running(ctx);
    const open = await this.stripe.api(mode).invoices.list({
      subscription: subId,
      status: 'open',
      limit: 1,
    });
    const url = open.data[0]?.hosted_invoice_url;
    if (url) return { url };
    throw row.status === 'active'
      ? later('nothing_due', 'Everything is paid.')
      : later(
          'no_open_invoice',
          'We could not find the open invoice. Contact Requital support.',
        );
  }

  async cardLink(ctx: TenantContext) {
    this.assertOwner(ctx);
    const mode = await this.access.require(ctx.shopId);
    const customer = await this.syncer.customer(ctx.shopId, mode);
    if (!customer) throw later('no_plan', 'You do not have a paid plan.');
    const api = this.stripe.api(mode);
    // The page below changes the customer's card. A card kept on the subscription itself
    // (Checkout puts it there) would win over it, so move it to the customer first.
    const row = await this.lifecycle.row(ctx.shopId);
    if (
      row?.stripeMode === mode &&
      row.stripeSubscriptionId &&
      row.status !== 'cancelled'
    ) {
      const sub = await api.subscriptions.retrieve(row.stripeSubscriptionId);
      const own = sub.default_payment_method;
      if (own) {
        const pm = typeof own === 'string' ? own : own.id;
        await api.customers.update(customer.stripeCustomerId, {
          invoice_settings: { default_payment_method: pm },
        });
        await api.subscriptions.update(sub.id, { default_payment_method: '' });
      }
    }
    const session = await api.billingPortal.sessions.create({
      customer: customer.stripeCustomerId,
      configuration: await this.stripe.portalId(mode),
      return_url: planPageUrl(),
      flow_data: {
        type: 'payment_method_update',
        after_completion: {
          type: 'redirect',
          redirect: { return_url: planPageUrl('?card=1') },
        },
      },
    });
    return { url: session.url };
  }

  async invoiceLink(ctx: TenantContext, id: number) {
    const mode = await this.access.require(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT stripeInvoiceId FROM platforminvoice WHERE id = ? AND shopId = ? AND mode = ?`,
      [id, ctx.shopId, mode],
    );
    if (!rows[0]) throw new NotFoundException('Invoice not found');
    const inv = await this.stripe
      .api(mode)
      .invoices.retrieve(rows[0].stripeInvoiceId as string);
    const url = inv.invoice_pdf ?? inv.hosted_invoice_url;
    if (!url) throw new NotFoundException('This invoice has no file yet.');
    return { url };
  }

  // "I have paid": asks Stripe now instead of waiting for its message.
  async refresh(ctx: TenantContext) {
    const mode = await this.access.require(ctx.shopId);
    const seen = await this.syncer.sync(mode, ctx.shopId, {
      type: 'merchant',
      id: ctx.userId,
    });
    if (seen.result === 'changed') {
      const row = await this.lifecycle.row(ctx.shopId);
      if (row)
        await this.notices
          .sendDue(mode, row)
          .catch((err: unknown) =>
            logger.warn('notice after refresh failed', { error: String(err) }),
          );
    }
    return { result: seen.result };
  }
}

function fieldError(field: string, message: string) {
  return new BadRequestException({
    statusCode: 400,
    message,
    fieldErrors: { [field]: message },
  });
}

// Stripe's own words for a declined card are written for the cardholder.
function stripeRefused(err: unknown) {
  const e = err as { type?: string; message?: string };
  return e?.type === 'StripeCardError'
    ? later('card_refused', e.message ?? 'Your card was declined.')
    : err;
}

function customerFields(d: {
  legalName: string;
  email: string;
  countryCode: string;
  city: string;
  address: string;
}) {
  return {
    name: d.legalName,
    email: d.email,
    address: {
      ...(d.address ? { line1: d.address } : {}),
      ...(d.city ? { city: d.city } : {}),
      country: d.countryCode,
    },
  };
}

function addInterval(from: Date, interval: string): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (interval === 'year' ? 12 : 1));
  const last = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
