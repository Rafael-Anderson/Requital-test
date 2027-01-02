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
import { AuditLogService } from '../audit-log/audit-log.service';
import { assertDays } from '../buying/buying-catalogue.service';
import { normaliseScanUpload } from '../common/scan-upload';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { minorOf } from '../company-sales/company-rules';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { StorageService } from '../storage/storage.service';
import { BookCoreService, type BookShop } from './book-core.service';
import {
  addMonths,
  lastDayOfMonth,
  monthsDone,
  straightLine,
} from './book-lines';
import { noteForBooks } from './book-note';
import type {
  AssetDto,
  CostDto,
  ExpenseDto,
  ListDto,
  LoanDto,
  LoanPaymentDto,
  PaidBackDto,
  RepeatingDto,
  SellAssetDto,
  SpreadDto,
} from './books.dto';
import { assetLost, type Source } from './paper-docs';

type Row = RowDataPacket;
type Values = Record<string, string | number | Date | null>;
const PAGE = 50;
// A cost that was forgotten for years does not fill the list in one night.
const MOST_AT_ONCE = 24;

// The papers a person adds in the books, and the word for each in a message.
const PAPERS = {
  expense: 'Cost',
  spreadcost: 'Cost',
  asset: 'Item',
  loan: 'Loan',
  loanpayment: 'Payment',
  moneymove: 'Move',
} as const;
type Paper = keyof typeof PAPERS;

// The same day of another month, or its last day when the month is shorter.
export function monthsLater(day: string, months: number): string {
  const month = addMonths(day.slice(0, 7), months);
  const wanted = `${month}-${day.slice(8)}`;
  const last = lastDayOfMonth(month);
  return wanted > last ? last : wanted;
}

