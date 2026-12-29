import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { ShopsubscriptionRow } from '../db/types';
import {
  FEATURE_KEYS,
  FEATURE_KEY_LIST,
  isFeatureKey,
} from '../features/feature-keys';
import { FeaturesService } from '../features/features.service';
import { PlatformAuditLogService } from '../platform-admin/platform-audit-log.service';
import { PlatformSwitchesService } from '../platform-switches/platform-switches.service';
import { roundMoney } from '../common/currency-minor-units';
import { billingMode, billingWebhookSecret } from './billing-access.service';
import {
  BillingLifecycleService,
  type SubscriptionPatch,
} from './billing-lifecycle.service';
import { BillingSettingsService } from './billing-settings.service';
import type {
  BillingSettingsDto,
  GiveFreePlanDto,
  GiveTrialDto,
  ListBillingShopsDto,
  PlanPriceDto,
  RestoreLegacyDto,
  UpdatePlanDto,
} from './dto/billing.dto';
import { addDays, perMonth, priceProblem } from './billing-rules';

const PAGE = 25;
// Tools for Requital staff, not something a plan sells.
const NOT_PLAN_FEATURES = [
  'billing_test',
  'arabic_early_access',
  'deliveroo_sandbox',
];
// Must stay on in every plan, or stock would silently stop moving.
const ALWAYS_INCLUDED = ['auto_deduct_ingredient_stock'];

// `mode` is a constant from our own code, never input.
const STATES: Record<string, string> = {
  trial: `ss.source = 'trial' AND ss.status = 'trialing'`,
  paying: `ss.source = 'stripe' AND ss.status = 'active'`,
  late: `ss.source IN ('trial', 'stripe') AND ss.status = 'past_due'`,
  offline: `ss.source IN ('trial', 'stripe') AND ss.status = 'suspended'`,
  cancelled: `ss.source IN ('trial', 'stripe') AND ss.status = 'cancelled'`,
  free: `ss.source = 'comp'`,
  legacy: `(ss.source = 'legacy' OR ss.shopId IS NULL)`,
};
const STATE_SQL = `CASE ${Object.entries(STATES)
  .map(([k, sql]) => `WHEN ${sql} THEN '${k}'`)
  .join(' ')} END`;

