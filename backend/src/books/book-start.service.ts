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
import { BookProblem, convert, merge, totalOf, type Line } from './book-lines';
import { BookPostingService } from './book-posting.service';
import type { OpeningDto, StartDto } from './books.dto';
import { loadOrders, orderLines } from './order-doc';
import { APPS, DOCS, openingOf, type Opening } from './paper-docs';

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
    return openingOf(shop);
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
    // Two people who press at the same time go one after the other. The row to lock has to
    // be there first: a lock on nothing ends in a deadlock.
    await this.db.execute(`INSERT IGNORE INTO bookwork (shopId) VALUES (?)`, [
      ctx.shopId,
    ]);
    await this.db.transaction(async (conn) => {
      await this.posting.lockShop(conn, ctx.shopId);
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
      // The cash that was typed is in the first till that was opened.
      if (next.cash !== o.cash) {
        const [first] = await conn.query<Row[]>(
          `SELECT MIN(id) AS id FROM posshift WHERE shopId = ? AND openedAt >= ? GROUP BY tillId`,
          [ctx.shopId, new Date(o.at)],
        );
        for (const f of first)
          await conn.query(
            `INSERT INTO bookevent (shopId, source, sourceId, event) VALUES (?, 'shift', ?, ?)`,
            [ctx.shopId, f.id, `opening:v${version}`],
          );
      }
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
      start: at,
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
      const extra: Opening['suppliers'] = [];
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
          extra.push({ supplierId: x.id ?? null, amount: m(x.amount) });
        suppliers.push(...extra);
      }
      const way = (dto.onTheWay ?? []).filter((x) => x.amount && x.name);
      const opening: Opening = {
        at: at.toISOString(),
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
        extraSuppliers: extra,
        unbilled,
        giftCards: cards - who.cardsNotOut,
        storeCredit: credit,
        stock,
      };
      const item = (
        key: string,
        side: Item['side'],
        from: Item['from'],
        what: number | { amount: number }[],
      ): Item => ({
        key,
        side,
        from,
        amount: Array.isArray(what)
          ? what.reduce((n, x) => n + x.amount, 0)
          : what,
        count: Array.isArray(what) ? what.length : null,
      });
      const priced = opening.stock.filter((x) => x.value !== null);
      const items: Item[] = [
        item('bank', 'have', 'you', opening.bank),
        item('tills', 'have', 'you', opening.cash),
        item('safe', 'have', 'you', opening.safe),
        item('onTheWay', 'have', 'you', [
          ...opening.gateway,
          ...opening.marketplace,
        ]),
        item('riderCash', 'have', 'records', opening.riderCash),
        item('owedToYou', 'have', 'records', opening.customers),
        item(
          'stock',
          'have',
          'records',
          priced.map((x) => ({ amount: x.value! })),
        ),
        item('suppliers', 'owe', 'records', opening.suppliers),
        item('unbilled', 'owe', 'records', opening.unbilled),
        item('card', 'owe', 'you', opening.card),
        item('tax', 'owe', 'you', opening.taxOwed),
        item('staff', 'owe', 'you', opening.staff),
        item('loans', 'owe', 'you', opening.loans),
        item('prepaidSales', 'owe', 'records', opening.prepaidSales),
        item('giftCards', 'owe', 'records', opening.giftCards),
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
        `SELECT o.id FROM \`order\` o WHERE o.shopId = ? AND o.awaitingPayment = 0 AND o.createdAt < ?
           AND (o.status NOT IN ('delivered', 'cancelled')
             OR (o.status = 'delivered' AND o.paymentStatus = 'unpaid' AND o.cashCollectedAt IS NULL)
             OR (o.status = 'cancelled' AND o.paymentStatus = 'paid')
             OR o.cashCollectedAt >= ?
             OR o.id IN (SELECT entityId FROM auditlog WHERE shopId = ? AND entityType = 'order' AND createdAt >= ?)
             OR o.id IN (SELECT orderId FROM ordermoneyback WHERE shopId = ? AND createdAt >= ?)
             OR EXISTS (SELECT 1 FROM paymenttransaction t WHERE t.orderId = o.id AND t.createdAt >= ?))
          ORDER BY o.id`,
        [shop.id, at, at, shop.id, at, shop.id, at, at],
      )
    ).map((r) => r.id as number);
    const all: Line[] = [];
    const early: { currency: string; n: number }[] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const facts = await loadOrders(
        this.core.pool,
        shop.id,
        ids.slice(i, i + BATCH),
      );
      for (const f of facts.values()) {
        const lines = orderLines(f, before);
        all.push(...(await this.own(shop, lines, f.currency)));
        // Made with the order, but nobody had paid for it or got it yet.
        if (f.cardsSold && !lines.some((l) => l.to === 'gift_cards'))
          early.push({ currency: f.currency, n: f.cardsSold });
      }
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
    let cardsNotOut = 0;
    for (const e of early)
      cardsNotOut += totalOf(
        await this.own(shop, [{ to: 'gift_cards', amount: e.n }], e.currency),
      );
    return {
      cardsNotOut,
      owed: of('receivable').map((l) => shape(l, 1)),
      prepaid: of('prepaid_sales').map((l) => shape(l, -1)),
    };
  }

  // In the currency of the books, at the rate of the first day.
  private async own(shop: BookShop, lines: Line[], currency: string) {
    if (currency === shop.currency) return lines;
    const day = shop.startDate!;
    const rate = await this.posting.rateFor(
      this.core.pool,
      shop,
      currency,
      day,
    );
    return convert(
      merge(lines),
      rate,
      minorUnitFactor(shop.currency) / minorUnitFactor(currency),
    );
  }

  // Sums per currency, added up in the currency of the books.
  private async sum(shop: BookShop, rows: Row[]): Promise<number> {
    let n = 0;
    for (const r of rows) {
      const currency = r.currency as string;
      const [l] = await this.own(
        shop,
        [{ to: 'opening', amount: minorOf((r.n ?? 0) as string, currency) }],
        currency,
      );
      n += l?.amount ?? 0;
    }
    return n;
  }

  // Confirmed bills dated before the first day, less what was paid by then.
  private async suppliers(
    shop: BookShop,
    day: string,
  ): Promise<Opening['suppliers']> {
    const rows = await this.db.query<Row[]>(
      `SELECT x.supplierId, x.currency, SUM(x.amount) AS n FROM (
         SELECT supplierId, currency, IF(kind = 'credit', -total, total) AS amount FROM supplierbill
          WHERE shopId = ? AND status = 'confirmed' AND billDate < ?
         UNION ALL
         SELECT supplierId, currency, IF(direction = 'in', amount, -amount) FROM supplierpayment
          WHERE shopId = ? AND voidedAt IS NULL AND method <> 'credit' AND paidOn < ?) x
        GROUP BY x.supplierId, x.currency HAVING SUM(x.amount) <> 0 ORDER BY x.supplierId`,
      [shop.id, day, shop.id, day],
    );
    const by = new Map<number, number>();
    for (const r of rows) {
      const id = r.supplierId as number;
      by.set(id, (by.get(id) ?? 0) + (await this.sum(shop, [r])));
    }
    return [...by].map(([supplierId, amount]) => ({ supplierId, amount }));
  }

  // Goods and shared costs of the last months that no bill was entered for.
  private async unbilled(shop: BookShop, at: Date): Promise<number> {
    const from = new Date(at.getTime() - UNBILLED_DAYS * 86_400_000);
    const [lines, costs] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT r.poLineId, r.currency, SUM(r.lineTotal) AS got, SUM(r.quantity) AS pieces,
                COALESCE((SELECT SUM(IF(b.kind = 'credit', -1, 1) * x.stockQuantity) FROM supplierbillline x
                   JOIN supplierbill b ON b.id = x.billId AND b.status = 'confirmed' AND b.billDate < ?
                  WHERE x.poLineId = r.poLineId), 0) AS billed
           FROM purchaseorderreceiptline r JOIN purchaseorderreceipt h ON h.id = r.receiptId
          WHERE r.shopId = ? AND h.receivedAt >= ? AND h.receivedAt < ?
          GROUP BY r.poLineId, r.currency`,
        [shop.startDate!, shop.id, from, at],
      ),
      this.db.query<Row[]>(
        `SELECT c.currency, SUM(c.amount) AS n FROM purchaseordercost c
          WHERE c.shopId = ? AND c.voidedAt IS NULL AND c.createdAt >= ? AND c.createdAt < ?
            AND EXISTS (SELECT 1 FROM purchaseorderreceipt r WHERE r.poId = c.poId AND r.receivedAt < ?)
            AND NOT EXISTS (SELECT 1 FROM supplierbillline x JOIN supplierbill b ON b.id = x.billId AND b.status = 'confirmed' AND b.billDate < ?
                             WHERE x.poId = c.poId AND x.category IN ('freight', 'customs'))
          GROUP BY c.currency`,
        [shop.id, from, at, at, shop.startDate!],
      ),
    ]);
    const open = lines.flatMap((l) => {
      const pieces = Number(l.pieces);
      const left = pieces - Math.max(0, Number(l.billed));
      return left > 0
        ? [
            {
              currency: l.currency as string,
              n: String((Number(l.got) * left) / pieces),
            } as Row,
          ]
        : [];
    });
    return this.sum(shop, [...open, ...costs]);
  }

  private async riderCash(shop: BookShop, at: Date): Promise<number> {
    const rows = await this.db.query<Row[]>(
      `SELECT x.currency, SUM(x.amount) AS n FROM (
         SELECT s.cashCurrency AS currency, s.cashCollectedAmount AS amount FROM deliveryrunstop s JOIN \`order\` o ON o.id = s.orderId AND o.awaitingPayment = 0
          WHERE s.shopId = ? AND s.cashHeld IS NOT NULL AND s.cashCollectedAmount IS NOT NULL AND o.cashCollectedByDriverId IS NOT NULL AND o.cashCollectedAt < ?
         UNION ALL
         SELECT currency, -expected FROM drivercashhandover WHERE shopId = ? AND createdAt < ?) x
        GROUP BY x.currency HAVING SUM(x.amount) > 0`,
      [shop.id, at, shop.id, at],
    );
    return this.sum(shop, rows);
  }

  // What was still on the cards then: what is on them now, and what was used since.
  private async giftCards(shop: BookShop, at: Date): Promise<number> {
    const rows = await this.db.query<Row[]>(
      `SELECT g.currency, SUM(g.remainingBalance
          + COALESCE((SELECT SUM(r.amountUsed) FROM giftcardredemption r WHERE r.giftCardId = g.id AND r.createdAt >= ?), 0)
          - COALESCE((SELECT SUM(x.giftCardRefundAmount) FROM orderreturn x JOIN giftcardredemption r ON r.orderId = x.orderId AND r.giftCardId = g.id WHERE x.createdAt >= ?), 0)) AS n
         FROM giftcard g LEFT JOIN \`order\` o ON o.id = g.purchaseOrderId
        WHERE g.shopId = ? AND g.createdAt < ? AND g.status <> 'disabled' AND COALESCE(o.awaitingPayment, 0) = 0 GROUP BY g.currency`,
      [at, at, shop.id, at],
    );
    return this.sum(shop, rows);
  }

  private async storeCredit(shop: BookShop, at: Date): Promise<number> {
    return this.sum(
      shop,
      await this.db.query<Row[]>(
        `SELECT currency, SUM(amount) AS n FROM storecreditentry WHERE shopId = ? AND createdAt < ? GROUP BY currency`,
        [shop.id, at],
      ),
    );
  }

  // What was on the shelf and in open orders then, at what the shop says a piece costs.
  private async stock(shop: BookShop, at: Date): Promise<Opening['stock']> {
    const rows = await this.db.query<Row[]>(
      `SELECT i.id, i.costPerUnit, p.costPrice,
              (SELECT SUM(x.stockQuantity) FROM outletingredientstock x WHERE x.ingredientId = i.id) AS shelf,
              COALESCE(m.n, 0) AS since, COALESCE(h.n, 0) AS held
         FROM ingredient i LEFT JOIN product p ON p.id = i.shadowProductId
         LEFT JOIN (SELECT ingredientId, SUM(delta) AS n FROM stockmovement WHERE shopId = ? AND createdAt >= ? GROUP BY ingredientId) m ON m.ingredientId = i.id
         LEFT JOIN (SELECT c.ingredientId, SUM(c.quantity) AS n FROM orderstockconsumption c JOIN \`order\` o ON o.id = c.orderId
                     WHERE c.shopId = ? AND c.createdAt < ? AND o.awaitingPayment = 0 AND o.status <> 'cancelled'
                       AND (o.status <> 'delivered' OR NOT EXISTS (SELECT 1 FROM auditlog a WHERE a.shopId = c.shopId AND a.entityType = 'order' AND a.entityId = o.id
                              AND a.action = 'order.status_changed' AND a.after->>'$.status' = 'delivered' AND a.createdAt < ?))
                       AND (o.status <> 'delivered' OR o.posTabId IS NULL)
                       AND (o.status <> 'delivered' OR EXISTS (SELECT 1 FROM auditlog a WHERE a.shopId = c.shopId AND a.entityType = 'order' AND a.entityId = o.id
                              AND a.action = 'order.status_changed' AND a.after->>'$.status' = 'delivered'))
                     GROUP BY c.ingredientId) h ON h.ingredientId = i.id
        WHERE i.shopId = ? ORDER BY i.id`,
      [shop.id, at, shop.id, at, at, shop.id],
    );
    const shopCurrency = shop.row.shopCurrency as string;
    const rate = await this.posting.rateFor(
      this.core.pool,
      shop,
      shopCurrency,
      shop.startDate!,
    );
    const unit = rate * minorUnitFactor(shop.currency);
    return rows.flatMap((r) => {
      const quantity = Number(r.shelf ?? 0) - Number(r.since) + Number(r.held);
      if (!quantity) return [];
      const cost = Number(r.costPerUnit ?? r.costPrice ?? 0);
      return [
        {
          ingredientId: r.id as number,
          quantity,
          value: cost > 0 ? Math.round(cost * unit * quantity) : null,
        },
      ];
    });
  }
}

// The same figures give the same text, so what was shown is what is started with.
const hashOf = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
