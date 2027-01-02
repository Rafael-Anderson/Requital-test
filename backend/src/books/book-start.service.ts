import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../audit-log/audit-log.service';
import { assertDays } from '../buying/buying-catalogue.service';
import { minorUnitFactor } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { inList } from '../company-sales/company-core.service';
import { minorOf } from '../company-sales/company-rules';
import { DatabaseService } from '../database/database.service';
import { BookCoreService, type BookShop } from './book-core.service';
import { BookProblem, convert, merge, type Line } from './book-lines';
import { BookPostingService } from './book-posting.service';
import type { OpeningDto, StartDto } from './books.dto';
import { loadOrders, orderLines } from './order-doc';
import { APPS, DOCS, type Opening } from './paper-docs';

type Row = RowDataPacket;
const BATCH = 400;
// Goods that were received long ago and never got a bill in Requital are not a debt.
const UNBILLED_DAYS = 90;

interface Item {
  key: string;
  side: 'have' | 'owe';
  // Whether a person typed it or the shop's own records say so.
  from: 'you' | 'records';
  amount: number;
  count: number | null;
}

// Starting the books: a day, what the shop had and owed on that day, a preview, and then
// everything that happened since.
@Injectable()
export class BookStartService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
    private readonly posting: BookPostingService,
    private readonly audit: AuditLogService,
  ) {}

  async state(ctx: TenantContext) {
    const shop = await this.core.assertOn(ctx);
    const [n] = await this.db.query<Row[]>(
      `SELECT COUNT(*) AS n FROM bookevent WHERE shopId = ? AND state = 'waiting'`,
      [ctx.shopId],
    );
    const tills = await this.db.query<Row[]>(
      `SELECT COUNT(*) AS n FROM postill WHERE shopId = ?`,
      [ctx.shopId],
    );
    return {
      active: shop.active,
      startDate: shop.startDate,
      currency: shop.currency,
      today: shop.today,
      waiting: Number(n.n),
      taxLockedUntil: shop.taxLockedUntil,
      lockedUntil: shop.lockedUntil,
      hasTill: Number(tills[0].n) > 0,
      canUnlock: Boolean(ctx.isOwner),
      opening: shop.active ? this.typed(shop) : null,
    };
  }

  // The figures a person typed, to look at again.
  private typed(shop: BookShop) {
    const o = this.saved(shop);
    if (!o) return null;
    const f = minorUnitFactor(shop.currency);
    const t = (n: number) => String(n / f);
    return {
      bank: t(o.bank),
      tills: t(o.cash),
      safe: t(o.safe),
      card: t(o.card),
      tax: t(o.taxOwed),
      staff: t(o.staff),
      loans: t(o.loans),
      capital: t(o.capital),
    };
  }

  private saved(shop: BookShop): Opening | null {
    const raw = shop.row.openingJson as unknown;
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Opening | null;
  }

  // What the shop's records suggest for a first day, before anything is typed.
  async suggest(ctx: TenantContext, startDate: string) {
    const shop = await this.core.assertOn(ctx);
    this.assertStartDay(shop, startDate);
    const at = this.core.startOf(startDate, shop.timezone);
    const rows = await this.db.query<Row[]>(
      `SELECT s.currency, c.counted FROM posshift s JOIN posshiftcount c ON c.shiftId = s.id AND c.method = 'cash'
        WHERE s.shopId = ? AND s.id IN (SELECT MAX(id) FROM posshift WHERE shopId = ? AND closedAt < ? GROUP BY tillId)`,
      [ctx.shopId, ctx.shopId, at],
    );
    const tills = rows
      .filter((r) => r.currency === shop.currency)
      .reduce((n, r) => n + minorOf(r.counted as string, shop.currency), 0);
    return { tills: String(tills / minorUnitFactor(shop.currency)) };
  }

  private assertStartDay(shop: BookShop, d: string) {
    assertDays(d);
    if (d > shop.today)
      throw new BadRequestException('Choose today or a day before it');
    const yearAgo = `${Number(shop.today.slice(0, 4)) - 2}${shop.today.slice(4)}`;
    if (d < yearAgo)
      throw new BadRequestException('Choose a day in the last two years');
  }

  async preview(ctx: TenantContext, dto: OpeningDto) {
    const shop = await this.core.assertOn(ctx);
    if (shop.active)
      throw new ConflictException('Your books have started already');
    const { opening, items, notes } = await this.work(shop, dto);
    return this.show(shop, dto.startDate, opening, items, notes);
  }

  private show(
    shop: BookShop,
    startDate: string,
    opening: Opening,
    items: Item[],
    notes: string[],
  ) {
    const f = minorUnitFactor(shop.currency);
    const have = items
      .filter((i) => i.side === 'have')
      .reduce((n, i) => n + i.amount, 0);
    const owe = items
      .filter((i) => i.side === 'owe')
      .reduce((n, i) => n + i.amount, 0);
    return {
      currency: shop.currency,
      startDate,
      items: items.map((i) => ({ ...i, amount: String(i.amount / f) })),
      have: String(have / f),
      owe: String(owe / f),
      // What belongs to the owner: put in, and what the shop earned before.
      capital: String(opening.capital / f),
      earlier: String((have - owe - opening.capital) / f),
      unknownCost: opening.stock.filter((s) => s.value === null).length,
      notes,
      seen: hashOf({ startDate, opening }),
    };
  }

  async start(ctx: TenantContext, dto: StartDto) {
    const shop = await this.core.assertOn(ctx);
    if (shop.active)
      throw new ConflictException('Your books have started already');
    const { opening } = await this.work(shop, dto);
    if (hashOf({ startDate: dto.startDate, opening }) !== dto.seen)
      throw new ConflictException({
        statusCode: 409,
        code: 'books_changed',
        message:
          'Something changed in your shop since you looked at this. Look at the new figures and start again.',
      });
    const at = this.core.startOf(dto.startDate, shop.timezone);
    await this.db.transaction(async (conn) => {
      await this.core.ensureAccounts(conn, ctx.shopId);
      await conn.query(`INSERT IGNORE INTO booksetting (shopId) VALUES (?)`, [
        ctx.shopId,
      ]);
      const [r] = await conn.query(
        `UPDATE booksetting SET active = 1, startDate = ?, currency = ?, openingJson = ?, openingVersion = 1, startedAt = NOW(3), startedByUserId = ?, updatedAt = NOW(3)
          WHERE shopId = ? AND active = 0`,
        [
          dto.startDate,
          shop.currency,
          JSON.stringify(opening),
          ctx.userId,
          ctx.shopId,
        ],
      );
      if (!(r as { affectedRows: number }).affectedRows)
        throw new ConflictException('Your books have started already');
      await conn.query(
        `INSERT INTO bookevent (shopId, source, sourceId, event, happenedAt) VALUES (?, 'opening', ?, 'v1', ?)`,
        [ctx.shopId, ctx.shopId, at],
      );
      // Bills in another currency keep the rate they are in the opening balances with.
      const bills = await conn.query<Row[]>(
        `SELECT id, currency FROM supplierbill WHERE shopId = ? AND status = 'confirmed' AND billDate < ? AND currency <> ? AND settled < total`,
        [ctx.shopId, dto.startDate, shop.currency],
      );
      for (const b of bills[0]) {
        const rate = await this.posting.rateFor(
          async (sql, params) => (await conn.query<Row[]>(sql, params))[0],
          shop,
          b.currency as string,
          dto.startDate,
        );
        await conn.query(
          `INSERT IGNORE INTO bookdoc (shopId, source, sourceId, currency, rate) VALUES (?, 'supplierbill', ?, ?, ?)`,
          [ctx.shopId, b.id, b.currency, rate],
        );
      }
    });
    await this.audit.logCtx(ctx, {
      action: 'books.started',
      entityType: 'booksetting',
      entityId: ctx.shopId,
      after: { startDate: dto.startDate },
    });
    return this.state(ctx);
  }

  // The typed figures can be put right later. What the records said stays, and the books
  // get the difference on the first day (or the first open one after a lock).
  async change(ctx: TenantContext, dto: OpeningDto) {
    const shop = await this.core.assertStarted(ctx);
    if (dto.startDate !== shop.startDate)
      throw new BadRequestException('The first day cannot be changed any more');
    await this.db.transaction(async (conn) => {
      await this.posting.lockShop(conn, ctx.shopId);
      const [[row]] = await conn.query<Row[]>(
        `SELECT openingJson, openingVersion FROM booksetting WHERE shopId = ? FOR UPDATE`,
        [ctx.shopId],
      );
      const raw = row.openingJson as unknown;
      const o = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Opening;
      const next: Opening = { ...o, ...this.typedPart(shop, dto) };
      const version = (row.openingVersion as number) + 1;
      await conn.query(
        `UPDATE booksetting SET openingJson = ?, openingVersion = ?, updatedAt = NOW(3) WHERE shopId = ?`,
        [JSON.stringify(next), version, ctx.shopId],
      );
      await conn.query(
        `INSERT INTO bookevent (shopId, source, sourceId, event, happenedAt) VALUES (?, 'opening', ?, ?, ?)`,
        [
          ctx.shopId,
          ctx.shopId,
          `v${version}`,
          this.core.startOf(dto.startDate, shop.timezone),
        ],
      );
    });
    await this.audit.logCtx(ctx, {
      action: 'books.opening_changed',
      entityType: 'booksetting',
      entityId: ctx.shopId,
      after: {},
    });
    return this.state(ctx);
  }

  private typedPart(shop: BookShop, dto: OpeningDto) {
    const m = (n: number) => minorOf(String(n), shop.currency);
    return {
      bank: m(dto.bank),
      cash: m(dto.tills),
      safe: m(dto.safe),
      card: m(dto.card),
      taxOwed: m(dto.tax),
      staff: m(dto.staff),
      loans: m(dto.loans),
      capital: m(dto.capital),
    };
  }

  private async work(shop: BookShop, dto: OpeningDto) {
    this.assertStartDay(shop, dto.startDate);
    const at = this.core.startOf(dto.startDate, shop.timezone);
    const before = new Date(at.getTime() - 1);
    // The papers read the shop as it will be once the books have started.
    const then: BookShop = {
      ...shop,
      startDate: dto.startDate,
      startedAt: new Date(),
    };
    const notes: string[] = [];
    try {
      const [who, suppliers, unbilled, riderCash, cards, credit, stock] =
        await Promise.all([
          this.customers(then, at, before),
          this.suppliers(then, dto.startDate),
          this.unbilled(then, at),
          this.riderCash(then, at),
          this.giftCards(then, at),
          this.storeCredit(then, at),
          this.stock(then, at),
        ]);
      const m = (n: number) => minorOf(String(n), shop.currency);
      for (const x of dto.alsoOwedToYou ?? [])
        who.owed.push({
          customerId: null,
          companyId: null,
          amount: m(x.amount),
        });
      if (dto.alsoYouOwe?.length) {
        const ids = dto.alsoYouOwe.flatMap((x) => (x.id ? [x.id] : []));
        if (ids.length) {
          const mine = await this.db.query<Row[]>(
            `SELECT id FROM supplier WHERE shopId = ? AND id IN (${inList(ids)})`,
            [shop.id, ...ids],
          );
          if (mine.length !== new Set(ids).size)
            throw new BadRequestException('Supplier not found');
        }
        for (const x of dto.alsoYouOwe)
          suppliers.push({ supplierId: x.id ?? null, amount: m(x.amount) });
      }
      const way = (dto.onTheWay ?? []).filter((x) => x.amount && x.name);
      const opening: Opening = {
        ...this.typedPart(shop, dto),
        riderCash,
        gateway: way
          .filter((x) => !APPS.includes(x.name!))
          .map((x) => ({ detail: x.name!, amount: m(x.amount) })),
        marketplace: way
          .filter((x) => APPS.includes(x.name!))
          .map((x) => ({ detail: x.name!, amount: m(x.amount) })),
        customers: who.owed,
        prepaidSales: who.prepaid,
        suppliers,
        unbilled,
        giftCards: cards,
        storeCredit: credit,
        stock,
      };
// GAP 331-384
        item('storeCredit', 'owe', 'records', opening.storeCredit),
      ].filter((i) => i.amount !== 0 || i.from === 'you');
      return { opening, items, notes };
    } catch (e) {
      if (e instanceof BookProblem) throw new BadRequestException(e.message);
      throw e;
    }
  }

  // Orders of before the start that were not paid, or paid and not delivered yet.
  private async customers(shop: BookShop, at: Date, before: Date) {
    const ids = (
      await this.db.query<Row[]>(
        `SELECT id FROM \`order\` WHERE shopId = ? AND awaitingPayment = 0 AND createdAt < ?
           AND ((paymentStatus = 'unpaid' AND status <> 'cancelled') OR status NOT IN ('delivered', 'cancelled')
             OR updatedAt >= ? OR (status = 'cancelled' AND paymentStatus = 'paid')) ORDER BY id`,
        [shop.id, at, at],
      )
    ).map((r) => r.id as number);
    const all: Line[] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const facts = await loadOrders(
        this.core.pool,
        shop.id,
        ids.slice(i, i + BATCH),
      );
      for (const f of facts.values())
        all.push(...(await this.own(shop, orderLines(f, before), f.currency)));
    }
    const companies = await this.db.query<Row[]>(
      `SELECT DISTINCT companyId FROM companyinvoice WHERE shopId = ?`,
      [shop.id],
    );
    for (const c of companies) {
      const doc = await DOCS.company({
        exec: this.core.pool,
        shop,
        id: c.companyId as number,
        asOf: before,
      });
      if (doc) all.push(...(await this.own(shop, doc.lines, doc.currency)));
    }
    const paid = await this.db.query<Row[]>(
      `SELECT companyId, currency, SUM(IF(direction = 'out', -amount, amount)) AS amount FROM companypayment
        WHERE shopId = ? AND paidOn < ? AND voidedAt IS NULL GROUP BY companyId, currency`,
      [shop.id, shop.startDate!],
    );
    for (const p of paid)
      all.push(
        ...(await this.own(
          shop,
          [
            {
              to: 'prepaid_sales',
              amount: -minorOf(p.amount as string, p.currency as string),
              companyId: p.companyId as number,
            },
          ],
          p.currency as string,
        )),
      );
    const of = (to: string) =>
      merge(
        all
          .filter((l) => l.to === to)
          .map((l) => ({
            to: l.to,
            amount: l.amount,
            customerId: l.customerId ?? null,
            companyId: l.companyId ?? null,
          })),
      );
    const shape = (l: Line, sign: number) => ({
      customerId: l.customerId ?? null,
      companyId: l.companyId ?? null,
      amount: l.amount * sign,
    });
    return {
      owed: of('receivable').map((l) => shape(l, 1)),
      prepaid: of('prepaid_sales').map((l) => shape(l, -1)),
    };
  }

  // In the currency of the books, at the rate of the first day.
  private async own(shop: BookShop, lines: Line[], currency: string) {
    if (currency === shop.currency) return lines;
// REST MISSING
