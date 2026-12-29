import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { assertDays } from '../buying/buying-catalogue.service';
import { shopDay } from '../buying/buying-rules';
import { createLogger } from '../common/logging/logger';
import { resolveOutletFilter } from '../common/outlet-scope';
import type { TenantContext } from '../common/tenant-context';
import { DraftOrdersService } from '../draft-orders/draft-orders.service';
import { FeaturesService } from '../features/features.service';
import { CompanyCoreService } from './company-core.service';
import { CompanyLimitsService } from './company-limits.service';
import { addDays, repeatDays, type Repeat } from './company-rules';
import { draftFields, type QuoteContent } from './quote-content';
import { QuotesService } from './quotes.service';
import type {
  ConfirmRunDto,
  StandingOrderDto,
  StandingQueryDto,
} from './company-sales.dto';

const logger = createLogger('StandingOrders');
// A confirm that died half way is free again after this long.
const STUCK_MINUTES = 5;

// Orders that come round every week or month: hotel flowers on Mondays. Each one waits for
// a person to say yes, and then becomes a normal order at the prices of that day.
@Injectable()
export class StandingOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly quotes: QuotesService,
    private readonly drafts: DraftOrdersService,
    private readonly limits: CompanyLimitsService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
  ) {}

  private repeat(r: RowDataPacket): Repeat {
    return {
      every: r.every as 'week' | 'month',
      everyCount: r.everyCount as number,
      weekdays: ((r.weekdays as string | null) ?? '')
        .split(',')
        .filter(Boolean)
        .map(Number),
      startsOn: r.startsOn as string,
      endsOn: r.endsOn as string | null,
    };
  }

  private readonly columns = `s.*, DATE_FORMAT(s.startsOn, '%Y-%m-%d') AS startsOn, DATE_FORMAT(s.endsOn, '%Y-%m-%d') AS endsOn,
    (SELECT DATE_FORMAT(MAX(x.runOn), '%Y-%m-%d') FROM standingrun x WHERE x.standingOrderId = s.id AND x.state IN ('ordered', 'skipped')) AS decidedOn,
    (SELECT DATE_FORMAT(MIN(x.runOn), '%Y-%m-%d') FROM standingrun x WHERE x.standingOrderId = s.id AND x.state IN ('waiting', 'working')) AS waitingOn`;

  private async row(ctx: TenantContext, id: number) {
    const outletId = resolveOutletFilter(ctx);
    const [r] = await this.core.pool(
      `SELECT ${this.columns} FROM standingorder s WHERE s.id = ? AND s.shopId = ?${outletId === undefined ? '' : ' AND s.outletId = ?'}`,
      [id, ctx.shopId, ...(outletId === undefined ? [] : [outletId])],
    );
    if (!r) throw new NotFoundException('Repeating order not found');
    return r;
  }

  private out(r: RowDataPacket, today: string) {
    const repeat = this.repeat(r);
    // The first day nobody has decided on yet.
    const decided = r.decidedOn as string | null;
    const from = decided && decided >= today ? addDays(decided, 1) : today;
    return {
      id: r.id as number,
      name: r.name as string,
      company: { id: r.companyId as number, name: r.companyName as string },
      personId: r.personId as number | null,
      outletId: r.outletId as number,
      ...repeat,
      leadDays: r.leadDays as number,
      paused: r.pausedAt !== null,
      salespersonUserId: r.salespersonUserId as number | null,
      next:
        r.pausedAt === null
          ? ((r.waitingOn as string | null) ??
            repeatDays(repeat, from, addDays(from, 400))[0] ??
            null)
          : null,
      content: r.contentJson as QuoteContent,
    };
  }

  async list(ctx: TenantContext, q: StandingQueryDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, q.outletId);
    const where = ['s.shopId = ?'];
    const params: unknown[] = [ctx.shopId];
    if (outletId !== undefined) {
      where.push('s.outletId = ?');
      params.push(outletId);
    }
    if (q.companyId) {
      where.push('s.companyId = ?');
      params.push(q.companyId);
    }
    const [orders, runs] = await Promise.all([
      this.core.pool(
        `SELECT ${this.columns}, c.name AS companyName FROM standingorder s JOIN company c ON c.id = s.companyId
          WHERE ${where.join(' AND ')} ORDER BY s.pausedAt IS NOT NULL, s.name LIMIT 200`,
        params,
      ),
      this.core.pool(
        `SELECT r.*, DATE_FORMAT(r.runOn, '%Y-%m-%d') AS runOn, s.name, s.companyId, c.name AS companyName, o.shopOrderNumber
           FROM standingrun r JOIN standingorder s ON s.id = r.standingOrderId JOIN company c ON c.id = s.companyId
           LEFT JOIN \`order\` o ON o.id = r.orderId AND o.awaitingPayment = 0
          WHERE ${where.join(' AND ')} AND (r.state IN ('waiting', 'working') OR r.runOn >= ? - INTERVAL 30 DAY)
          ORDER BY r.runOn, r.id LIMIT 300`,
        [...params, shop.today],
      ),
    ]);
    return {
      today: shop.today,
      orders: orders.map((r) => this.out(r, shop.today)),
      runs: runs.map((r) => ({
        id: r.id as number,
        standingOrderId: r.standingOrderId as number,
        name: r.name as string,
        company: { id: r.companyId as number, name: r.companyName as string },
        runOn: r.runOn as string,
        state: r.state === 'working' ? 'waiting' : (r.state as string),
        problem: r.problem as string | null,
        order: r.orderId
          ? { id: r.orderId as number, number: r.shopOrderNumber as number }
          : null,
      })),
    };
  }

  private async values(ctx: TenantContext, dto: StandingOrderDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.quotes.assertOutlet(ctx, dto.outletId);
    const company = await this.core.company(ctx.shopId, dto.companyId);
    if (company.archivedAt)
      throw new ConflictException('This company is archived');
    this.quotes.buyer(
      company,
      await this.core.person(ctx.shopId, dto.companyId, dto.personId),
    );
    await this.core.assertStaff(ctx.shopId, dto.salespersonUserId);
    assertDays(dto.startsOn, dto.endsOn);
    if (dto.endsOn && dto.endsOn < dto.startsOn)
      throw new BadRequestException('The last day is before the first day');
    const content = this.quotes.assertContent(dto.content, shop.currency);
    if (!content.lines.some((l) => l.kind === 'item'))
      throw new BadRequestException('Add at least one item first');
    // Nobody is asked about extras here.
    content.lines = content.lines.map((l) => ({ ...l, optional: false }));
    const priced = await this.quotes.price(
      ctx,
      shop,
      content,
      dto.companyId,
      dto.outletId,
      [],
    );
    if (priced.error) throw new BadRequestException(priced.error);
    return [
      dto.companyId,
      dto.personId ?? null,
      dto.outletId,
      dto.name.trim(),
      JSON.stringify({ ...priced.content, deliveryDate: null, deposit: null }),
      dto.every,
      dto.everyCount,
      dto.every === 'week' && dto.weekdays.length
        ? [...dto.weekdays].sort().join(',')
        : null,
      dto.startsOn,
      dto.endsOn ?? null,
      dto.leadDays,
      dto.salespersonUserId ??
        (company.salespersonUserId as number | null) ??
        ctx.userId,
    ];
  }

  async save(ctx: TenantContext, id: number | null, dto: StandingOrderDto) {
    if (id !== null) await this.row(ctx, id);
    const v = await this.values(ctx, dto);
    if (id === null) {
      const res = await this.db.execute(
        `INSERT INTO standingorder (companyId, personId, outletId, name, contentJson, every, everyCount, weekdays, startsOn, endsOn, leadDays, salespersonUserId, shopId, createdByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [...v, ctx.shopId, ctx.userId],
      );
      id = res.insertId;
    } else {
      await this.db.execute(
        `UPDATE standingorder SET companyId = ?, personId = ?, outletId = ?, name = ?, contentJson = ?, every = ?, everyCount = ?, weekdays = ?, startsOn = ?, endsOn = ?, leadDays = ?, salespersonUserId = ? WHERE id = ? AND shopId = ?`,
        [...v, id, ctx.shopId],
      );
      // Days that wait for a yes follow the new days.
      await this.db.execute(
        `DELETE FROM standingrun WHERE standingOrderId = ? AND shopId = ? AND state = 'waiting'`,
        [id, ctx.shopId],
      );
    }
    await this.audit.logCtx(ctx, {
      action: 'standing_order.saved',
      entityType: 'standingorder',
      entityId: id,
      after: { name: dto.name.trim(), companyId: dto.companyId },
    });
    await this.prepare(ctx.shopId);
    return this.get(ctx, id);
  }

  async get(ctx: TenantContext, id: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    const r = await this.row(ctx, id);
    const c = await this.core.company(ctx.shopId, r.companyId as number);
    r.companyName = c.name as string;
    return this.out(r, shop.today);
  }

  async pause(ctx: TenantContext, id: number, paused: boolean) {
    await this.core.assertOn(ctx.shopId);
    await this.row(ctx, id);
    await this.db.execute(
      `UPDATE standingorder SET pausedAt = ${paused ? 'COALESCE(pausedAt, NOW(3))' : 'NULL'} WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (paused)
      await this.db.execute(
        `DELETE FROM standingrun WHERE standingOrderId = ? AND shopId = ? AND state = 'waiting'`,
        [id, ctx.shopId],
      );
    else await this.prepare(ctx.shopId);
    await this.audit.logCtx(ctx, {
      action: paused ? 'standing_order.paused' : 'standing_order.resumed',
      entityType: 'standingorder',
      entityId: id,
    });
    return this.get(ctx, id);
  }

  // Puts the next days on the list. Safe to run as often as you like.
  async prepare(onlyShopId?: number, at = new Date()): Promise<number> {
    const rows = await this.core.pool(
      `SELECT ${this.columns}, h.timezone FROM standingorder s JOIN shop h ON h.id = s.shopId JOIN company c ON c.id = s.companyId
        WHERE s.pausedAt IS NULL AND h.suspendedAt IS NULL AND h.practiceOfShopId IS NULL AND c.archivedAt IS NULL
          ${onlyShopId === undefined ? '' : 'AND s.shopId = ?'}`,
      onlyShopId === undefined ? [] : [onlyShopId],
    );
    let made = 0;
    const on = new Map<number, boolean>();
    for (const r of rows) {
      const shopId = r.shopId as number;
      if (!on.has(shopId))
        on.set(shopId, await this.features.isEnabled(shopId, 'company_sales'));
      if (!on.get(shopId)) continue;
      const today = shopDay(r.timezone as string, at);
      for (const day of repeatDays(
        this.repeat(r),
        today,
        addDays(today, r.leadDays as number),
      )) {
        const res = await this.db.execute(
          `INSERT IGNORE INTO standingrun (shopId, standingOrderId, runOn) VALUES (?, ?, ?)`,
          [shopId, r.id, day],
        );
        made += res.affectedRows;
      }
    }
    return made;
  }

  private async run(ctx: TenantContext, id: number) {
    const outletId = resolveOutletFilter(ctx);
    const [r] = await this.core.pool(
      `SELECT r.*, DATE_FORMAT(r.runOn, '%Y-%m-%d') AS runOn, s.companyId, s.personId, s.outletId, s.name, s.contentJson, s.salespersonUserId
         FROM standingrun r JOIN standingorder s ON s.id = r.standingOrderId
        WHERE r.id = ? AND r.shopId = ?${outletId === undefined ? '' : ' AND s.outletId = ?'}`,
      [id, ctx.shopId, ...(outletId === undefined ? [] : [outletId])],
    );
    if (!r) throw new NotFoundException('Day not found');
    return r;
  }

  // The figures of one day, before somebody says yes.
  async runView(ctx: TenantContext, id: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    const r = await this.run(ctx, id);
    const p = await this.quotes.price(
      ctx,
      shop,
      { ...(r.contentJson as QuoteContent), deliveryDate: r.runOn as string },
      r.companyId as number,
      r.outletId as number,
      [],
    );
    return {
      id,
      name: r.name as string,
      companyId: r.companyId as number,
      outletId: r.outletId as number,
      runOn: r.runOn as string,
      state: r.state as string,
      content: p.content,
      bill: p.bill,
      billError: p.error,
      margin: p.margin,
    };
  }

  async skip(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    await this.run(ctx, id);
    const res = await this.db.execute(
      `UPDATE standingrun SET state = 'skipped', byUserId = ?, decidedAt = NOW(3) WHERE id = ? AND shopId = ? AND state = 'waiting'`,
      [ctx.userId, id, ctx.shopId],
    );
    if (res.affectedRows !== 1)
      throw new ConflictException('This day was decided already');
    await this.audit.logCtx(ctx, {
      action: 'standing_order.skipped',
      entityType: 'standingrun',
      entityId: id,
    });
    return this.list(ctx, {});
  }

  // Yes for one day: one normal order. Two people at once: one of them does it.
  async confirm(ctx: TenantContext, id: number, dto: ConfirmRunDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const r = await this.run(ctx, id);
    const claim = await this.db.execute(
      `UPDATE standingrun SET state = 'working', byUserId = ?, decidedAt = NOW(3) WHERE id = ? AND shopId = ?
          AND (state = 'waiting' OR (state = 'working' AND decidedAt < NOW(3) - INTERVAL ${STUCK_MINUTES} MINUTE))`,
      [ctx.userId, id, ctx.shopId],
    );
    if (claim.affectedRows !== 1)
      throw new ConflictException('This day was decided already');
    try {
      const companyId = r.companyId as number;
      const outletId = r.outletId as number;
      const company = await this.core.company(ctx.shopId, companyId);
      const person = await this.core.person(
        ctx.shopId,
        companyId,
        r.personId as number | null,
      );
      const content: QuoteContent = {
        ...(dto.content
          ? this.quotes.assertContent(dto.content, shop.currency)
          : (r.contentJson as QuoteContent)),
      };
      content.lines = content.lines.map((l) => ({ ...l, optional: false }));
      content.deliveryDate = content.deliveryDate ?? (r.runOn as string);
      const p = await this.quotes.price(
        ctx,
        shop,
        content,
        companyId,
        outletId,
        [],
      );
      if (!p.bill || p.bill.total === null || p.error)
        throw new BadRequestException(p.error ?? 'This could not be priced');
      await this.limits.check(
        ctx,
        company,
        Number(p.bill.total),
        p.bill.currency,
        dto.allowOverCredit,
      );
      const fields = draftFields(
        `Repeating order ${r.name as string}`.slice(0, 190),
        p.content,
        [],
        shop.currency,
        this.quotes.buyer(company, person),
        outletId,
        Number(p.bill.deliveryFee ?? 0),
      );
      let draftId = r.draftOrderId as number | null;
      if (draftId) await this.drafts.rewrite(ctx, draftId, fields, true);
      else {
        draftId = (await this.drafts.insert(ctx, fields, true)).id;
        await this.db.execute(
          `UPDATE standingrun SET draftOrderId = ? WHERE id = ? AND shopId = ?`,
          [draftId, id, ctx.shopId],
        );
      }
      await this.drafts.convertForCompany(ctx, draftId, {
        expectedTotal: String(p.bill.total),
        allowOverLimit: dto.allowOverLimit,
        after: async (conn, orderId) => {
          await conn.query(
            `INSERT INTO companyorder (shopId, orderId, companyId, personId, salespersonUserId, poNumber) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              ctx.shopId,
              orderId,
              companyId,
              r.personId,
              r.salespersonUserId,
              content.poNumber,
            ],
          );
          const [res] = await conn.query<ResultSetHeader>(
            `UPDATE standingrun SET state = 'ordered', orderId = ?, problem = NULL WHERE id = ? AND shopId = ? AND state = 'working'`,
            [orderId, id, ctx.shopId],
          );
          if (res.affectedRows !== 1)
            throw new ConflictException('This day was decided already');
        },
      });
    } catch (err) {
      const problem =
        err instanceof HttpException
          ? err.message
          : 'The order could not be made. Try again.';
      await this.db.execute(
        `UPDATE standingrun SET state = 'waiting', problem = ? WHERE id = ? AND shopId = ? AND state = 'working'`,
        [problem.slice(0, 500), id, ctx.shopId],
      );
      if (!(err instanceof HttpException))
        logger.error('a repeating order could not become an order', {
          shopId: ctx.shopId,
          runId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      throw err;
    }
    await this.audit.logCtx(ctx, {
      action: 'standing_order.confirmed',
      entityType: 'standingrun',
      entityId: id,
    });
    return this.list(ctx, {});
  }
}
