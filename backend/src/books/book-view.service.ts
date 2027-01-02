import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { assertDays } from '../buying/buying-catalogue.service';
import { minorUnitFactor } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { inList } from '../company-sales/company-core.service';
import { minorOf } from '../company-sales/company-rules';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import type { AccountType, Role } from './book-accounts';
import { BookCheckService } from './book-check.service';
import { BookCoreService, type BookShop } from './book-core.service';
import { addMonths, lastDayOfMonth } from './book-lines';
import type { ListDto } from './books.dto';
import { day } from './costs.service';

type Row = RowDataPacket;
const PAGE = 50;
// Nobody reads further, and a shop with thousands of open orders still opens fast.
const MOST = 200;

interface Sum {
  accountId: number;
  amount: number;
}

// What the books say, for an owner in plain groups and for an accountant by account.
@Injectable()
export class BookViewService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
    private readonly check: BookCheckService,
  ) {}

  private say(shop: BookShop, minor: number) {
    return String(minor / minorUnitFactor(shop.currency));
  }

  // Debit less credit of every account over some days.
  private async sums(
    shop: BookShop,
    p: {
      from?: string | null;
      to?: string | null;
      outletId?: number;
      labelId?: number;
    },
  ): Promise<Sum[]> {
    const where = ['shopId = ?'];
    const params: (string | number)[] = [shop.id];
    const add = (sql: string, v: string | number | null | undefined) => {
      if (v === null || v === undefined) return;
      where.push(sql);
      params.push(v);
    };
    add('day >= ?', p.from);
    add('day <= ?', p.to);
    add('outletId = ?', p.outletId);
    add('labelId = ?', p.labelId);
    const rows = await this.db.query<Row[]>(
      `SELECT accountId, SUM(debit) - SUM(credit) AS n FROM bookline WHERE ${where.join(' AND ')} GROUP BY accountId`,
      params,
    );
    return rows.map((r) => ({
      accountId: r.accountId as number,
      amount: minorOf(r.n as string, shop.currency),
    }));
  }

  // ---- the first page ----

  async overview(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const month = shop.today.slice(0, 7);
    const last = addMonths(month, -1);
    const [accounts, now, mine, before, [n], check] = await Promise.all([
      this.core.accounts(shop.id),
      this.sums(shop, {}),
      this.sums(shop, { from: `${month}-01`, to: shop.today }),
      this.sums(shop, { from: `${last}-01`, to: lastDayOfMonth(last) }),
      this.db.query<Row[]>(
        `SELECT SUM(state = 'waiting') AS waiting, SUM(state = 'problem') AS problems FROM bookevent WHERE shopId = ? AND state IN ('waiting', 'problem')`,
        [shop.id],
      ),
      this.check.last(shop.id),
    ]);
    const of = (...roles: Role[]) =>
      now
        .filter((s) =>
          roles.includes(
            accounts.find((a) => a.id === s.accountId)?.role as Role,
          ),
        )
        .reduce((a, s) => a + s.amount, 0);
    const result = (rows: Sum[]) => {
      const sum = (type: AccountType) =>
        rows
          .filter(
            (s) => accounts.find((a) => a.id === s.accountId)?.type === type,
          )
          .reduce((a, s) => a + s.amount, 0);
      const income = -sum('income');
      const costs = sum('cost');
      return {
        income: this.say(shop, income),
        costs: this.say(shop, costs),
        profit: this.say(shop, income - costs),
      };
    };
    const look = await this.lookCounts(shop);
    return {
      currency: shop.currency,
      startDate: shop.startDate,
      today: shop.today,
      bank: this.say(shop, of('bank')),
      cash: this.say(shop, of('cash', 'safe', 'rider_cash')),
      cashParts: {
        tills: this.say(shop, of('cash')),
        safe: this.say(shop, of('safe')),
        riders: this.say(shop, of('rider_cash')),
      },
      onTheWay: this.say(shop, of('gateway', 'marketplace')),
      owedToYou: this.say(shop, of('receivable')),
      youOwe: this.say(
        shop,
        -of(
          'payable',
          'unbilled',
          'staff',
          'card',
          'loan',
          'tax_due',
          'tax_out',
          'tax_in',
        ),
      ),
      customersPaidAhead: this.say(
        shop,
        -of('prepaid_sales', 'gift_cards', 'store_credit'),
      ),
      stock: this.say(shop, of('stock')),
      thisMonth: { month, ...result(mine) },
      lastMonth: { month: last, ...result(before) },
      waiting: Number(n.waiting ?? 0),
      look:
        Number(n.problems ?? 0) +
        look.reduce((a, l) => a + l, 0) +
        (check?.items.filter((i) => i.key !== 'open').length ?? 0),
      checkedOn: check?.day ?? null,
    };
  }

  // ---- who owes ----

  async owedToYou(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const [orders, people, held] = await Promise.all([
      // Orders that were delivered and not paid, with the reason staff gave.
      this.db.query<Row[]>(
        `SELECT o.id, o.shopOrderNumber, o.customerId, o.customerName, x.companyId, x.n, x.since, k.reason FROM (
           SELECT l.sourceId, MAX(l.companyId) AS companyId, SUM(l.debit) - SUM(l.credit) AS n, MIN(l.day) AS since
             FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role = 'receivable'
            WHERE l.shopId = ? AND l.source = 'order' GROUP BY l.sourceId HAVING n > 0) x
           JOIN \`order\` o ON o.id = x.sourceId AND o.shopId = ? LEFT JOIN orderunpaidok k ON k.orderId = o.id AND k.shopId = o.shopId
          WHERE x.companyId IS NULL ORDER BY x.since, o.id LIMIT ${MOST}`,
        [shop.id, shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT l.customerId, l.companyId, c.name AS customerName, k.name AS companyName, l.source = 'opening' AS early,
                SUM(l.debit) - SUM(l.credit) AS n, DATE_FORMAT(MIN(l.day), '%Y-%m-%d') AS since
           FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role = 'receivable'
           LEFT JOIN customer c ON c.id = l.customerId LEFT JOIN company k ON k.id = l.companyId
          WHERE l.shopId = ? GROUP BY l.customerId, l.companyId, c.name, k.name, early`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT a.role, l.detail, SUM(l.debit) - SUM(l.credit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role IN ('gateway', 'marketplace')
          WHERE l.shopId = ? GROUP BY a.role, l.detail HAVING n <> 0`,
        [shop.id],
      ),
    ]);
    const m = (v: unknown) => minorOf(v as string, shop.currency);
    const who = new Map<
      string,
      { name: string | null; company: number | null; total: number }
    >();
    for (const r of people) {
      const k = r.companyId ? `c${r.companyId}` : `p${r.customerId ?? ''}`;
      const h = who.get(k) ?? {
        name: ((r.companyName ?? r.customerName) as string | null) ?? null,
        company: r.companyId as number | null,
        total: 0,
      };
      h.total += m(r.n);
      who.set(k, h);
    }
    // What is owed and not on one of these orders is from before the books, less what came
    // in for it since.
    const listed = orders.reduce((n, o) => n + m(o.n), 0);
    const companies = [...who.values()].filter((w) => w.company && w.total);
    const inCompanies = companies.reduce((n, w) => n + w.total, 0);
    const total = [...who.values()].reduce((n, w) => n + w.total, 0);
    return {
      currency: shop.currency,
      total: this.say(shop, total),
      orders: orders.map((o) => ({
        id: o.id as number,
        number: o.shopOrderNumber as number,
        name: o.customerName as string,
        amount: this.say(shop, m(o.n)),
        since: dayOf(o.since),
        reason: o.reason as string | null,
      })),
      companies: companies
        .sort((a, b) => b.total - a.total)
        .map((w) => ({
          id: w.company,
          name: w.name,
          amount: this.say(shop, w.total),
        })),
      earlier: this.say(shop, total - listed - inCompanies),
      onTheWay: held.map((h) => ({
        kind: h.role === 'gateway' ? 'card' : 'app',
        name: h.detail as string | null,
        amount: this.say(shop, m(h.n)),
      })),
    };
  }

  async youOwe(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const [accounts, now, suppliers, staff, bills] = await Promise.all([
      this.core.accounts(shop.id),
      this.sums(shop, {}),
      this.db.query<Row[]>(
        `SELECT l.supplierId, s.name, SUM(l.credit) - SUM(l.debit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role = 'payable'
           LEFT JOIN supplier s ON s.id = l.supplierId WHERE l.shopId = ? GROUP BY l.supplierId, s.name HAVING n <> 0 ORDER BY n DESC`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT e.staffUserId, u.name, SUM(e.total) AS n FROM expense e LEFT JOIN user u ON u.id = e.staffUserId
          WHERE e.shopId = ? AND e.paidWith = 'staff' AND e.status = 'saved' AND e.voidedAt IS NULL AND e.paidBackOn IS NULL AND e.currency = ?
          GROUP BY e.staffUserId, u.name`,
        [shop.id, shop.currency],
      ),
      this.db.query<Row[]>(
        `SELECT supplierId, DATE_FORMAT(MIN(dueDate), '%Y-%m-%d') AS due FROM supplierbill
          WHERE shopId = ? AND kind = 'bill' AND status = 'confirmed' AND settled < total AND dueDate IS NOT NULL GROUP BY supplierId`,
        [shop.id],
      ),
    ]);
    const of = (role: Role) =>
      -(
        now.find(
          (s) => accounts.find((a) => a.id === s.accountId)?.role === role,
        )?.amount ?? 0
      );
    const groups: [string, number][] = [
      ['suppliers', of('payable')],
      ['unbilled', of('unbilled')],
      ['staff', of('staff')],
      ['card', of('card')],
      ['tax', of('tax_out') + of('tax_in') + of('tax_due')],
      ['loans', of('loan')],
      ['paidAhead', of('prepaid_sales')],
      ['giftCards', of('gift_cards')],
      ['storeCredit', of('store_credit')],
    ];
    return {
      currency: shop.currency,
      today: shop.today,
      total: this.say(
        shop,
        groups.reduce((n, [, v]) => n + v, 0),
      ),
      groups: groups
        .filter(([, v]) => v !== 0)
        .map(([key, v]) => ({ key, amount: this.say(shop, v) })),
      suppliers: suppliers.map((s) => ({
        id: s.supplierId as number | null,
        name: s.name as string | null,
        amount: this.say(shop, minorOf(s.n as string, shop.currency)),
        nextDue:
          (bills.find((b) => b.supplierId === s.supplierId)?.due as
            string | undefined) ?? null,
      })),
      staff: staff.map((s) => ({
        id: s.staffUserId as number | null,
        name: s.name as string | null,
        amount: trimDecimal(s.n as string),
      })),
    };
  }

  // ---- how the shop did ----

  async results(ctx: TenantContext, q: ListDto) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(q.from, q.to);
    const from = q.from ?? `${shop.today.slice(0, 7)}-01`;
    const to = q.to ?? shop.today;
    const p = { from, to, outletId: q.outletId, labelId: q.labelId };
    const [accounts, rows, branches, [unknown]] = await Promise.all([
      this.core.accounts(shop.id),
      this.sums(shop, p),
      this.db.query<Row[]>(
        `SELECT l.outletId, o.name, a.type, SUM(l.debit) - SUM(l.credit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.type IN ('income', 'cost')
           LEFT JOIN outlet o ON o.id = l.outletId
          WHERE l.shopId = ? AND l.day BETWEEN ? AND ?${q.labelId ? ' AND l.labelId = ?' : ''} GROUP BY l.outletId, o.name, a.type`,
        [shop.id, from, to, ...(q.labelId ? [q.labelId] : [])],
      ),
      // Sold or thrown away, and nobody said what it had cost.
      this.db.query<Row[]>(
        `SELECT COALESCE(SUM(-\`unknown\`), 0) AS n FROM bookstock WHERE shopId = ? AND day BETWEEN ? AND ? AND against IN ('cogs', 'waste') AND \`unknown\` < 0${q.outletId ? ' AND outletId = ?' : ''}`,
        [shop.id, from, to, ...(q.outletId ? [q.outletId] : [])],
      ),
    ]);
    const lines = accounts.flatMap((a) => {
      if (a.type !== 'income' && a.type !== 'cost') return [];
      const s = rows.find((r) => r.accountId === a.id);
      if (!s?.amount) return [];
      return [
        {
          accountId: a.id,
          code: a.code,
          name: a.name,
          role: a.role,
          category: a.category,
          type: a.type,
          amount: a.type === 'income' ? -s.amount : s.amount,
        },
      ];
    });
    const sum = (f: (l: (typeof lines)[number]) => boolean) =>
      lines.filter(f).reduce((n, l) => n + l.amount, 0);
    const income = sum((l) => l.type === 'income');
    const goods = sum((l) => l.type === 'cost' && l.code.startsWith('5'));
    const costs = sum((l) => l.type === 'cost');
    const by = new Map<
      number | null,
      { name: string | null; income: number; costs: number }
    >();
    for (const b of branches) {
      const id = b.outletId as number | null;
      const h = by.get(id) ?? {
        name: b.name as string | null,
        income: 0,
        costs: 0,
      };
      const n = minorOf(b.n as string, shop.currency);
      if (b.type === 'income') h.income -= n;
      else h.costs += n;
      by.set(id, h);
    }
    return {
      currency: shop.currency,
      from,
      to,
      income: this.say(shop, income),
      costs: this.say(shop, costs),
      // Sales less what the goods and selling them cost.
      gross: this.say(shop, income - goods),
      profit: this.say(shop, income - costs),
      lines: lines.map((l) => ({ ...l, amount: this.say(shop, l.amount) })),
      // Nobody gave these a branch: rent of the office, bank fees.
      branches: [...by].map(([outletId, b]) => ({
        outletId,
        name: b.name,
        income: this.say(shop, b.income),
        costs: this.say(shop, b.costs),
        profit: this.say(shop, b.income - b.costs),
      })),
      unknownCost: Number(unknown.n),
    };
  }

  // ---- needs a look ----

  private readonly toSort = `SELECT l.source, l.sourceId, SUM(l.debit) - SUM(l.credit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId AND a.role = 'to_sort'
      WHERE l.shopId = ? GROUP BY l.source, l.sourceId HAVING n <> 0`;
  private readonly unnamed = `SELECT m.id, m.direction, m.amount, m.reason, m.createdAt FROM poscashmove m
      WHERE m.shopId = ? AND m.createdAt >= ? AND NOT EXISTS (SELECT 1 FROM bookchoice c WHERE c.shopId = m.shopId AND c.source = 'cashmove' AND c.sourceId = m.id)`;
  private readonly noCost = `SELECT b.ingredientId, i.name, SUM(IF(b.\`unknown\` < 0 AND b.against = 'cogs', -b.\`unknown\`, 0)) AS sold, SUM(b.\`unknown\`) AS here
      FROM bookstock b JOIN ingredient i ON i.id = b.ingredientId WHERE b.shopId = ? AND b.\`unknown\` <> 0 GROUP BY b.ingredientId, i.name`;

  private async lookCounts(shop: BookShop): Promise<number[]> {
    const count = async (sql: string, params: (number | Date)[]) =>
      Number(
        (
          await this.db.query<Row[]>(
            `SELECT COUNT(*) AS n FROM (${sql}) x`,
            params,
          )
        )[0].n,
      );
    return Promise.all([
      count(this.toSort, [shop.id]),
      count(this.unnamed, [shop.id, shop.start!]),
      count(this.noCost, [shop.id]),
      count(
        `SELECT id FROM expense WHERE shopId = ? AND status = 'waiting' AND voidedAt IS NULL`,
        [shop.id],
      ),
    ]);
  }

  async look(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const [problems, sort, cash, costs, waiting, check] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT id, source, sourceId, event, problem, happenedAt FROM bookevent WHERE shopId = ? AND state = 'problem' ORDER BY id LIMIT ${MOST}`,
        [shop.id],
      ),
      this.db.query<Row[]>(`${this.toSort} LIMIT ${MOST}`, [shop.id]),
      this.db.query<Row[]>(`${this.unnamed} ORDER BY m.id DESC LIMIT ${MOST}`, [
        shop.id,
        shop.start!,
      ]),
      this.db.query<Row[]>(
        `${this.noCost} ORDER BY sold DESC, i.name LIMIT ${MOST}`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT e.id, e.description, e.total, e.currency, ${day('e', 'spentOn')} FROM expense e
          WHERE e.shopId = ? AND e.status = 'waiting' AND e.voidedAt IS NULL ORDER BY e.spentOn LIMIT ${MOST}`,
        [shop.id],
      ),
      this.check.last(shop.id),
    ]);
    const names = await this.papers(shop, [...problems, ...sort]);
    // A return is asked about by itself: the order may have been paid in a known way.
    const ids = sort
      .filter((s) => s.source === 'order')
      .map((s) => s.sourceId as number);
    const returns = ids.length
      ? await this.db.query<Row[]>(
          `SELECT r.id, r.orderId FROM orderreturn r WHERE r.orderId IN (${inList(ids)}) AND NOT EXISTS
             (SELECT 1 FROM bookchoice c WHERE c.shopId = ? AND c.source = 'return' AND c.sourceId = r.id)`,
          [...ids, shop.id],
        )
      : [];
    return {
      currency: shop.currency,
      problems: problems.map((p) => ({
        id: p.id as number,
        text: p.problem as string | null,
        paper: names.get(keyOf(p)) ?? null,
        source: p.source as string,
        sourceId: p.sourceId as number,
        at: p.happenedAt as Date,
      })),
      toSort: sort.map((s) => {
        const amount = minorOf(s.n as string, shop.currency);
        const back = returns.find((r) => r.orderId === s.sourceId);
        return {
          source:
            s.source === 'order' && amount < 0 && back
              ? 'return'
              : (s.source as string),
          sourceId:
            s.source === 'order' && amount < 0 && back
              ? (back.id as number)
              : (s.sourceId as number),
          paper: names.get(keyOf(s)) ?? null,
          amount: this.say(shop, Math.abs(amount)),
          direction: amount > 0 ? 'in' : 'out',
        };
      }),
      cashMoves: cash.map((c) => ({
        id: c.id as number,
        direction: c.direction as string,
        amount: trimDecimal(c.amount as string),
        reason: c.reason as string,
        at: c.createdAt as Date,
      })),
      unknownCosts: costs.map((c) => ({
        ingredientId: c.ingredientId as number,
        name: c.name as string,
        sold: Number(c.sold),
      })),
      waitingCosts: waiting.map((e) => ({
        id: e.id as number,
        description: e.description as string,
        total: trimDecimal(e.total as string),
        currency: e.currency as string,
        spentOn: e.spentOnDay as string,
      })),
      check,
    };
  }

  // What to call each paper on a screen, and where it opens.
  private async papers(
    shop: BookShop,
    rows: Row[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const kinds: Record<string, string> = {
      order: `SELECT id, CONCAT('Order #', shopOrderNumber) AS name FROM \`order\``,
      companypayment: `SELECT id, number AS name FROM companypayment`,
      company: `SELECT id, name FROM company`,
      supplierbill: `SELECT id, COALESCE(supplierNumber, number) AS name FROM supplierbill`,
      supplierpayment: `SELECT id, number AS name FROM supplierpayment`,
      expense: `SELECT id, CONCAT(number, ' ', description) AS name FROM expense`,
      giftcard: `SELECT id, 'Gift card' AS name FROM giftcard`,
    };
    for (const [source, sql] of Object.entries(kinds)) {
      const ids = [
        ...new Set(
          rows
            .filter((r) => r.source === source)
            .map((r) => r.sourceId as number),
        ),
      ];
      if (!ids.length) continue;
      const found = await this.db.query<Row[]>(
        `${sql} WHERE shopId = ? AND id IN (${inList(ids)})`,
        [shop.id, ...ids],
      );
      for (const f of found)
        out.set(`${source}:${f.id as number}`, f.name as string);
    }
    return out;
  }

  // ---- for the accountant ----

  // Every account with what moved and where it stands. Both sums are the same number.
  async accounts(ctx: TenantContext, q: ListDto) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(q.from, q.to);
    const to = q.to ?? null;
    const [accounts, upTo, moved] = await Promise.all([
      this.core.accounts(shop.id),
      this.sums(shop, { to, outletId: q.outletId, labelId: q.labelId }),
      this.sums(shop, {
        from: q.from,
        to,
        outletId: q.outletId,
        labelId: q.labelId,
      }),
    ]);
    const at = (rows: Sum[], id: number) =>
      rows.find((r) => r.accountId === id)?.amount ?? 0;
    let debit = 0;
    let credit = 0;
    const items = accounts.map((a) => {
      const balance = at(upTo, a.id);
      if (balance > 0) debit += balance;
      else credit -= balance;
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        role: a.role,
        category: a.category,
        archived: a.archived,
        moved: this.say(shop, at(moved, a.id)),
        balance: this.say(shop, balance),
      };
    });
    return {
      currency: shop.currency,
      items,
      debit: this.say(shop, debit),
      credit: this.say(shop, credit),
    };
  }

  async entries(ctx: TenantContext, q: ListDto) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(q.from, q.to);
    const where = ['e.shopId = ?'];
    const params: (string | number)[] = [shop.id];
    const add = (sql: string, ...v: (string | number)[]) => {
      where.push(sql);
      params.push(...v);
    };
    if (q.from) add('e.day >= ?', q.from);
    if (q.to) add('e.day <= ?', q.to);
    if (q.source) add('e.source = ?', q.source);
    if (q.sourceId) add('e.sourceId = ?', q.sourceId);
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`;
      add('(e.number LIKE ? OR e.text LIKE ?)', like, like);
    }
    for (const c of ['accountId', 'outletId', 'labelId'] as const)
      if (q[c])
        add(
          `e.id IN (SELECT l.entryId FROM bookline l WHERE l.shopId = ? AND l.${c} = ?)`,
          shop.id,
          q[c],
        );
    const page = q.page ?? 1;
    const [rows, [n]] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT e.id FROM bookentry e WHERE ${where.join(' AND ')} ORDER BY e.day DESC, e.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        params,
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n FROM bookentry e WHERE ${where.join(' AND ')}`,
        params,
      ),
    ]);
    return {
      currency: shop.currency,
      total: Number(n.n),
      page,
      pageSize: PAGE,
      items: await this.withLines(
        shop,
        rows.map((r) => r.id as number),
      ),
    };
  }

  async entry(ctx: TenantContext, id: number) {
    const shop = await this.core.assertStarted(ctx);
    const [e] = await this.withLines(shop, [id]);
    if (!e) throw new NotFoundException('Entry not found');
    return { currency: shop.currency, ...e };
  }

  private async withLines(shop: BookShop, ids: number[]) {
    if (!ids.length) return [];
    const [entries, lines] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT e.*, ${day('e', 'day', 'belongsTo')}, u.name AS byName, r.number AS reversesNumber,
                (SELECT x.number FROM bookentry x WHERE x.reversesEntryId = e.id) AS reversedByNumber
           FROM bookentry e LEFT JOIN user u ON u.id = e.createdByUserId LEFT JOIN bookentry r ON r.id = e.reversesEntryId
          WHERE e.shopId = ? AND e.id IN (${inList(ids)})`,
        [shop.id, ...ids],
      ),
      this.db.query<Row[]>(
        `SELECT l.*, a.code, a.name AS accountName, o.name AS outletName, b.name AS labelName, c.name AS customerName, k.name AS companyName, s.name AS supplierName
           FROM bookline l JOIN bookaccount a ON a.id = l.accountId LEFT JOIN outlet o ON o.id = l.outletId LEFT JOIN booklabel b ON b.id = l.labelId
           LEFT JOIN customer c ON c.id = l.customerId LEFT JOIN company k ON k.id = l.companyId LEFT JOIN supplier s ON s.id = l.supplierId
          WHERE l.shopId = ? AND l.entryId IN (${inList(ids)}) ORDER BY l.id`,
        [shop.id, ...ids],
      ),
    ]);
    return ids.flatMap((id) => {
      const e = entries.find((x) => x.id === id);
      if (!e) return [];
      return [
        {
          id,
          number: e.number as string,
          journal: e.journal as string,
          day: e.dayDay as string,
          belongsTo: e.belongsToDay as string | null,
          text: e.text as string,
          source: e.source as string,
          sourceId: e.sourceId as number | null,
          by: e.byName as string | null,
          reverses: e.reversesNumber as string | null,
          reversedBy: e.reversedByNumber as string | null,
          createdAt: e.createdAt as Date,
          lines: lines
            .filter((l) => l.entryId === id)
            .map((l) => ({
              accountId: l.accountId as number,
              code: l.code as string,
              account: l.accountName as string,
              debit: trimDecimal(l.debit as string),
              credit: trimDecimal(l.credit as string),
              outlet: l.outletName as string | null,
              label: l.labelName as string | null,
              who:
                ((l.companyName ?? l.customerName ?? l.supplierName) as
                  string | null) ?? null,
              detail: l.detail as string | null,
              taxKind: l.taxKind as string | null,
              taxRate: l.taxRate === null ? null : Number(l.taxRate),
            })),
        },
      ];
    });
  }
}

const keyOf = (r: Row) => `${r.source as string}:${r.sourceId as number}`;

// A DATE column comes back as a moment at midnight UTC.
const dayOf = (v: unknown) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