// Costs, things the shop owns and loans. We write down what happened; nothing here moves
// money.
@Injectable()
export class CostsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
  ) {}

  // ---- what every paper needs ----

  private assertDay(shop: BookShop, day: string, canBeBefore = false) {
    assertDays(day);
    if (day > shop.today)
      throw new BadRequestException('That day is still to come');
    if (!canBeBefore && day < shop.startDate!)
      throw new BadRequestException(
        'That is before your books started. It belongs to the opening balances.',
      );
  }

  // A branch, label or person of another shop answers the same as one that is not there.
  async assertOwn(
    shopId: number,
    p: {
      outletId?: number | null;
      labelId?: number | null;
      staffUserId?: number | null;
    },
  ) {
    const looks: [number | null | undefined, string, string][] = [
      [
        p.outletId,
        'SELECT 1 FROM outlet WHERE id = ? AND shopId = ?',
        'Branch',
      ],
      [
        p.labelId,
        'SELECT 1 FROM booklabel WHERE id = ? AND shopId = ? AND archivedAt IS NULL',
        'Label',
      ],
      [
        p.staffUserId,
        'SELECT 1 FROM user WHERE id = ? AND shopId = ?',
        'Person',
      ],
    ];
    for (const [id, sql, what] of looks) {
      if (!id) continue;
      const [r] = await this.db.query<Row[]>(sql, [id, shopId]);
      if (!r) throw new NotFoundException(`${what} not found`);
    }
  }

  // What was paid, with its tax taken out. For tax the shop works out itself ("reverse")
  // the amount paid has none in it.
  private amounts(
    dto: Pick<CostDto, 'total' | 'taxKind' | 'taxRate' | 'taxAmount'>,
    currency: string,
  ) {
    const f = minorUnitFactor(currency);
    const total = minorOf(String(dto.total), currency);
    if (total <= 0) throw new BadRequestException('Enter what was paid');
    const rate = ['standard', 'reverse'].includes(dto.taxKind)
      ? (dto.taxRate ?? 5)
      : 0;
    const given =
      dto.taxAmount === undefined || !rate
        ? null
        : minorOf(String(dto.taxAmount), currency);
    const tax =
      given ??
      Math.round(
        dto.taxKind === 'reverse'
          ? (total * rate) / 100
          : (total * rate) / (100 + rate),
      );
    if (dto.taxKind !== 'reverse' && tax >= total)
      throw new BadRequestException('The tax is more than what was paid');
    return {
      net: (dto.taxKind === 'reverse' ? total : total - tax) / f,
      tax: tax / f,
      total: total / f,
      rate,
    };
  }

  private costValues(dto: CostDto, shop: BookShop): Values {
    const currency = dto.currency ?? shop.currency;
    const a = this.amounts(dto, currency);
    return {
      category: dto.category,
      description: dto.description.trim(),
      netAmount: a.net,
      taxAmount: a.tax,
      total: a.total,
      currency,
      taxKind: dto.taxKind,
      taxRate: a.rate,
      paidWith: dto.paidWith,
      outletId: dto.outletId ?? null,
      labelId: dto.labelId ?? null,
    };
  }

  private async insert(conn: PoolConnection, table: string, v: Values) {
    const keys = Object.keys(v);
    const [r] = await conn.query<ResultSetHeader>(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
      Object.values(v),
    );
    return r.insertId;
  }

  // One press is one paper: the same key again gives back the first one.
  async once(
    table: Paper | 'repeatingcost',
    shopId: number,
    clientKey: string,
    make: (conn: PoolConnection) => Promise<number>,
  ): Promise<{ id: number; isNew: boolean }> {
    try {
      return { id: await this.db.transaction(make), isNew: true };
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const [have] = await this.db.query<Row[]>(
        `SELECT id FROM ${table} WHERE shopId = ? AND clientKey = ?`,
        [shopId, clientKey],
      );
      if (!have) throw e;
      return { id: have.id as number, isNew: false };
    }
  }

  private async nextNumber(conn: PoolConnection, shopId: number) {
    await conn.query(
      `UPDATE booksetting SET lastExpenseNumber = LAST_INSERT_ID(lastExpenseNumber + 1) WHERE shopId = ?`,
      [shopId],
    );
    const [[r]] = await conn.query<Row[]>(`SELECT LAST_INSERT_ID() AS n`);
    return `E-${String(r.n).padStart(5, '0')}`;
  }

  // Noon of that day at the shop, never before the books begin.
  noonOf(shop: BookShop, day: string) {
    const at = this.core.startOf(day, shop.timezone).getTime() + 43_200_000;
    return new Date(Math.max(at, shop.start!.getTime()));
  }

  private async log(
    ctx: TenantContext,
    action: string,
    entityType: string,
    entityId: number,
    after: Record<string, unknown>,
  ) {
    await this.audit.logCtx(ctx, {
      action: `books.${action}`,
      entityType,
      entityId,
      after,
    });
  }

  // ---- costs ----

  async expenses(ctx: TenantContext, q: ListDto) {
    const shop = await this.core.assertStarted(ctx);
    const where = [`e.shopId = ?`];
    const params: (string | number)[] = [ctx.shopId];
    const add = (sql: string, ...p: (string | number)[]) => {
      where.push(sql);
      params.push(...p);
    };
    if (q.from) add('e.spentOn >= ?', q.from);
    if (q.to) add('e.spentOn <= ?', q.to);
    if (q.outletId) add('e.outletId = ?', q.outletId);
    if (q.labelId) add('e.labelId = ?', q.labelId);
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`;
      add(
        '(e.description LIKE ? OR e.paidTo LIKE ? OR e.number LIKE ? OR e.receiptNumber LIKE ?)',
        like,
        like,
        like,
        like,
      );
    }
    if (q.only === 'waiting')
      add(`e.status = 'waiting' AND e.voidedAt IS NULL`);
    if (q.only === 'staff')
      add(
        `e.paidWith = 'staff' AND e.paidBackOn IS NULL AND e.voidedAt IS NULL AND e.status = 'saved'`,
      );
    const page = q.page ?? 1;
    const [rows, [n], sums] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT ${EXPENSE} WHERE ${where.join(' AND ')} ORDER BY e.spentOn DESC, e.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        params,
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n FROM expense e WHERE ${where.join(' AND ')}`,
        params,
      ),
      this.db.query<Row[]>(
        `SELECT e.currency, SUM(e.total) AS total, SUM(e.taxAmount) AS tax FROM expense e
          WHERE ${where.join(' AND ')} AND e.voidedAt IS NULL AND e.status = 'saved' GROUP BY e.currency`,
        params,
      ),
    ]);
    return {
      currency: shop.currency,
      items: rows.map(expenseOf),
      total: Number(n.n),
      page,
      pageSize: PAGE,
      // One line for each currency: they are never added together.
      sums: sums.map((s) => ({
        currency: s.currency as string,
        total: trimDecimal(s.total as string),
        tax: trimDecimal(s.tax as string),
      })),
    };
  }

  async expense(ctx: TenantContext, id: number) {
    await this.core.assertStarted(ctx);
    const [r] = await this.db.query<Row[]>(
      `SELECT ${EXPENSE} WHERE e.id = ? AND e.shopId = ?`,
      [id, ctx.shopId],
    );
    if (!r) throw new NotFoundException('Cost not found');
    return expenseOf(r);
  }

  private async expenseValues(
    ctx: TenantContext,
    shop: BookShop,
    dto: ExpenseDto,
  ): Promise<Values> {
    this.assertDay(shop, dto.spentOn);
    if (dto.paidWith === 'staff' && !dto.staffUserId)
      throw new BadRequestException('Choose who paid with their own money');
    const staffUserId = dto.paidWith === 'staff' ? dto.staffUserId! : null;
    await this.assertOwn(ctx.shopId, { ...dto, staffUserId });
    return {
      ...this.costValues(dto, shop),
      spentOn: dto.spentOn,
      staffUserId,
      paidTo: dto.paidTo?.trim() || null,
      paidToTrn: dto.paidToTrn?.trim() || null,
      receiptNumber: dto.receiptNumber?.trim() || null,
    };
  }

  async addExpense(ctx: TenantContext, dto: ExpenseDto) {
    const shop = await this.core.assertStarted(ctx);
    const v = await this.expenseValues(ctx, shop, dto);
    const { id, isNew } = await this.once(
      'expense',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        const made = await this.insert(conn, 'expense', {
          shopId: ctx.shopId,
          clientKey: dto.clientKey,
          number: await this.nextNumber(conn, ctx.shopId),
          createdByUserId: ctx.userId,
          ...v,
        });
        await noteForBooks(conn, ctx.shopId, 'expense', made, 'saved');
        return made;
      },
    );
    if (isNew)
      await this.log(ctx, 'cost_added', 'expense', id, {
        total: v.total,
        currency: v.currency,
        category: v.category,
      });
    return this.expense(ctx, id);
  }

  // A repeating cost of this month, looked at by a person.
  async confirmExpense(ctx: TenantContext, id: number, dto: ExpenseDto) {
    const shop = await this.core.assertStarted(ctx);
    const v = await this.expenseValues(ctx, shop, dto);
    await this.expense(ctx, id);
    await this.db.transaction(async (conn) => {
      const [r] = await conn.query<ResultSetHeader>(
        `UPDATE expense SET status = 'saved', ${Object.keys(v)
          .map((k) => `${k} = ?`)
          .join(
            ', ',
          )} WHERE id = ? AND shopId = ? AND status = 'waiting' AND voidedAt IS NULL`,
        [...Object.values(v), id, ctx.shopId],
      );
      if (!r.affectedRows)
        throw new ConflictException('This cost was saved already');
      await noteForBooks(conn, ctx.shopId, 'expense', id, 'saved');
    });
    await this.log(ctx, 'cost_added', 'expense', id, {
      total: v.total,
      currency: v.currency,
      category: v.category,
    });
    return this.expense(ctx, id);
  }

  async paidBack(ctx: TenantContext, id: number, dto: PaidBackDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.paidOn);
    const e = await this.expense(ctx, id);
    if (e.paidWith !== 'staff')
      throw new BadRequestException('The shop paid this cost itself');
    await this.db.transaction(async (conn) => {
      const [r] = await conn.query<ResultSetHeader>(
        `UPDATE expense SET paidBackOn = ?, paidBackWith = ?
          WHERE id = ? AND shopId = ? AND paidWith = 'staff' AND status = 'saved' AND paidBackOn IS NULL AND voidedAt IS NULL`,
        [dto.paidOn, dto.paidWith, id, ctx.shopId],
      );
      if (!r.affectedRows)
        throw new ConflictException('This was paid back already');
      await noteForBooks(conn, ctx.shopId, 'paidback', id, 'made');
    });
    await this.log(ctx, 'staff_paid_back', 'expense', id, {
      total: e.total,
      currency: e.currency,
    });
    return this.expense(ctx, id);
  }

  // Something was typed wrong: it stays in the list, crossed out, and the books get an
  // entry that turns it round.
  async voidRow(
    ctx: TenantContext,
    table: Paper,
    source: Source,
    id: number,
    reason: string | null,
  ) {
    await this.core.assertStarted(ctx);
    const [have] = await this.db.query<Row[]>(
      `SELECT id FROM ${table} WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!have) throw new NotFoundException(`${PAPERS[table]} not found`);
    await this.db.transaction(async (conn) => {
      const [r] = await conn.query<ResultSetHeader>(
        `UPDATE ${table} SET voidedAt = NOW(3), voidedByUserId = ?, voidReason = ? WHERE id = ? AND shopId = ? AND voidedAt IS NULL`,
        [ctx.userId, reason, id, ctx.shopId],
      );
      if (!r.affectedRows)
        throw new ConflictException('This was taken back already');
      await noteForBooks(conn, ctx.shopId, source, id, 'voided');
      if (table === 'expense')
        await noteForBooks(conn, ctx.shopId, 'paidback', id, 'voided');
      if (table === 'loan') {
        const [paid] = await conn.query<Row[]>(
          `SELECT id FROM loanpayment WHERE loanId = ? AND shopId = ? AND voidedAt IS NULL ORDER BY id`,
          [id, ctx.shopId],
        );
        for (const p of paid)
          await noteForBooks(
            conn,
            ctx.shopId,
            'loanpayment',
            p.id as number,
            'loan_voided',
          );
      }
    });
    await this.log(ctx, 'taken_back', table, id, { reason });
    return { id, voided: true };
  }

  voidLoan(ctx: TenantContext, id: number) {
    return this.voidRow(ctx, 'loan', 'loan', id, null);
  }

  // ---- the photo of a receipt ----

  async saveFile(ctx: TenantContext, id: number, file: Express.Multer.File) {
    await this.expense(ctx, id);
    const input = await normaliseScanUpload(file.buffer);
    const key = await this.storage.savePrivate(
      ctx.shopId,
      'expenses',
      input.buffer,
      input.kind,
    );
    await this.db.execute(
      `UPDATE expense SET fileName = ?, fileType = ? WHERE id = ? AND shopId = ?`,
      [key, input.kind, id, ctx.shopId],
    );
    return this.expense(ctx, id);
  }

  async file(ctx: TenantContext, id: number) {
    await this.core.assertStarted(ctx);
    const [r] = await this.db.query<Row[]>(
      `SELECT fileName FROM expense WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!r?.fileName) throw new NotFoundException('File not found');
    return this.storage.readPrivate(
      ctx.shopId,
      'expenses',
      r.fileName as string,
    );
  }

  // ---- costs that come back ----

  async repeating(ctx: TenantContext) {
    await this.core.assertStarted(ctx);
    const rows = await this.db.query<Row[]>(
      `SELECT r.*, o.name AS outletName, l.name AS labelName, ${day('r', 'firstOn', 'nextOn', 'endsOn')} FROM repeatingcost r
         LEFT JOIN outlet o ON o.id = r.outletId LEFT JOIN booklabel l ON l.id = r.labelId
        WHERE r.shopId = ? ORDER BY r.stoppedAt IS NOT NULL, r.nextOn IS NULL, r.nextOn, r.id`,
      [ctx.shopId],
    );
    return {
      items: rows.map((r) => ({
        ...costOf(r),
        everyMonths: r.everyMonths as number,
        firstOn: r.firstOnDay as string,
        nextOn: r.nextOnDay as string | null,
        endsOn: r.endsOnDay as string | null,
        stopped: r.stoppedAt !== null,
      })),
    };
  }

  async addRepeating(ctx: TenantContext, dto: RepeatingDto) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(dto.firstOn, dto.endsOn);
    if (dto.firstOn < shop.startDate!)
      throw new BadRequestException(
        'Choose a first day after your books started',
      );
    if (dto.endsOn && dto.endsOn < dto.firstOn)
      throw new BadRequestException('The last day is before the first day');
    if (dto.paidWith === 'staff')
      throw new BadRequestException(
        'A repeating cost is paid by the shop or the owner',
      );
    await this.assertOwn(ctx.shopId, dto);
    const v = this.costValues(dto, shop);
    const { id } = await this.once(
      'repeatingcost',
      ctx.shopId,
      dto.clientKey,
      (conn) =>
        this.insert(conn, 'repeatingcost', {
          shopId: ctx.shopId,
          clientKey: dto.clientKey,
          ...v,
          everyMonths: dto.everyMonths,
          firstOn: dto.firstOn,
          nextOn: dto.firstOn,
          endsOn: dto.endsOn ?? null,
          createdByUserId: ctx.userId,
        }),
    );
    await this.makeRepeating(shop);
    return { id };
  }

  async stopRepeating(ctx: TenantContext, id: number) {
    await this.core.assertStarted(ctx);
    const r = await this.db.execute(
      `UPDATE repeatingcost SET stoppedAt = COALESCE(stoppedAt, NOW(3)) WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!r.affectedRows) throw new NotFoundException('Cost not found');
    return { id, stopped: true };
  }

  // Puts the cost of each day that came in the list "to look at". It counts once a person
  // said that it was paid.
  async makeRepeating(shop: BookShop) {
    const due = await this.db.query<Row[]>(
      `SELECT id FROM repeatingcost WHERE shopId = ? AND stoppedAt IS NULL AND nextOn <= ? ORDER BY id`,
      [shop.id, shop.today],
    );
    for (const { id } of due)
      for (let i = 0; i < MOST_AT_ONCE; i += 1)
        if (!(await this.makeNext(shop, id as number))) break;
  }

  private makeNext(shop: BookShop, id: number): Promise<boolean> {
    return this.db.transaction(async (conn) => {
      const [[r]] = await conn.query<Row[]>(
        `SELECT r.*, ${day('r', 'firstOn', 'nextOn', 'endsOn')} FROM repeatingcost r
          WHERE r.id = ? AND r.shopId = ? AND r.stoppedAt IS NULL AND r.nextOn <= ? FOR UPDATE`,
        [id, shop.id, shop.today],
      );
      if (!r) return false;
      const first = r.firstOnDay as string;
      const on = r.nextOnDay as string;
      const every = r.everyMonths as number;
      const apart =
        (Number(on.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
        Number(on.slice(5, 7)) -
        Number(first.slice(5, 7));
      const next = monthsLater(first, apart + every);
      await this.insert(conn, 'expense', {
        shopId: shop.id,
        clientKey: `repeat-${id}-${on}`,
        number: await this.nextNumber(conn, shop.id),
        status: 'waiting',
        spentOn: on,
        category: r.category as string,
        description: r.description as string,
        netAmount: r.netAmount as string,
        taxAmount: r.taxAmount as string,
        total: r.total as string,
        currency: r.currency as string,
        taxKind: r.taxKind as string,
        taxRate: r.taxRate as string,
        paidWith: r.paidWith as string,
        outletId: r.outletId as number | null,
        labelId: r.labelId as number | null,
        repeatingId: id,
      });
      const ends = r.endsOnDay as string | null;
      await conn.query(`UPDATE repeatingcost SET nextOn = ? WHERE id = ?`, [
        ends && next > ends ? null : next,
        id,
      ]);
      return true;
    });
  }

  // ---- costs over months ----

  async spreads(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const rows = await this.db.query<Row[]>(
      `SELECT s.*, o.name AS outletName, l.name AS labelName, ${day('s', 'paidOn')} FROM spreadcost s
         LEFT JOIN outlet o ON o.id = s.outletId LEFT JOIN booklabel l ON l.id = s.labelId
        WHERE s.shopId = ? ORDER BY s.voidedAt IS NOT NULL, s.paidOn DESC, s.id DESC`,
      [ctx.shopId],
    );
    return {
      items: rows.map((r) => {
        const currency = r.currency as string;
        const f = minorUnitFactor(currency);
        const net = minorOf(r.netAmount as string, currency);
        const months = r.months as number;
        const done = monthsDone(r.firstMonth as string, months, shop.today);
        const used = straightLine(net, months, done);
        return {
          ...costOf(r),
          paidOn: r.paidOnDay as string,
          firstMonth: r.firstMonth as string,
          months,
          monthsDone: done,
          used: String(used / f),
          left: String((net - used) / f),
          perMonth: String(roundMoney(net / f / months, currency)),
          voided: r.voidedAt !== null,
        };
      }),
    };
  }

  async addSpread(ctx: TenantContext, dto: SpreadDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.paidOn, true);
    if (dto.paidWith === 'staff')
      throw new BadRequestException('Add this as a cost that staff paid first');
    if (dto.months < 2)
      throw new BadRequestException('Choose two months or more');
    await this.assertOwn(ctx.shopId, dto);
    const v = this.costValues(dto, shop);
    const { id, isNew } = await this.once(
      'spreadcost',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        const made = await this.insert(conn, 'spreadcost', {
          shopId: ctx.shopId,
          clientKey: dto.clientKey,
          ...v,
          paidOn: dto.paidOn,
          firstMonth: dto.firstMonth,
          months: dto.months,
          createdByUserId: ctx.userId,
        });
        await noteForBooks(
          conn,
          ctx.shopId,
          'spread',
          made,
          'made',
          this.noonOf(shop, dto.paidOn),
        );
        return made;
      },
    );
    if (isNew)
      await this.log(ctx, 'cost_spread', 'spreadcost', id, {
        total: v.total,
        currency: v.currency,
        months: dto.months,
      });
    return { id };
  }

  // ---- things the shop owns ----

  async assets(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const rows = await this.db.query<Row[]>(
      `SELECT a.*, o.name AS outletName, ${day('a', 'boughtOn', 'soldOn')} FROM asset a LEFT JOIN outlet o ON o.id = a.outletId
        WHERE a.shopId = ? ORDER BY a.voidedAt IS NOT NULL, a.soldOn IS NOT NULL, a.boughtOn DESC, a.id DESC`,
      [ctx.shopId],
    );
    return {
      items: rows.map((a) => {
        const currency = a.currency as string;
        const f = minorUnitFactor(currency);
        const m = (v: unknown) => minorOf(v as string, currency);
        const bought = a.boughtOnDay as string;
        const lost = assetLost(
          {
            cost: m(a.cost),
            leftover: m(a.leftover),
            months: a.months as number,
            bought,
            sold: a.soldOnDay as string | null,
            lostBefore: m(a.lostBefore),
            from: bought < shop.startDate! ? shop.startDate : null,
          },
          shop.today,
        );
        return {
          id: a.id as number,
          name: a.name as string,
          boughtOn: bought,
          currency,
          cost: trimDecimal(a.cost as string),
          taxAmount: trimDecimal(a.taxAmount as string),
          leftover: trimDecimal(a.leftover as string),
          months: a.months as number,
          lost: String(lost / f),
          worth: String((m(a.cost) - lost) / f),
          perMonth: String(
            roundMoney(
              (m(a.cost) - m(a.leftover)) / f / (a.months as number),
              currency,
            ),
          ),
          outletId: a.outletId as number | null,
          outletName: (a.outletName as string | null) ?? null,
          soldOn: a.soldOnDay as string | null,
          soldFor: trimDecimal(a.soldFor as string | null),
          voided: a.voidedAt !== null,
        };
      }),
    };
  }

  async addAsset(ctx: TenantContext, dto: AssetDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.boughtOn, true);
    if (dto.paidWith === 'staff')
      throw new BadRequestException('Choose how the shop paid');
    await this.assertOwn(ctx.shopId, dto);
    const currency = dto.currency ?? shop.currency;
    const a = this.amounts(dto, currency);
    const early = dto.boughtOn < shop.startDate!;
    const leftover = roundMoney(dto.leftover ?? 0, currency);
    const lostBefore = roundMoney(dto.lostBefore ?? 0, currency);
    if (leftover > a.net)
      throw new BadRequestException(
        'What it is worth at the end is more than it cost',
      );
    if (lostBefore && !early)
      throw new BadRequestException(
        'Only something from before your books started has lost value already',
      );
    if (lostBefore > a.net - leftover)
      throw new BadRequestException('It cannot have lost more than that');
    const { id, isNew } = await this.once(
      'asset',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        const made = await this.insert(conn, 'asset', {
          shopId: ctx.shopId,
          clientKey: dto.clientKey,
          name: dto.name.trim(),
          boughtOn: dto.boughtOn,
          cost: a.net,
          taxAmount: a.tax,
          taxKind: dto.taxKind,
          taxRate: a.rate,
          currency,
          paidWith: dto.paidWith,
          months: dto.months,
          leftover,
          lostBefore,
          outletId: dto.outletId ?? null,
          createdByUserId: ctx.userId,
        });
        await noteForBooks(
          conn,
          ctx.shopId,
          'asset',
          made,
          'made',
          this.noonOf(shop, dto.boughtOn),
        );
        return made;
      },
    );
    if (isNew)
      await this.log(ctx, 'asset_added', 'asset', id, {
        cost: a.net,
        currency,
        months: dto.months,
      });
    return { id };
  }

  async sellAsset(ctx: TenantContext, id: number, dto: SellAssetDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.soldOn);
    const [a] = await this.db.query<Row[]>(
      `SELECT currency, ${day('a', 'boughtOn')} FROM asset a WHERE a.id = ? AND a.shopId = ?`,
      [id, ctx.shopId],
    );
    if (!a) throw new NotFoundException('Item not found');
    if (dto.soldOn < (a.boughtOnDay as string))
      throw new BadRequestException('It was bought after that day');
    const currency = a.currency as string;
    const soldFor = roundMoney(dto.soldFor, currency);
    const tax = roundMoney(dto.taxAmount ?? 0, currency);
    if (tax > soldFor)
      throw new BadRequestException('The tax is more than what you got');
    await this.db.transaction(async (conn) => {
      const [r] = await conn.query<ResultSetHeader>(
        `UPDATE asset SET soldOn = ?, soldFor = ?, soldTaxAmount = ?, soldInto = ? WHERE id = ? AND shopId = ? AND soldOn IS NULL AND voidedAt IS NULL`,
        [dto.soldOn, soldFor, tax, dto.paidInto, id, ctx.shopId],
      );
      if (!r.affectedRows) throw new ConflictException('It is sold already');
      await noteForBooks(
        conn,
        ctx.shopId,
        'asset',
        id,
        'sold',
        this.noonOf(shop, dto.soldOn),
      );
    });
    await this.log(ctx, 'asset_sold', 'asset', id, { soldFor, currency });
    return { id };
  }

  // ---- loans ----

  async loans(ctx: TenantContext) {
    await this.core.assertStarted(ctx);
    const [loans, paid] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT l.*, ${day('l', 'takenOn')} FROM loan l WHERE l.shopId = ? ORDER BY l.voidedAt IS NOT NULL, l.takenOn DESC, l.id DESC`,
        [ctx.shopId],
      ),
      this.db.query<Row[]>(
        `SELECT p.*, ${day('p', 'paidOn')} FROM loanpayment p WHERE p.shopId = ? ORDER BY p.paidOn DESC, p.id DESC`,
        [ctx.shopId],
      ),
    ]);
    return {
      items: loans.map((l) => {
        const currency = l.currency as string;
        const mine = paid.filter((p) => p.loanId === l.id);
        const back = mine
          .filter((p) => p.voidedAt === null)
          .reduce((n, p) => n + minorOf(p.principal as string, currency), 0);
        return {
          id: l.id as number,
          lender: l.lender as string,
          takenOn: l.takenOnDay as string,
          amount: trimDecimal(l.amount as string),
          currency,
          paidInto: l.paidInto as string,
          left: String(
            (minorOf(l.amount as string, currency) - back) /
              minorUnitFactor(currency),
          ),
          voided: l.voidedAt !== null,
          payments: mine.map((p) => ({
            id: p.id as number,
            paidOn: p.paidOnDay as string,
            paidWith: p.paidWith as string,
            principal: trimDecimal(p.principal as string),
            interest: trimDecimal(p.interest as string),
            voided: p.voidedAt !== null,
          })),
        };
      }),
    };
  }

  async addLoan(ctx: TenantContext, dto: LoanDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.takenOn);
    const amount = roundMoney(dto.amount, shop.currency);
    const { id, isNew } = await this.once(
      'loan',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        const made = await this.insert(conn, 'loan', {
          shopId: ctx.shopId,
          clientKey: dto.clientKey,
          lender: dto.lender.trim(),
          takenOn: dto.takenOn,
          amount,
          currency: shop.currency,
          paidInto: dto.paidInto,
          createdByUserId: ctx.userId,
        });
        await noteForBooks(conn, ctx.shopId, 'loan', made, 'made');
        return made;
      },
    );
    if (isNew) await this.log(ctx, 'loan_added', 'loan', id, { amount });
    return { id };
  }

  async payLoan(ctx: TenantContext, loanId: number, dto: LoanPaymentDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.paidOn);
    if (!dto.principal && !dto.interest)
      throw new BadRequestException('Enter what was paid');
    const { id, isNew } = await this.once(
      'loanpayment',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        // Two payments at once cannot both take the last part.
        const [[l]] = await conn.query<Row[]>(
          `SELECT amount, currency, ${day('l', 'takenOn')} FROM loan l WHERE l.id = ? AND l.shopId = ? AND l.voidedAt IS NULL FOR UPDATE`,
          [loanId, ctx.shopId],
        );
        if (!l) throw new NotFoundException('Loan not found');
        if (dto.paidOn < (l.takenOnDay as string))
          throw new BadRequestException('The loan was taken after that day');
        const currency = l.currency as string;
        const [[p]] = await conn.query<Row[]>(
          `SELECT COALESCE(SUM(principal), 0) AS n FROM loanpayment WHERE loanId = ? AND voidedAt IS NULL AND clientKey <> ?`,
          [loanId, dto.clientKey],
        );
        const left =
          minorOf(l.amount as string, currency) -
          minorOf(p.n as string, currency);
        if (minorOf(String(dto.principal), currency) > left)
          throw new BadRequestException(
            `Only ${left / minorUnitFactor(currency)} of this loan is left to pay back`,
          );
        const made = await this.insert(conn, 'loanpayment', {
          shopId: ctx.shopId,
          loanId,
          clientKey: dto.clientKey,
          paidOn: dto.paidOn,
          paidWith: dto.paidWith,
          principal: roundMoney(dto.principal, currency),
          interest: roundMoney(dto.interest, currency),
          currency,
          createdByUserId: ctx.userId,
        });
        await noteForBooks(conn, ctx.shopId, 'loanpayment', made, 'made');
        return made;
      },
    );
    if (isNew)
      await this.log(ctx, 'loan_paid', 'loanpayment', id, {
        principal: dto.principal,
        interest: dto.interest,
      });
    return { id };
  }
}

