import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { minorUnitFactor } from '../common/currency-minor-units';
import { inList } from '../company-sales/company-core.service';
import { minorOf } from '../company-sales/company-rules';
import { DatabaseService } from '../database/database.service';
import {
  accountFinder,
  BookCoreService,
  type BookShop,
} from './book-core.service';
import {
  convert,
  difference,
  merge,
  type Line,
  type Target,
} from './book-lines';
import { loadOrders, orderLines } from './order-doc';
import { openingOf, SHELF } from './paper-docs';

type Row = RowDataPacket;
const BATCH = 300;
// How far back orders are looked at every night. On the first of the month: all of them.
const DAYS = 40;

export interface CheckResult {
  key: string;
  // In plain words, for the owner.
  text: string;
  books: string | null;
  shop: string | null;
  // Something one press puts right.
  fix?: 'stock';
  id?: number;
}

// Every night: do the books say the same as the shop's own orders, stock, cards and bills?
@Injectable()
export class BookCheckService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
  ) {}

  async run(shopId: number): Promise<CheckResult[]> {
    const shop = await this.core.shop(shopId);
    if (!shop.active || !shop.startDate || shop.row.practiceOfShopId !== null)
      return [];
    const found: CheckResult[] = [];
    for (const part of [
      () => this.open(shop),
      () => this.orders(shop),
      () => this.stock(shop),
      () => this.cards(shop),
      () => this.credit(shop),
      () => this.suppliers(shop),
      () => this.till(shop),
    ])
      found.push(...(await part()));
    await this.db.execute(
      `INSERT INTO bookcheck (shopId, day, differences, resultJson) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE differences = VALUES(differences), resultJson = VALUES(resultJson), createdAt = NOW(3)`,
      [shopId, shop.today, found.length, JSON.stringify(found)],
    );
    await this.db.execute(
      `UPDATE bookwork SET lastCheckDay = ? WHERE shopId = ?`,
      [shop.today, shopId],
    );
    return found;
  }

  async last(shopId: number) {
    const [r] = await this.db.query<Row[]>(
      `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, differences, resultJson, createdAt FROM bookcheck WHERE shopId = ? ORDER BY day DESC LIMIT 1`,
      [shopId],
    );
    if (!r) return null;
    const raw = r.resultJson as unknown;
    return {
      day: r.day as string,
      at: r.createdAt as Date,
      differences: r.differences as number,
      items: (typeof raw === 'string' ? JSON.parse(raw) : raw) as CheckResult[],
    };
  }

  private money(minor: number, shop: BookShop) {
    return String(minor / minorUnitFactor(shop.currency));
  }

  private async balance(shop: BookShop, role: string) {
    const [r] = await this.db.query<Row[]>(
      `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId
        WHERE l.shopId = ? AND a.shopId = ? AND a.role = ?`,
      [shop.id, shop.id, role],
    );
    return minorOf(r.n as string, shop.currency);
  }

  private async open(shop: BookShop): Promise<CheckResult[]> {
    const rows = await this.db.query<Row[]>(
      `SELECT state, COUNT(*) AS n FROM bookevent WHERE shopId = ? AND (state = 'problem' OR (state = 'waiting' AND createdAt < DATE_SUB(NOW(3), INTERVAL 6 HOUR))) GROUP BY state`,
      [shop.id],
    );
    const sum = rows.reduce((n, r) => n + Number(r.n), 0);
    return sum
      ? [
          {
            key: 'open',
            text:
              sum === 1
                ? 'One thing is not in your books yet.'
                : `${sum} things are not in your books yet.`,
            books: null,
            shop: null,
          },
        ]
      : [];
  }

  // What an order says now against what the books hold for it. A difference is an event that
  // was missed: it is posted by itself and not shown to anybody.
  private async orders(shop: BookShop): Promise<CheckResult[]> {
    const start = this.core.startOf(shop.startDate!, shop.timezone);
    const all = shop.today.endsWith('-01');
    const from = all
      ? start
      : new Date(Math.max(start.getTime(), Date.now() - DAYS * 86_400_000));
    const accounts = accountFinder(await this.core.accounts(shop.id));
    const fixed = (lines: Line[]) =>
      merge(
        lines.map((l) => ({ ...l, to: `acc:${accounts(l.to)}` as Target })),
      );
    let last = 0;
    let missed = 0;
    for (;;) {
      const ids = (
        await this.db.query<Row[]>(
          `SELECT o.id FROM \`order\` o WHERE o.shopId = ? AND o.awaitingPayment = 0 AND o.id > ? AND (o.createdAt >= ? OR o.id IN (SELECT x.sourceId FROM bookevent x WHERE x.shopId = ? AND x.source = 'order' AND x.createdAt >= ?))
              AND NOT EXISTS (SELECT 1 FROM bookevent e WHERE e.shopId = o.shopId AND e.source = 'order' AND e.sourceId = o.id AND e.state IN ('waiting', 'problem'))
            ORDER BY o.id LIMIT ${BATCH}`,
          [shop.id, last, from, shop.id, from],
        )
      ).map((r) => r.id as number);
      if (!ids.length) break;
      last = ids[ids.length - 1];
      const [facts, docs, posted] = await Promise.all([
        loadOrders(this.core.pool, shop.id, ids),
        this.db.query<Row[]>(
          `SELECT sourceId, rate, beforeJson FROM bookdoc WHERE shopId = ? AND source = 'order' AND sourceId IN (${inList(ids)})`,
          [shop.id, ...ids],
        ),
        this.db.query<Row[]>(
          `SELECT sourceId, accountId, SUM(debit) - SUM(credit) AS amount FROM bookline
            WHERE shopId = ? AND source = 'order' AND sourceId IN (${inList(ids)}) GROUP BY sourceId, accountId`,
          [shop.id, ...ids],
        ),
      ]);
      const now = new Date();
      const wrong: number[] = [];
      for (const id of ids) {
        const f = facts.get(id);
        if (!f) continue;
        const d = docs.find((x) => x.sourceId === id);
        // Never looked at: only an order from the time of the books has to be.
        if (!d) {
          if (f.createdAt >= start && orderLines(f, now).length) wrong.push(id);
          continue;
        }
        const units =
          minorUnitFactor(shop.currency) / minorUnitFactor(f.currency);
        const own = (lines: Line[]) =>
          fixed(convert(merge(lines), Number(d.rate), units)).map((l) => ({
            to: l.to,
            amount: l.amount,
          }));
        const raw = d.beforeJson as unknown;
        const before = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
          lines: Line[];
        } | null;
        const have = posted
          .filter((p) => p.sourceId === id)
          .map((p) => ({
            to: `acc:${p.accountId as number}` as Target,
            amount: minorOf(p.amount as string, shop.currency),
          }));
        if (
          difference(own(orderLines(f, now)), [
            ...have,
            ...(before ? own(before.lines) : []),
          ]).length
        )
          wrong.push(id);
      }
      missed += wrong.length;
      if (wrong.length)
        await this.db.execute(
          `INSERT IGNORE INTO bookevent (shopId, source, sourceId, event, happenedAt) VALUES ${wrong.map(() => "(?, 'order', ?, ?, NOW(3))").join(', ')}`,
          wrong.flatMap((id) => [shop.id, id, `check:${shop.today}`]),
        );
      if (ids.length < BATCH) break;
    }
    return missed
      ? [
          {
            key: 'orders',
            text:
              missed === 1
                ? 'One order was not right in your books. It is being put right now.'
                : `${missed} orders were not right in your books. They are being put right now.`,
            books: null,
            shop: null,
          },
        ]
      : [];
  }

  private async stock(shop: BookShop): Promise<CheckResult[]> {
    const rows = await this.db.query<Row[]>(
      `SELECT x.* FROM (${SHELF}) x WHERE x.shelf <> x.books ORDER BY ABS(x.shelf - x.books) DESC LIMIT 200`,
      [shop.id],
    );
    return rows.map((r) => ({
      key: 'stock',
      text: `${r.name as string}: the shop has ${Number(r.shelf)}, your books have ${Number(r.books)}.`,
      books: String(Number(r.books)),
      shop: String(Number(r.shelf)),
      fix: 'stock' as const,
      id: r.ingredientId as number,
    }));
  }

  private async compare(
    shop: BookShop,
    key: string,
    role: string,
    real: number | null,
    what: string,
  ): Promise<CheckResult[]> {
    if (real === null) return [];
    const books = await this.balance(shop, role);
    if (books === real) return [];
    return [
      {
        key,
        text: `${what}: your books say ${this.money(books, shop)}, the shop says ${this.money(real, shop)}.`,
        books: this.money(books, shop),
        shop: this.money(real, shop),
      },
    ];
  }

  // NULL when there is more than one currency: those are never added together.
  private oneSum(shop: BookShop, rows: Row[]): number | null {
    if (rows.some((r) => r.currency !== shop.currency)) return null;
    return rows.reduce((n, r) => n + minorOf(r.n as string, shop.currency), 0);
  }

  private async cards(shop: BookShop) {
    const rows = await this.db.query<Row[]>(
      // A card of an order that is not paid and not delivered is not out yet.
      `SELECT g.currency, SUM(g.remainingBalance) AS n FROM giftcard g LEFT JOIN \`order\` o ON o.id = g.purchaseOrderId
        WHERE g.shopId = ? AND g.status <> 'disabled'
          AND (o.id IS NULL OR (o.awaitingPayment = 0 AND o.status <> 'cancelled' AND (o.status = 'delivered' OR o.paymentStatus <> 'unpaid')))
        GROUP BY g.currency`,
      [shop.id],
    );
    const real = this.oneSum(shop, rows);
    // The till takes a card's balance when it is used, the books when the bill is finished.
    const [open] = await this.db.query<Row[]>(
      `SELECT COALESCE(SUM(p.amount), 0) AS n FROM pospayment p JOIN postab t ON t.id = p.tabId
        WHERE p.shopId = ? AND p.method = 'gift_card' AND p.kind = 'payment' AND p.removedAt IS NULL AND NOT EXISTS (SELECT 1 FROM \`order\` o WHERE o.posTabId = t.id AND o.awaitingPayment = 0) AND t.status IN ('open', 'closing')`,
      [shop.id],
    );
    return this.compare(
      shop,
      'giftCards',
      'gift_cards',
      real === null ? null : -(real + minorOf(open.n as string, shop.currency)),
      'Gift cards not used yet',
    );
  }

  private async credit(shop: BookShop) {
    const rows = await this.db.query<Row[]>(
      `SELECT currency, SUM(amount) AS n FROM storecreditentry WHERE shopId = ? GROUP BY currency`,
      [shop.id],
    );
    const real = this.oneSum(shop, rows);
    const [open] = await this.db.query<Row[]>(
      `SELECT COALESCE(SUM(p.amount), 0) AS n FROM pospayment p JOIN postab t ON t.id = p.tabId
        WHERE p.shopId = ? AND p.method = 'store_credit' AND p.kind = 'payment' AND p.removedAt IS NULL AND NOT EXISTS (SELECT 1 FROM \`order\` o WHERE o.posTabId = t.id AND o.awaitingPayment = 0) AND t.status IN ('open', 'closing')`,
      [shop.id],
    );
    return this.compare(
      shop,
      'storeCredit',
      'store_credit',
      real === null ? null : -(real + minorOf(open.n as string, shop.currency)),
      'Store credit not used yet',
    );
  }

  private async suppliers(shop: BookShop): Promise<CheckResult[]> {
    const [real, books] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT x.supplierId, s.name, x.currency, SUM(x.amount) AS n FROM (
           SELECT supplierId, currency, IF(kind = 'credit', -total, total) AS amount FROM supplierbill WHERE shopId = ? AND status = 'confirmed'
           UNION ALL
           SELECT supplierId, currency, IF(direction = 'in', amount, -amount) FROM supplierpayment WHERE shopId = ? AND voidedAt IS NULL AND method <> 'credit') x
           JOIN supplier s ON s.id = x.supplierId GROUP BY x.supplierId, s.name, x.currency`,
        [shop.id, shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT l.supplierId, SUM(l.credit - l.debit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role = 'payable'
          WHERE l.shopId = ? AND l.supplierId IS NOT NULL GROUP BY l.supplierId`,
        [shop.id],
      ),
    ]);
    // Typed at the start, for bills from before Requital.
    const typed = openingOf(shop)?.extraSuppliers ?? [];
    const out: CheckResult[] = [];
    const ids = new Set([...real, ...books].map((r) => r.supplierId as number));
    for (const id of ids) {
      const mine = real.filter((r) => r.supplierId === id);
      if (mine.some((r) => r.currency !== shop.currency)) continue;
      const want =
        (mine.length ? minorOf(mine[0].n as string, shop.currency) : 0) +
        typed
          .filter((t) => t.supplierId === id)
          .reduce((n, t) => n + t.amount, 0);
      const b = books.find((r) => r.supplierId === id);
      const have = b ? minorOf(b.n as string, shop.currency) : 0;
      if (want !== have)
        out.push({
          key: 'supplier',
          text: `${(mine[0]?.name as string | undefined) ?? 'A supplier'}: your books say you owe ${this.money(have, shop)}, the bills say ${this.money(want, shop)}.`,
          books: this.money(have, shop),
          shop: this.money(want, shop),
          id,
        });
    }
    return out;
  }

  private async till(shop: BookShop) {
    const rows = await this.db.query<Row[]>(
      `SELECT s.currency, s.closedAt, c.counted AS n FROM posshift s LEFT JOIN posshiftcount c ON c.shiftId = s.id AND c.method = 'cash'
        WHERE s.shopId = ? AND s.id IN (SELECT MAX(id) FROM posshift WHERE shopId = ? GROUP BY tillId)`,
      [shop.id, shop.id],
    );
    // While a till is open its cash moves with every sale.
    if (!rows.length || rows.some((r) => r.closedAt === null || r.n === null))
      return [];
    return this.compare(
      shop,
      'tills',
      'cash',
      this.oneSum(shop, rows),
      'Cash in tills',
    );
  }
}