@Injectable()
export class BillingPlatformService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: PlatformAuditLogService,
    private readonly features: FeaturesService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly settings: BillingSettingsService,
    private readonly switches: PlatformSwitchesService,
  ) {}

  // ---- overview ----

  async overview() {
    const mode = billingMode();
    const [enabled, counts, income, settings, checks, missing] =
      await Promise.all([
        this.switches.isOn('merchant_billing'),
        this.db.query<RowDataPacket[]>(
          `SELECT ${STATE_SQL} AS state, COUNT(*) AS n
             FROM shop s LEFT JOIN shopsubscription ss ON ss.shopId = s.id
            WHERE s.practiceOfShopId IS NULL GROUP BY state`,
        ),
        // One line per currency, always: amounts in different money are never added.
        this.db.query<RowDataPacket[]>(
          `SELECT pp.currency, pp.billingInterval, ss.status, pp.amount, COUNT(*) AS shops
             FROM shopsubscription ss JOIN planprice pp ON pp.id = ss.planPriceId
            WHERE ss.source = 'stripe' AND ss.stripeMode = ? AND ss.status IN ('active', 'past_due')
            GROUP BY pp.id, ss.status`,
          [mode ?? ''],
        ),
        this.settings.get(),
        this.db.query<RowDataPacket[]>(
          `SELECT id, mode, startedAt, finishedAt, checked, differences, error
             FROM billingcheck ORDER BY id DESC LIMIT 7`,
        ),
        this.missing(),
      ]);
    const byCurrency = new Map<
      string,
      { paying: number; late: number; shops: number }
    >();
    for (const r of income) {
      const cur = r.currency as string;
      const line = byCurrency.get(cur) ?? { paying: 0, late: 0, shops: 0 };
      const month =
        perMonth(Number(r.amount), r.billingInterval as string) *
        Number(r.shops);
      if (r.status === 'active') {
        line.paying += month;
        line.shops += Number(r.shops);
      } else line.late += month;
      byCurrency.set(cur, line);
    }
    return {
      enabled,
      mode,
      missing,
      settings,
      counts: Object.fromEntries(
        Object.keys(STATES).map((k) => [
          k,
          Number(counts.find((c) => c.state === k)?.n ?? 0),
        ]),
      ),
      // Before VAT. A yearly plan counts as a twelfth per month.
      monthlyIncome: [...byCurrency.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, v]) => ({
          currency,
          amount: roundMoney(v.paying, currency),
          late: roundMoney(v.late, currency),
          shops: v.shops,
        })),
      checks,
    };
  }

  // What still has to be done before the switch can go on.
  private async missing(): Promise<string[]> {
    const out: string[] = [];
    if (!billingMode())
      out.push('Add BILLING_STRIPE_SECRET_KEY in Platform admin > Settings.');
    if (!billingWebhookSecret())
      out.push(
        'Add BILLING_STRIPE_WEBHOOK_SECRET in Platform admin > Settings.',
      );
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM planprice pp JOIN plan p ON p.id = pp.planId
        WHERE pp.active = 1 AND p.isSelectable = 1 AND p.status = 'active' AND p.kind = 'standard'`,
    );
    if (!Number(rows[0].n))
      out.push('Set at least one price for a plan on sale.');
    return out;
  }

  async setSwitch(adminId: number, enabled: boolean) {
    if (enabled) {
      const missing = await this.missing();
      if (missing.length)
        throw new BadRequestException({
          statusCode: 400,
          message: `Not ready yet. ${missing.join(' ')}`,
        });
    }
    await this.db.transaction(async (conn) => {
      if (enabled) {
        // Whoever is here before billing starts is an existing shop: free for good.
        const [res] = await conn.query<ResultSetHeader>(
          `INSERT INTO shopsubscription (shopId, planId, status, source)
           SELECT s.id, p.id, 'active', 'legacy' FROM shop s JOIN plan p ON p.code = 'legacy_free'
            WHERE s.practiceOfShopId IS NULL AND NOT EXISTS (SELECT 1 FROM shopsubscription ss WHERE ss.shopId = s.id)`,
        );
        if (res.affectedRows)
          await conn.query(
            `INSERT INTO subscriptionevent (shopId, toStatus, toPlanId, reason, actorType, actorId)
             SELECT ss.shopId, ss.status, ss.planId, 'backfill_legacy', 'platform_admin', ? FROM shopsubscription ss
              WHERE ss.source = 'legacy' AND NOT EXISTS (SELECT 1 FROM subscriptionevent e WHERE e.shopId = ss.shopId)`,
            [adminId],
          );
      } else {
        await this.lifecycle.pause(conn);
      }
      await this.switches.write(conn, 'merchant_billing', enabled, adminId);
      await this.audit.log(
        adminId,
        'platform_switch.set',
        null,
        { name: 'merchant_billing', enabled },
        conn,
      );
    });
    return this.overview();
  }

  async saveSettings(adminId: number, dto: BillingSettingsDto) {
    const now = await this.settings.get();
    const next = { ...now, ...dto };
    if (next.trialPlanId) await this.standardPlan(next.trialPlanId);
    await this.db.transaction(async (conn) => {
      await this.settings.write(conn, next);
      await this.audit.log(
        adminId,
        'billing.settings_saved',
        null,
        { before: now, after: next },
        conn,
      );
    });
    return this.settings.get();
  }

  // ---- shops ----

  async shops(q: ListBillingShopsDto) {
    const where: string[] = ['s.practiceOfShopId IS NULL'];
    const params: (string | number)[] = [];
    if (q.state) where.push(STATES[q.state]);
    if (q.search?.trim()) {
      where.push('(s.name LIKE ? OR s.subdomain LIKE ?)');
      const like = `%${q.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
      params.push(like, like);
    }
    const sql = `WHERE ${where.join(' AND ')}`;
    const page = q.page ?? 1;
    const from = `FROM shop s LEFT JOIN shopsubscription ss ON ss.shopId = s.id
                  LEFT JOIN plan p ON p.id = ss.planId LEFT JOIN planprice pp ON pp.id = ss.planPriceId ${sql}`;
    const [rows, total] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT s.id, s.name, s.subdomain, ${STATE_SQL} AS state, p.name AS plan, ss.billingInterval AS \`interval\`,
                pp.amount, pp.currency, ss.trialEndsAt, ss.currentPeriodEnd, ss.graceEndsAt, ss.cancelledAt,
                ss.cancelAtPeriodEnd, ss.stripeMode, ss.note
           ${from} ORDER BY COALESCE(ss.graceEndsAt, ss.trialEndsAt, ss.currentPeriodEnd) IS NULL,
                    COALESCE(ss.graceEndsAt, ss.trialEndsAt, ss.currentPeriodEnd), s.id
          LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        params,
      ),
      this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n ${from}`, params),
    ]);
    return {
      page,
      pageSize: PAGE,
      total: Number(total[0].n),
      data: rows.map((r) => ({
        ...r,
        amount: r.amount == null ? null : Number(r.amount),
        cancelAtPeriodEnd: Boolean(r.cancelAtPeriodEnd),
      })),
    };
  }

  private async shopRow(shopId: number, conn: PoolConnection) {
    const [shops] = await conn.query<RowDataPacket[]>(
      `SELECT id, name FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!shops[0]) throw new NotFoundException('Shop not found');
    return {
      name: shops[0].name as string,
      row: await this.lifecycle.row(shopId, conn),
    };
  }

  // A subscription in Stripe that still charges a card. One made with other keys (a test
  // from before going live) does not count.
  private charging(row: ShopsubscriptionRow) {
    return (
      row.source === 'stripe' &&
      row.status !== 'cancelled' &&
      row.stripeMode === billingMode()
    );
  }

  private async act(
    adminId: number,
    shopId: number,
    action: string,
    note: string,
    decide: (
      row: ShopsubscriptionRow,
      name: string,
      testShop: boolean,
    ) => Promise<SubscriptionPatch> | SubscriptionPatch,
  ) {
    const testShop =
      billingMode() === 'test' &&
      (await this.features.isEnabled(shopId, 'billing_test'));
    await this.db.transaction(async (conn) => {
      const found = await this.shopRow(shopId, conn);
      const { name } = found;
      let row = found.row;
      if (!row && testShop) {
        await conn.query(
          `INSERT INTO shopsubscription (shopId, planId, status, source)
           SELECT ?, id, 'active', 'legacy' FROM plan WHERE code = 'legacy_free'`,
          [shopId],
        );
        row = await this.lifecycle.row(shopId, conn);
      }
      if (!row)
        throw new ConflictException(
          'This shop is on the free legacy plan. Only its owner can choose to leave it.',
        );
      const patch = await decide(row, name, testShop);
      const ok = await this.lifecycle.apply(conn, row, patch, {
        reason: action,
        actor: { type: 'platform_admin', id: adminId },
        metadata: { note },
        leavingLegacy: testShop,
      });
      if (!ok)
        throw new ConflictException('This shop changed just now. Try again.');
      await this.audit.log(
        adminId,
        `billing.${action}`,
        shopId,
        { note },
        conn,
      );
    });
    return { success: true as const };
  }

  private notLegacy(row: ShopsubscriptionRow, testShop: boolean) {
    if (row.source === 'legacy' && !testShop)
      throw new ConflictException(
        'This shop is on the free legacy plan. Only its owner can choose to leave it.',
      );
    if (this.charging(row))
      throw new ConflictException(
        'This shop has a paid subscription. Cancel it in Stripe first, then try again.',
      );
  }

  private readonly clean: SubscriptionPatch = {
    planPriceId: null,
    currency: null,
    billingInterval: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    stripeSubscriptionId: null,
    stripeMode: null,
    stripeScheduleId: null,
    pendingPlanId: null,
    pendingPlanPriceId: null,
    pastDueSince: null,
    graceEndsAt: null,
    suspendedSince: null,
  };

  // A longer trial, or a second chance. Counts from today, or from the end of a trial
  // that is still running.
  async giveTrial(adminId: number, shopId: number, dto: GiveTrialDto) {
    const { trialPlanId } = await this.settings.get();
    return this.act(
      adminId,
      shopId,
      'trial_given',
      dto.note,
      (row, _n, testShop) => {
        this.notLegacy(row, testShop);
        const now = new Date();
        const start =
          row.status === 'trialing' && row.trialEndsAt && row.trialEndsAt > now
            ? row.trialEndsAt
            : now;
        return {
          ...this.clean,
          source: 'trial',
          status: 'trialing',
          planId:
            row.source === 'trial' || !trialPlanId ? row.planId : trialPlanId,
          trialStartedAt: row.trialStartedAt ?? now,
          trialEndsAt: addDays(start, dto.days),
          note: dto.note,
        };
      },
    );
  }

  async giveFreePlan(adminId: number, shopId: number, dto: GiveFreePlanDto) {
    await this.standardPlan(dto.planId);
    const ends = dto.endsAt ? new Date(dto.endsAt) : null;
    if (ends && ends <= new Date())
      throw new BadRequestException('Choose an end date in the future.');
    return this.act(
      adminId,
      shopId,
      'free_plan_given',
      dto.note,
      (row, _n, testShop) => {
        this.notLegacy(row, testShop);
        return {
          ...this.clean,
          source: 'comp',
          status: 'active',
          planId: dto.planId,
          trialEndsAt: ends,
          note: dto.note,
        };
      },
    );
  }

  // The one way back to the free legacy plan, and only by Requital staff.
  async restoreLegacy(adminId: number, shopId: number, dto: RestoreLegacyDto) {
    const legacy = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM plan WHERE code = 'legacy_free'`,
    );
    return this.act(
      adminId,
      shopId,
      'legacy_restored',
      dto.note,
      (row, name) => {
        if (dto.shopName.trim() !== name.trim())
          throw new BadRequestException({
            statusCode: 400,
            message: 'Type the shop name exactly as it is written.',
            fieldErrors: {
              shopName: 'Type the shop name exactly as it is written.',
            },
          });
        if (row.source === 'legacy')
          throw new ConflictException(
            'This shop already has the free legacy plan.',
          );
        this.notLegacy(row, true);
        return {
          ...this.clean,
          source: 'legacy',
          status: 'active',
          planId: legacy[0].id as number,
          trialEndsAt: null,
          note: dto.note,
        };
      },
    );
  }

  // ---- plans and prices ----

  async plans() {
    const [plans, prices, features, users] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM plan ORDER BY sortOrder, id`,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT pp.*, (SELECT COUNT(*) FROM shopsubscription ss WHERE ss.planPriceId = pp.id AND ss.status <> 'cancelled') AS shops
           FROM planprice pp ORDER BY pp.currency, pp.billingInterval, pp.id DESC`,
      ),
      this.db.query<RowDataPacket[]>(`SELECT * FROM planfeature`),
      this.db.query<RowDataPacket[]>(
        `SELECT planId, COUNT(*) AS n FROM shopsubscription WHERE status <> 'cancelled' GROUP BY planId`,
      ),
    ]);
    const keys = FEATURE_KEY_LIST.filter((k) => !NOT_PLAN_FEATURES.includes(k));
    return {
      features: keys.map((key) => ({
        key,
        description: FEATURE_KEYS[key].description,
        // Requital also has to switch this on for the shop itself.
        perShop:
          FEATURE_KEYS[key].source === 'table' && !FEATURE_KEYS[key].default,
        locked: ALWAYS_INCLUDED.includes(key),
      })),
      plans: plans.map((p) => ({
        id: p.id as number,
        name: p.name as string,
        description: p.description as string | null,
        legacy: p.kind === 'legacy',
        onSale: Boolean(p.isSelectable),
        orderGuide: p.orderSoftCeiling as number | null,
        sortOrder: p.sortOrder as number,
        shops: Number(users.find((u) => u.planId === p.id)?.n ?? 0),
        included: keys.filter(
          (k) =>
            features.find((f) => f.planId === p.id && f.featureKey === k)
              ?.entitled ?? true,
        ),
        prices: prices
          .filter((x) => x.planId === p.id && (x.active || Number(x.shops) > 0))
          .map((x) => ({
            id: x.id as number,
            currency: x.currency as string,
            interval: x.billingInterval as string,
            amount: Number(x.amount),
            active: Boolean(x.active),
            shops: Number(x.shops),
          })),
      })),
    };
  }

  // Only plans that are for sale are edited: the legacy plan always includes everything.
  private async standardPlan(id: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, name FROM plan WHERE id = ? AND kind = 'standard'`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Plan not found');
    return rows[0];
  }

  async createPlan(adminId: number, name: string) {
    await this.db.transaction(async (conn) => {
      const [last] = await conn.query<RowDataPacket[]>(
        `SELECT COALESCE(MAX(sortOrder), 0) AS n FROM plan`,
      );
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO plan (code, name, kind, isSelectable, sortOrder) VALUES (?, ?, 'standard', 0, ?)`,
        [
          `plan_${randomBytes(8).toString('hex')}`,
          name.trim(),
          Number(last[0].n) + 1,
        ],
      );
      await conn.query(
        `INSERT INTO planfeature (planId, featureKey, entitled) VALUES ${FEATURE_KEY_LIST.map(() => '(?, ?, 1)').join(', ')}`,
        FEATURE_KEY_LIST.flatMap((k) => [res.insertId, k]),
      );
      await this.audit.log(
        adminId,
        'billing.plan_created',
        null,
        { name },
        conn,
      );
    });
    return this.plans();
  }

  async updatePlan(adminId: number, id: number, dto: UpdatePlanDto) {
    await this.standardPlan(id);
    const set: [string, string | number | boolean | null][] = [];
    if (dto.name !== undefined) set.push(['name', dto.name.trim()]);
    if (dto.description !== undefined)
      set.push(['description', dto.description.trim() || null]);
    if (dto.orderGuide !== undefined)
      set.push(['orderSoftCeiling', dto.orderGuide]);
    if (dto.onSale !== undefined) set.push(['isSelectable', dto.onSale]);
    if (dto.sortOrder !== undefined) set.push(['sortOrder', dto.sortOrder]);
    if (set.length)
      await this.db.transaction(async (conn) => {
        await conn.query(
          `UPDATE plan SET ${set.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`,
          [...set.map(([, v]) => v), id],
        );
        await this.audit.log(
          adminId,
          'billing.plan_updated',
          null,
          { planId: id, ...Object.fromEntries(set) },
          conn,
        );
      });
    return this.plans();
  }

  async setFeature(
    adminId: number,
    id: number,
    key: string,
    included: boolean,
  ) {
    await this.standardPlan(id);
    if (!isFeatureKey(key) || NOT_PLAN_FEATURES.includes(key))
      throw new NotFoundException('Feature not found');
    if (ALWAYS_INCLUDED.includes(key) && !included)
      throw new BadRequestException(
        'Every plan needs this, or stock stops being counted.',
      );
    await this.db.transaction(async (conn) => {
      await conn.query(
        `INSERT INTO planfeature (planId, featureKey, entitled) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE entitled = VALUES(entitled)`,
        [id, key, included],
      );
      await this.audit.log(
        adminId,
        'billing.plan_feature_set',
        null,
        { planId: id, key, included },
        conn,
      );
    });
    return this.plans();
  }

  // A price is never edited. A new amount replaces the old one for new buyers; shops that
  // already pay keep theirs.
  async setPrice(adminId: number, id: number, dto: PlanPriceDto) {
    await this.standardPlan(id);
    const problem = priceProblem(dto.amount, dto.currency);
    if (problem)
      throw new BadRequestException({
        statusCode: 400,
        message: problem,
        fieldErrors: { amount: problem },
      });
    await this.db.transaction(async (conn) => {
      // Serialises two people pricing the same plan.
      await conn.query(`SELECT id FROM plan WHERE id = ? FOR UPDATE`, [id]);
      await conn.query(
        `UPDATE planprice SET active = 0 WHERE planId = ? AND currency = ? AND billingInterval = ? AND active = 1`,
        [id, dto.currency, dto.interval],
      );
      await conn.query(
        `INSERT INTO planprice (planId, currency, billingInterval, amount) VALUES (?, ?, ?, ?)`,
        [id, dto.currency, dto.interval, dto.amount],
      );
      await this.audit.log(
        adminId,
        'billing.price_set',
        null,
        { planId: id, ...dto },
        conn,
      );
    });
    return this.plans();
  }

  async removePrice(adminId: number, id: number, priceId: number) {
    await this.db.transaction(async (conn) => {
      const [res] = await conn.query<ResultSetHeader>(
        `UPDATE planprice SET active = 0 WHERE id = ? AND planId = ? AND active = 1`,
        [priceId, id],
      );
      if (!res.affectedRows) throw new NotFoundException('Price not found');
      await this.audit.log(
        adminId,
        'billing.price_removed',
        null,
        { planId: id, priceId },
        conn,
      );
    });
    return this.plans();
  }
}
