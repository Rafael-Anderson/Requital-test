import { noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import type { PosshiftRow, PostillRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { isOutletPinned } from '../common/outlet-scope';
import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { addDays, todayIn } from '../fulfilment-limits/day-plan';
import { zonedTimeToUtc } from '../riders/slot-time';
import { PosAccessService } from './pos-access.service';
import { posProblem } from './pos-tabs.service';
import {
  POS_WAYS,
  type CashMoveDto,
  type CloseTillDto,
  type CountsDto,
  type OpenTillDto,
  type PosWay,
  type TillChangeDto,
  type TillDto,
} from './pos.dto';

type Shift = PosshiftRow & RowDataPacket;
type Till = PostillRow & RowDataPacket;
type Ask = <T extends RowDataPacket[]>(
  sql: string,
  params: (string | number)[],
) => Promise<T>;

interface Figures {
  // By method, in the currency's smallest unit.
  taken: Map<string, number>;
  refunded: Map<string, number>;
  cashIn: number;
  cashOut: number;
  // What rounding added to the cash, already inside taken and refunded.
  rounding: number;
}

export interface MethodLine {
  method: string;
  taken: string;
  refunded: string;
  expected: string;
  counted: string | null;
  difference: string | null;
}

// Opening and closing a till. Every payment and refund belongs to the open shift it was
// taken in, and holds a shared lock on it: a till cannot close between a payment being
// checked and being written, so the count and the report always see the same money.
@Injectable()
export class PosShiftsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly auditLog: AuditLogService,
  ) {}

  // The tills of a branch, and who has them open. The first look makes the first till.
  async tills(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    let tills = await this.tillsOf(ctx.shopId, outletId);
    if (!tills.length) {
      await this.db.execute(
        `INSERT INTO postill (shopId, outletId, name) VALUES (?, ?, 'Till 1') ON DUPLICATE KEY UPDATE id = id`,
        [ctx.shopId, outletId],
      );
      tills = await this.tillsOf(ctx.shopId, outletId);
    }
    const [open, last] = await Promise.all([
      this.db.query<(Shift & { by: string | null })[]>(
        `SELECT s.*, u.name AS \`by\` FROM posshift s LEFT JOIN user u ON u.id = s.openedByUserId
          WHERE s.shopId = ? AND s.outletId = ? AND s.openTillId IS NOT NULL`,
        [ctx.shopId, outletId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT s.tillId, s.currency, c.counted FROM posshift s
           JOIN (SELECT MAX(id) AS id FROM posshift WHERE shopId = ? AND outletId = ? AND closedAt IS NOT NULL GROUP BY tillId) m ON m.id = s.id
           JOIN posshiftcount c ON c.shiftId = s.id AND c.method = 'cash'`,
        [ctx.shopId, outletId],
      ),
    ]);
    return tills.map((t) => {
      const shift = open.find((s) => s.tillId === t.id);
      const before = last.find((l) => l.tillId === t.id);
      return {
        id: t.id,
        name: t.name,
        active: Boolean(t.active),
        lastCash:
          ctx.role !== 'waiter' && before && before.counted !== null
            ? String(Number(before.counted))
            : null,
        shift: shift
          ? { id: shift.id, openedAt: shift.openedAt, by: shift.by }
          : null,
      };
    });
  }

  private tillsOf(shopId: number, outletId: number) {
    return this.db.query<Till[]>(
      `SELECT * FROM postill WHERE shopId = ? AND outletId = ? ORDER BY id`,
      [shopId, outletId],
    );
  }

  async addTill(ctx: TenantContext, dto: TillDto) {
    const outletId = await this.access.outlet(ctx, dto.outletId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the till a name');
    try {
      const res = await this.db.execute(
        `INSERT INTO postill (shopId, outletId, name) VALUES (?, ?, ?)`,
        [ctx.shopId, outletId, name],
      );
      await this.log(ctx, 'pos.till_changed', 'pos_till', res.insertId, {
        name,
      });
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw posProblem('pos_till_name', 'A till with this name exists.');
      throw err;
    }
    return this.tills(ctx, outletId);
  }

  async changeTill(ctx: TenantContext, id: number, dto: TillChangeDto) {
    const till = await this.till(ctx, id);
    const name = dto.name?.trim() || till.name;
    const active = dto.active ?? Boolean(till.active);
    try {
      const res = await this.db.execute(
        `UPDATE postill t SET t.name = ?, t.active = ? WHERE t.id = ? AND t.shopId = ?
            AND (? = 1 OR NOT EXISTS (SELECT 1 FROM posshift s WHERE s.openTillId = ?))`,
        [name, active, id, ctx.shopId, active ? 1 : 0, id],
      );
      if (!res.affectedRows)
        throw posProblem('pos_till_open', 'Close this till first.');
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw posProblem('pos_till_name', 'A till with this name exists.');
      throw err;
    }
    await this.log(ctx, 'pos.till_changed', 'pos_till', id, { name, active });
    return this.tills(ctx, till.outletId);
  }

  private async till(ctx: TenantContext, id: number): Promise<Till> {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<Till[]>(
      `SELECT * FROM postill WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!rows[0] || (isOutletPinned(ctx) && ctx.outletId !== rows[0].outletId))
      throw new NotFoundException('Till not found');
    await this.access.outlet(ctx, rows[0].outletId);
    return rows[0];
  }

  async open(ctx: TenantContext, dto: OpenTillDto) {
    const till = await this.till(ctx, dto.tillId);
    if (!till.active) throw new NotFoundException('Till not found');
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT currency FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const currency = shop.currency as string;
    const cash = roundMoney(dto.openingCash, currency);
    try {
      const opened = await this.db.transaction(async (conn) => {
        const [res] = await conn.query(
          `INSERT INTO posshift (shopId, outletId, tillId, openTillId, clientKey, currency, openingCash, openedByUserId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            till.outletId,
            till.id,
            till.id,
            dto.key,
            currency,
            cash,
            ctx.userId,
          ],
        );
        const made = (res as { insertId: number }).insertId;
        await noteForBooks(conn, ctx.shopId, 'shift', made, 'opened');
        return made;
      });
      await this.log(ctx, 'pos.till_opened', 'pos_shift', opened, {
        till: till.name,
        cash: String(cash),
        currency,
      });
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const mine = await this.db.query<RowDataPacket[]>(
        `SELECT 1 FROM posshift WHERE shopId = ? AND clientKey = ?`,
        [ctx.shopId, dto.key],
      );
      if (!mine.length)
        throw posProblem(
          'pos_till_open',
          'Somebody else has just opened this till.',
        );
    }
    return this.tills(ctx, till.outletId);
  }

  // For a payment or a refund: the shift must be open, at the same branch, in the same
  // currency. Shared lock, held until the caller's transaction ends.
  async hold(
    conn: PoolConnection,
    where: { shopId: number; outletId: number; currency: string },
    shiftId: number,
  ) {
    const [rows] = await conn.query<Shift[]>(
      `SELECT * FROM posshift WHERE id = ? AND shopId = ? FOR SHARE`,
      [shiftId, where.shopId],
    );
    const shift = rows[0];
    if (!shift || shift.outletId !== where.outletId)
      throw new NotFoundException('Till not found');
    if (shift.closedAt)
      throw posProblem(
        'pos_till_closed',
        'This till is closed. Open it first.',
      );
    if (shift.currency !== where.currency)
      throw posProblem(
        'pos_till_currency',
        'The shop has another currency since this till was opened. Close the till and open it again.',
      );
  }

  private async shift(ctx: TenantContext, id: number): Promise<Shift> {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<Shift[]>(
      `SELECT * FROM posshift WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    const shift = rows[0];
    if (
      !shift ||
      (isOutletPinned(ctx) && ctx.outletId !== shift.outletId) ||
      // A cashier looks back at their own days only.
      (ctx.role === 'cashier' &&
        shift.closedAt &&
        ![shift.openedByUserId, shift.closedByUserId].includes(ctx.userId))
    )
      throw new NotFoundException('Till not found');
    await this.access.outlet(ctx, shift.outletId);
    return shift;
  }

  async move(ctx: TenantContext, id: number, dto: CashMoveDto) {
    const shift = await this.shift(ctx, id);
    const reason = dto.reason.trim();
    if (reason.length < 2) throw new BadRequestException('Give a reason');
    const amount = roundMoney(dto.amount, shift.currency);
    if (amount <= 0) throw new BadRequestException('Enter an amount');
    const made = await this.db
      .transaction(async (conn) => {
        const [known] = await conn.query<RowDataPacket[]>(
          `SELECT shiftId FROM poscashmove WHERE shopId = ? AND clientKey = ?`,
          [ctx.shopId, dto.key],
        );
        if (known[0]) return false;
        await this.hold(conn, shift, shift.id);
        const [res] = await conn.query(
          `INSERT INTO poscashmove (shopId, shiftId, clientKey, direction, amount, reason, userId) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            shift.id,
            dto.key,
            dto.direction,
            amount,
            reason,
            ctx.userId,
          ],
        );
        await noteForBooks(
          conn,
          ctx.shopId,
          'cashmove',
          (res as { insertId: number }).insertId,
          'made',
        );
        return true;
      })
      .catch((err: unknown) => {
        if (isDuplicateKeyError(err)) return false;
        throw err;
      });
    if (made)
      await this.log(ctx, `pos.cash_${dto.direction}`, 'pos_shift', shift.id, {
        amount: String(amount),
        currency: shift.currency,
        reason,
      });
    return this.report(ctx, id);
  }

  // What the count would say, before anything is closed.
  async check(ctx: TenantContext, id: number, dto: CountsDto) {
    const shift = await this.shift(ctx, id);
    const figures = await this.figures(this.ask(), [shift.id], shift.currency);
    return {
      currency: shift.currency,
      methods: this.methods(shift, figures.get(shift.id)!, counted(dto)),
    };
  }

  async close(ctx: TenantContext, id: number, dto: CloseTillDto) {
    const shift = await this.shift(ctx, id);
    const counts = counted(dto);
    if (counts.get('cash') === undefined)
      throw new BadRequestException('Count the cash first');
    const closed = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const [rows] = await conn.query<Shift[]>(
          `SELECT * FROM posshift WHERE id = ? AND shopId = ? FOR UPDATE`,
          [shift.id, ctx.shopId],
        );
        if (rows[0].closedAt) return null;
        // Money on a bill that is not finished could still be taken off again, which
        // would change a count that is already signed.
        const [part] = await conn.query<RowDataPacket[]>(
          `SELECT DISTINCT t.id, t.label FROM pospayment p JOIN postab t ON t.id = p.tabId
            WHERE p.shiftId = ? AND p.shopId = ? AND p.kind = 'payment' AND p.removedAt IS NULL AND t.status = 'open'
              FOR SHARE`,
          [shift.id, ctx.shopId],
        );
        if (part.length)
          throw posProblem(
            'pos_part_paid_bills',
            `${part.length === 1 ? 'One bill is' : `${part.length} bills are`} partly paid. Finish it first, or take the payment off.`,
          );
        const [saving] = await conn.query<RowDataPacket[]>(
          `SELECT 1 FROM pospayment WHERE shiftId = ? AND shopId = ? AND kind = 'refund' AND amount IS NULL
              AND createdAt > NOW(3) - INTERVAL 2 MINUTE`,
          [shift.id, ctx.shopId],
        );
        if (saving.length)
          throw posProblem(
            'pos_busy',
            'A refund is still being saved. Try again in a minute.',
          );
        const ask: Ask = async <T extends RowDataPacket[]>(
          sql: string,
          params: (string | number)[],
        ) => (await conn.query<T>(sql, params))[0];
        const figures = await this.figures(ask, [shift.id], shift.currency);
        const methods = this.methods(shift, figures.get(shift.id)!, counts);
        for (const m of methods)
          await conn.query(
            `INSERT INTO posshiftcount (shiftId, method, expected, counted) VALUES (?, ?, ?, ?)`,
            [shift.id, m.method, m.expected, m.counted],
          );
        await conn.query(
          `UPDATE posshift SET openTillId = NULL, closedAt = NOW(3), closedByUserId = ?, closeNote = ?
            WHERE id = ? AND shopId = ? AND closedAt IS NULL`,
          [ctx.userId, dto.note?.trim() || null, shift.id, ctx.shopId],
        );
        await noteForBooks(conn, ctx.shopId, 'shift', shift.id, 'closed');
        return methods;
      }),
    );
    if (closed)
      await this.log(ctx, 'pos.till_closed', 'pos_shift', shift.id, {
        currency: shift.currency,
        counts: closed.map((m) => ({
          method: m.method,
          expected: m.expected,
          counted: m.counted,
          difference: m.difference,
        })),
        note: dto.note?.trim() || null,
      });
    return this.report(ctx, id);
  }

  // One till, from opening to closing. A cashier does not see what should be in the
  // drawer until it has been counted.
  async report(ctx: TenantContext, id: number) {
    const shift = await this.shift(ctx, id);
    const hidden = ctx.role === 'cashier' && !shift.closedAt;
    const [heads, moves, figures, counts, totals] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT t.name AS till, ot.name AS outlet, s.name, s.displayName, s.timezone, a.name AS opener, b.name AS closer
           FROM posshift h JOIN postill t ON t.id = h.tillId JOIN outlet ot ON ot.id = h.outletId JOIN shop s ON s.id = h.shopId
           LEFT JOIN user a ON a.id = h.openedByUserId LEFT JOIN user b ON b.id = h.closedByUserId
          WHERE h.id = ? AND h.shopId = ?`,
        [shift.id, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT m.direction, m.amount, m.reason, m.createdAt, u.name AS \`by\` FROM poscashmove m LEFT JOIN user u ON u.id = m.userId
          WHERE m.shiftId = ? AND m.shopId = ? ORDER BY m.id`,
        [shift.id, ctx.shopId],
      ),
      this.figures(this.ask(), [shift.id], shift.currency),
      this.countsOf([shift.id]),
      this.totals(ctx.shopId, [shift.id]),
    ]);
    const head = heads[0];
    return {
      id: shift.id,
      outletId: shift.outletId,
      till: head.till as string,
      shop: (head.displayName as string | null) || (head.name as string),
      outlet: head.outlet as string,
      timezone: head.timezone as string,
      currency: shift.currency,
      openedAt: shift.openedAt,
      openedBy: head.opener as string | null,
      closedAt: shift.closedAt,
      closedBy: head.closer as string | null,
      note: shift.closeNote,
      openingCash: String(Number(shift.openingCash)),
      rounding: hidden
        ? '0'
        : text(figures.get(shift.id)!.rounding, shift.currency),
      moves: moves.map((m) => ({
        direction: m.direction as 'in' | 'out',
        amount: String(Number(m.amount)),
        reason: m.reason as string,
        by: m.by as string | null,
        at: m.createdAt as Date,
      })),
      hidden,
      methods: hidden
        ? []
        : shift.closedAt
          ? this.stored(shift, figures.get(shift.id)!, counts)
          : this.methods(shift, figures.get(shift.id)!, new Map()),
      ...(hidden ? NOTHING : totals),
    };
  }

  // Every till that was opened at a branch on one day of the shop's own clock.
  async day(ctx: TenantContext, requestedOutletId?: number, date?: string) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT timezone, currency FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const timezone = shop.timezone as string;
    const day = date ?? todayIn(timezone);
    const shifts = await this.db.query<
      (Shift & { till: string; opener: string | null; closer: string | null })[]
    >(
      `SELECT h.*, t.name AS till, a.name AS opener, b.name AS closer FROM posshift h JOIN postill t ON t.id = h.tillId
         LEFT JOIN user a ON a.id = h.openedByUserId LEFT JOIN user b ON b.id = h.closedByUserId
        WHERE h.shopId = ? AND h.outletId = ? AND h.openedAt >= ? AND h.openedAt < ? ORDER BY h.id`,
      [
        ctx.shopId,
        outletId,
        zonedTimeToUtc(day, 0, timezone),
        zonedTimeToUtc(addDays(day, 1), 0, timezone),
      ],
    );
    // A shop that changed its currency during the day gets one sum per currency.
    const currencies = shifts.length
      ? [...new Set(shifts.map((s) => s.currency))]
      : [shop.currency as string];
    const counts = await this.countsOf(shifts.map((s) => s.id));
    const linesOf = new Map<number, MethodLine[]>();
    const sums = await Promise.all(
      currencies.map(async (currency) => {
        const mine = shifts.filter((s) => s.currency === currency);
        const ids = mine.map((s) => s.id);
        const [figures, totals] = await Promise.all([
          this.figures(this.ask(), ids, currency),
          this.totals(ctx.shopId, ids),
        ]);
        for (const s of mine)
          linesOf.set(
            s.id,
            s.closedAt
              ? this.stored(s, figures.get(s.id)!, counts)
              : this.methods(s, figures.get(s.id)!, new Map()),
          );
        const all = [...figures.values()];
        const total = (list: number[]) => list.reduce((a, b) => a + b, 0);
        return {
          currency,
          methods: addUp(
            mine.map((s) => linesOf.get(s.id)!),
            currency,
          ),
          openingCash: text(
            total(mine.map((s) => minor(s.openingCash, currency))),
            currency,
          ),
          cashIn: text(total(all.map((f) => f.cashIn)), currency),
          cashOut: text(total(all.map((f) => f.cashOut)), currency),
          rounding: text(total(all.map((f) => f.rounding)), currency),
          ...totals,
        };
      }),
    );
    return {
      date: day,
      timezone,
      sums,
      shifts: shifts.map((s) => {
        const cash = linesOf.get(s.id)!.find((m) => m.method === 'cash')!;
        return {
          id: s.id,
          till: s.till,
          currency: s.currency,
          openedAt: s.openedAt,
          openedBy: s.opener,
          closedAt: s.closedAt,
          closedBy: s.closer,
          expected: cash.expected,
          counted: cash.counted,
          difference: cash.difference,
        };
      }),
    };
  }

  // ---------------------------------------------------------------- the sums

  private ask(): Ask {
    return <T extends RowDataPacket[]>(
      sql: string,
      params: (string | number)[],
    ) => this.db.query<T>(sql, params);
  }

  private async figures(
    ask: Ask,
    ids: number[],
    currency: string,
  ): Promise<Map<number, Figures>> {
    const out = new Map<number, Figures>(
      ids.map((id) => [
        id,
        {
          taken: new Map(),
          refunded: new Map(),
          cashIn: 0,
          cashOut: 0,
          rounding: 0,
        },
      ]),
    );
    if (!ids.length) return out;
    const marks = ids.map(() => '?').join(', ');
    const money = await ask<RowDataPacket[]>(
      `SELECT shiftId, kind, method, SUM(amount) AS amount, COALESCE(SUM(roundingAmount), 0) AS rounding FROM pospayment
        WHERE shiftId IN (${marks}) AND removedAt IS NULL AND amount IS NOT NULL GROUP BY shiftId, kind, method`,
      ids,
    );
    for (const r of money) {
      const f = out.get(r.shiftId as number)!;
      const rounding = minor(r.rounding as string, currency);
      (r.kind === 'refund' ? f.refunded : f.taken).set(
        r.method as string,
        minor(r.amount as string, currency) + rounding,
      );
      f.rounding += r.kind === 'refund' ? -rounding : rounding;
    }
    const moves = await ask<RowDataPacket[]>(
      `SELECT shiftId, direction, SUM(amount) AS amount FROM poscashmove WHERE shiftId IN (${marks}) GROUP BY shiftId, direction`,
      ids,
    );
    for (const r of moves)
      out.get(r.shiftId as number)![
        r.direction === 'in' ? 'cashIn' : 'cashOut'
      ] = minor(r.amount as string, currency);
    return out;
  }

  private methods(
    shift: PosshiftRow,
    f: Figures,
    counts: Map<string, number>,
  ): MethodLine[] {
    const { currency } = shift;
    return POS_WAYS.filter(
      (m) =>
        m === 'cash' || f.taken.has(m) || f.refunded.has(m) || counts.get(m),
    ).map((method) => {
      const taken = f.taken.get(method) ?? 0;
      const refunded = f.refunded.get(method) ?? 0;
      const expected =
        taken -
        refunded +
        (method === 'cash'
          ? minor(shift.openingCash, currency) + f.cashIn - f.cashOut
          : 0);
      const typed = counts.get(method);
      const count = typed === undefined ? null : minor(typed, currency);
      return line(method, taken, refunded, expected, count, currency);
    });
  }

  // A closed till shows what was written down when it was closed.
  private stored(
    shift: PosshiftRow,
    f: Figures,
    counts: RowDataPacket[],
  ): MethodLine[] {
    return counts
      .filter((c) => c.shiftId === shift.id)
      .sort((a, b) => order(a.method as string) - order(b.method as string))
      .map((c) =>
        line(
          c.method as string,
          f.taken.get(c.method as string) ?? 0,
          f.refunded.get(c.method as string) ?? 0,
          minor(c.expected as string, shift.currency),
          c.counted === null
            ? null
            : minor(c.counted as string, shift.currency),
          shift.currency,
        ),
      );
  }

  private countsOf(ids: number[]): Promise<RowDataPacket[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.db.query<RowDataPacket[]>(
      `SELECT * FROM posshiftcount WHERE shiftId IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
  }

  // Sales count where their last payment was taken, so a bill paid on two tills is one
  // sale on one report.
  private async totals(shopId: number, ids: number[]) {
    if (!ids.length) return NOTHING;
    const marks = ids.map(() => '?').join(', ');
    const [sales, refunds, staff] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(o.total), 0) AS total, COALESCE(SUM(o.discountAmount), 0) AS discounts,
                COALESCE(SUM(o.taxAmount), 0) AS tax
           FROM \`order\` o
           JOIN pospayment p ON p.tabId = o.posTabId AND p.shiftId IN (${marks})
          WHERE o.shopId = ? AND o.awaitingPayment = 0
            AND p.id = (SELECT MAX(x.id) FROM pospayment x WHERE x.tabId = o.posTabId AND x.kind = 'payment' AND x.removedAt IS NULL)`,
        [...ids, shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(DISTINCT COALESCE(returnId, -id)) AS n, COALESCE(SUM(amount), 0) AS total FROM pospayment
          WHERE shopId = ? AND shiftId IN (${marks}) AND kind = 'refund' AND amount IS NOT NULL`,
        [shopId, ...ids],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT u.name, SUM(p.amount + COALESCE(p.roundingAmount, 0)) AS taken FROM pospayment p LEFT JOIN user u ON u.id = p.userId
          WHERE p.shopId = ? AND p.shiftId IN (${marks}) AND p.kind = 'payment' AND p.removedAt IS NULL
          GROUP BY p.userId, u.name ORDER BY taken DESC`,
        [shopId, ...ids],
      ),
    ]);
    const s = sales[0];
    return {
      sales: { count: Number(s.n), total: String(Number(s.total)) },
      discounts: String(Number(s.discounts)),
      tax: String(Number(s.tax)),
      refunds: {
        count: Number(refunds[0].n),
        total: String(Number(refunds[0].total)),
      },
      staff: staff.map((p) => ({
        name: p.name as string | null,
        taken: String(Number(p.taken)),
      })),
    };
  }

  private log(
    ctx: TenantContext,
    action: string,
    entityType: string,
    entityId: number,
    after: Record<string, unknown>,
  ) {
    return this.auditLog.logCtx(ctx, { action, entityType, entityId, after });
  }
}

const NOTHING = {
  sales: { count: 0, total: '0' },
  discounts: '0',
  tax: '0',
  refunds: { count: 0, total: '0' },
  staff: [] as { name: string | null; taken: string }[],
};

const order = (method: string) => POS_WAYS.indexOf(method as PosWay);
const minor = (amount: string | number, currency: string) =>
  toMinorUnits(Number(amount), currency);
const text = (amount: number, currency: string) =>
  String(roundMoney(amount / toMinorUnits(1, currency), currency));
const counted = (dto: CountsDto) =>
  new Map<string, number>(dto.counts.map((c) => [c.method, c.counted]));

const line = (
  method: string,
  taken: number,
  refunded: number,
  expected: number,
  count: number | null,
  currency: string,
): MethodLine => ({
  method,
  taken: text(taken, currency),
  refunded: text(refunded, currency),
  expected: text(expected, currency),
  counted: count === null ? null : text(count, currency),
  difference: count === null ? null : text(count - expected, currency),
});

function addUp(lists: MethodLine[][], currency: string): MethodLine[] {
  return POS_WAYS.flatMap((method) => {
    const all = lists.flat().filter((m) => m.method === method);
    if (!all.length) return [];
    const sum = (pick: (m: MethodLine) => string | null) =>
      all.reduce((n, m) => n + minor(pick(m) ?? 0, currency), 0);
    const done = all.filter((m) => m.counted !== null);
    return [
      {
        method,
        taken: text(
          sum((m) => m.taken),
          currency,
        ),
        refunded: text(
          sum((m) => m.refunded),
          currency,
        ),
        expected: text(
          sum((m) => m.expected),
          currency,
        ),
        // Only when every till of the day was counted: half a count says nothing.
        counted:
          done.length === all.length
            ? text(
                sum((m) => m.counted),
                currency,
              )
            : null,
        difference:
          done.length === all.length
            ? text(
                sum((m) => m.difference),
                currency,
              )
            : null,
      },
    ];
  });
}
