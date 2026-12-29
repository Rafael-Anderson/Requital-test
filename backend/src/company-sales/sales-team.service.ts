import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { startOfDay } from '../buying/buying-insights.service';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { CompanyCoreService, inList } from './company-core.service';
import { minorOf } from './company-rules';
import type { SalespersonDto, SalesTargetDto } from './company-sales.dto';

const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

// What each salesperson sold and what they agreed to get for it. A report only: nothing
// is paid out here.
@Injectable()
export class SalesTeamService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly audit: AuditLogService,
  ) {}

  // Sold: company orders placed in the month. Paid: orders whose last money came in the
  // month, without tax, less what was credited. The commission is on what was paid.
  async report(ctx: TenantContext, month: string) {
    const shop = await this.core.assertMoney(ctx);
    const from = startOfDay(`${month}-01`, shop.timezone);
    const to = startOfDay(`${nextMonth(month)}-01`, shop.timezone);
    const [people, sold, paid, targets] = await Promise.all([
      this.core.pool(
        `SELECT u.id, u.name, u.disabledAt, s.commissionPercent, s.userId AS chosen FROM user u LEFT JOIN salesperson s ON s.userId = u.id AND s.shopId = u.shopId
          WHERE u.shopId = ? AND (s.userId IS NOT NULL OR EXISTS (SELECT 1 FROM companyorder co WHERE co.salespersonUserId = u.id AND co.shopId = u.shopId))
          ORDER BY u.name`,
        [ctx.shopId],
      ),
      this.core.pool(
        `SELECT co.salespersonUserId AS userId, o.currency, COUNT(*) AS orders, SUM(o.total - o.taxAmount) AS net
           FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
          WHERE co.shopId = ? AND o.status <> 'cancelled' AND o.createdAt >= ? AND o.createdAt < ? GROUP BY 1, 2`,
        [ctx.shopId, from, to],
      ),
      this.core.pool(
        `SELECT x.userId, x.currency, COUNT(*) AS orders, SUM(x.net) AS net FROM (
           SELECT co.orderId, co.salespersonUserId AS userId, i.currency, SUM(IF(i.kind = 'credit', -l.netAmount, l.netAmount)) AS net
             FROM companyorder co JOIN companyinvoiceline l ON l.orderId = co.orderId AND l.kind IN ('item', 'delivery')
             JOIN companyinvoice i ON i.id = l.invoiceId AND i.kind IN ('invoice', 'credit')
            WHERE co.shopId = ? AND co.paidAt >= ? AND co.paidAt < ? GROUP BY co.orderId, co.salespersonUserId, i.currency) x
          GROUP BY x.userId, x.currency`,
        [ctx.shopId, from, to],
      ),
      this.core.pool(
        `SELECT userId, amount, currency FROM salestarget WHERE shopId = ? AND month = ?`,
        [ctx.shopId, month],
      ),
    ]);
    const row = (id: number | null, name: string, percent: number | null) => {
      const mine = (rows: RowDataPacket[]) =>
        rows.filter((r) => (r.userId as number | null) === id);
      const currencies = [
        ...new Set([
          ...mine(sold).map((r) => r.currency as string),
          ...mine(paid).map((r) => r.currency as string),
          ...mine(targets).map((r) => r.currency as string),
        ]),
      ];
      return {
        userId: id,
        name,
        commissionPercent: percent,
        amounts: (currencies.length ? currencies : [shop.currency]).map(
          (currency) => {
            const s = mine(sold).find((r) => r.currency === currency);
            const p = mine(paid).find((r) => r.currency === currency);
            const t = mine(targets).find((r) => r.currency === currency);
            const f = minorUnitFactor(currency);
            const paidNet = minorOf(p?.net as string, currency) / f;
            return {
              currency,
              orders: Number(s?.orders ?? 0),
              sold: minorOf(s?.net as string, currency) / f,
              paidOrders: Number(p?.orders ?? 0),
              paid: paidNet,
              target: t ? Number(t.amount) : null,
              // NULL: nothing was agreed.
              commission:
                percent === null
                  ? null
                  : roundMoney((paidNet * percent) / 100, currency),
            };
          },
        ),
      };
    };
    const nobody = [...sold, ...paid].some((r) => r.userId === null);
    return {
      month,
      people: [
        ...people.map((p) =>
          row(
            p.id as number,
            p.name as string,
            p.commissionPercent === null ? null : Number(p.commissionPercent),
          ),
        ),
        ...(nobody ? [row(null, 'Nobody', null)] : []),
      ],
    };
  }

  // Who can be chosen as a salesperson.
  async staff(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    const rows = await this.core.pool(
      `SELECT u.id, u.name FROM user u WHERE u.shopId = ? AND u.disabledAt IS NULL AND u.role IN (${inList(['', '', '', ''])}) ORDER BY u.name`,
      [ctx.shopId, 'admin', 'manager', 'branch', 'order_manager'],
    );
    return rows.map((r) => ({ id: r.id as number, name: r.name as string }));
  }

  private async assertUser(ctx: TenantContext, userId: number) {
    await this.core.assertOn(ctx.shopId);
    const [u] = await this.core.pool(
      `SELECT id FROM user WHERE id = ? AND shopId = ?`,
      [userId, ctx.shopId],
    );
    if (!u) throw new NotFoundException('Staff member not found');
  }

  async save(ctx: TenantContext, userId: number, dto: SalespersonDto) {
    await this.assertUser(ctx, userId);
    await this.db.execute(
      `INSERT INTO salesperson (shopId, userId, commissionPercent) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE commissionPercent = VALUES(commissionPercent), updatedAt = NOW(3)`,
      [ctx.shopId, userId, dto.commissionPercent ?? null],
    );
    await this.audit.logCtx(ctx, {
      action: 'salesperson.saved',
      entityType: 'user',
      entityId: userId,
      after: { commissionPercent: dto.commissionPercent ?? null },
    });
    return { ok: true };
  }

  async target(ctx: TenantContext, userId: number, dto: SalesTargetDto) {
    await this.assertUser(ctx, userId);
    const shop = await this.core.shop(ctx.shopId);
    if (dto.amount === null || dto.amount === undefined)
      await this.db.execute(
        `DELETE FROM salestarget WHERE shopId = ? AND userId = ? AND month = ?`,
        [ctx.shopId, userId, dto.month],
      );
    else
      await this.db.execute(
        `INSERT INTO salestarget (shopId, userId, month, amount, currency) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), currency = VALUES(currency)`,
        [
          ctx.shopId,
          userId,
          dto.month,
          roundMoney(dto.amount, shop.currency),
          shop.currency,
        ],
      );
    return this.report(ctx, dto.month);
  }
}