// Dates as text, so no time zone can move them.
export const day = (table: string, ...columns: string[]) =>
  columns
    .map((c) => `DATE_FORMAT(${table}.${c}, '%Y-%m-%d') AS ${c}Day`)
    .join(', ');

const EXPENSE = `e.*, ${day('e', 'spentOn', 'paidBackOn')}, o.name AS outletName, l.name AS labelName, u.name AS staffName FROM expense e
  LEFT JOIN outlet o ON o.id = e.outletId LEFT JOIN booklabel l ON l.id = e.labelId LEFT JOIN user u ON u.id = e.staffUserId`;

const costOf = (r: Row) => ({
  id: r.id as number,
  category: r.category as string,
  description: r.description as string,
  netAmount: trimDecimal(r.netAmount as string),
  taxAmount: trimDecimal(r.taxAmount as string),
  total: trimDecimal(r.total as string),
  currency: r.currency as string,
  taxKind: r.taxKind as string,
  taxRate: Number(r.taxRate),
  paidWith: r.paidWith as string,
  outletId: r.outletId as number | null,
  outletName: (r.outletName as string | null) ?? null,
  labelId: r.labelId as number | null,
  labelName: (r.labelName as string | null) ?? null,
});

const expenseOf = (r: Row) => ({
  ...costOf(r),
  number: r.number as string,
  waiting: r.status === 'waiting',
  spentOn: r.spentOnDay as string,
  staffUserId: r.staffUserId as number | null,
  staffName: (r.staffName as string | null) ?? null,
  paidTo: r.paidTo as string | null,
  paidToTrn: r.paidToTrn as string | null,
  receiptNumber: r.receiptNumber as string | null,
  paidBackOn: r.paidBackOnDay as string | null,
  paidBackWith: r.paidBackWith as string | null,
  // The address of the file is never sent: it is read through its own route.
  hasFile: r.fileName !== null,
  fileType: r.fileType as string | null,
  repeatingId: r.repeatingId as number | null,
  voided: r.voidedAt !== null,
  voidReason: r.voidReason as string | null,
});

