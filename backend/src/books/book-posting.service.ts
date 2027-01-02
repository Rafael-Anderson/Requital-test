import { Injectable } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { minorUnitFactor } from '../common/currency-minor-units';
import type { Exec } from '../company-sales/company-core.service';
import { minorOf } from '../company-sales/company-rules';
import { PLATFORM_BASE_CURRENCY } from '../currency-rates/currency-rates.constants';
import { DatabaseService } from '../database/database.service';
import type { Journal, Role } from './book-accounts';
import {
  accountFinder,
  BookCoreService,
  type Account,
  type BookShop,
} from './book-core.service';
import {
  BookProblem,
  convert,
  difference,
  merge,
  nextDay,
  totalOf,
  type Line,
  type Target,
} from './book-lines';
import { DOCS, isSource, type Doc, type StockLine } from './paper-docs';
import { emptyStock, stockIn, stockOut, type StockState } from './stock-value';

// A row written a moment before or after its event still belongs to it.
const GRACE_MS = 10_000;

export interface BookEvent {
  id: number;
  shopId: number;
  source: string;
  sourceId: number;
  event: string;
  happenedAt: Date;
}

export interface NewEntry {
  shop: BookShop;
  journal: Journal;
  // The day it is for. A locked day moves to the next open one.
  day: string;
  text: string;
  source: string;
  sourceId: number | null;
  lines: Line[];
  // Kept apart from the lines of the paper itself, see `posted`.
  stock?: Line[];
  eventId?: number | null;
  clientKey?: string | null;
  userId?: number | null;
  reversesEntryId?: number | null;
}

const TAX_ROLES = ['tax_in', 'tax_out', 'tax_due'];

// The only place that writes entries. An entry is only ever added, never changed or taken
// away, and only when debit and credit are the same.
@Injectable()
export class BookPostingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
  ) {}

  // One at a time for a shop: numbers without gaps, and an average cost that is right.
  async lockShop(conn: PoolConnection, shopId: number) {
    await conn.query(
      `SELECT shopId FROM bookwork WHERE shopId = ? FOR UPDATE`,
      [shopId],
    );
  }

  // Posts one event. Doing it again finds it done.
  async post(event: BookEvent): Promise<'posted' | 'nothing'> {
    return this.db.transaction(async (conn) => {
      const exec: Exec = async (sql, params) =>
        (await conn.query<RowDataPacket[]>(sql, params))[0];
      await this.lockShop(conn, event.shopId);
      const [now] = await exec(
        `SELECT state FROM bookevent WHERE id = ? FOR UPDATE`,
        [event.id],
      );
      if (!now) return 'nothing';
      if (now.state === 'posted' || now.state === 'nothing')
        return now.state as 'posted' | 'nothing';
      const shop = await this.core.shop(event.shopId, exec);
      const made = await this.entryFor(conn, exec, shop, event);
      const state = made ? 'posted' : 'nothing';
      await conn.query(
        `UPDATE bookevent SET state = ?, problem = NULL, doneAt = NOW(3) WHERE id = ?`,
        [state, event.id],
      );
      return state;
    });
  }

  private async entryFor(
    conn: PoolConnection,
    exec: Exec,
    shop: BookShop,
    event: BookEvent,
  ): Promise<number | null> {
    // A practice shop never has books, whatever a row says.
    if (!shop.active || !shop.startDate || shop.row.practiceOfShopId !== null)
      return null;
    if (!isSource(event.source))
      throw new Error(`Unknown source ${event.source}`);
    const start = this.core.startOf(shop.startDate, shop.timezone);
    const eventDay = this.dayOf(event.happenedAt, shop.timezone);
    if (event.happenedAt < start && event.source !== 'opening') return null;
    const asOf = new Date(event.happenedAt.getTime() + GRACE_MS);
    const read = (at: Date) =>
      DOCS[event.source as keyof typeof DOCS]({
        exec,
        shop,
        id: event.sourceId,
        asOf: at,
      });
    const doc = await read(asOf);
    if (!doc) return null;
    // A paper of before the books is in the opening balances, unless it was only written
    // down later. That one counts on the first day.
    if (
      doc.day &&
      doc.day < shop.startDate &&
      (!shop.startedAt || event.happenedAt <= shop.startedAt)
    )
      return null;
    const day = doc.day ?? eventDay;

    const [known] = await exec(
      `SELECT currency, rate, beforeJson FROM bookdoc WHERE shopId = ? AND source = ? AND sourceId = ?`,
      [shop.id, event.source, event.sourceId],
    );
    let rate = known ? Number(known.rate) : 1;
    let before = known
      ? (parsed(known.beforeJson) as {
          lines: Line[];
          stock: StockLine[];
        } | null)
      : null;
    if (!known) {
      rate = await this.rateFor(exec, shop, doc.currency, day);
      const was = doc.baseline
        ? await read(new Date(start.getTime() - 1))
        : null;
      before =
        was && (was.lines.length || was.stock?.length)
          ? { lines: was.lines, stock: was.stock ?? [] }
          : null;
      await conn.query(
        `INSERT INTO bookdoc (shopId, source, sourceId, currency, rate, beforeJson) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          shop.id,
          event.source,
          event.sourceId,
          doc.currency,
          rate,
          before ? JSON.stringify(before) : null,
        ],
      );
    }
    const units =
      minorUnitFactor(shop.currency) / minorUnitFactor(doc.currency);
    const factor = rate * units;
    const accounts = await this.core.accounts(shop.id, exec);
    const find = accountFinder(accounts);
    const fixed = (lines: Line[]) =>
      merge(lines.map((l) => ({ ...l, to: `acc:${find(l.to)}` as Target })));
    const wanted = fixed(convert(merge(doc.lines), rate, units));
    const was = before ? fixed(convert(merge(before.lines), rate, units)) : [];
    const have = await this.posted(exec, shop, event.source, event.sourceId);
    const lines = difference(wanted, [...was, ...have]);
    const stock = await this.moveStock(
      conn,
      exec,
      shop,
      event,
      this.withoutBefore(doc, before?.stock ?? []),
      factor,
      day,
    );
    if (!lines.length && !stock.length) return null;
    return this.write(conn, {
      shop,
      journal: doc.journal,
      day,
      text: doc.text,
      source: event.source,
      sourceId: event.sourceId,
      lines,
      stock,
      eventId: event.id,
    });
  }

  dayOf(at: Date, timezone: string) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at);
  }

  // One unit of the paper's currency in the currency of the books.
  async rateFor(exec: Exec, shop: BookShop, currency: string, day: string) {
    if (currency === shop.currency) return 1;
    const [own] = await exec(
      `SELECT rate FROM bookrate WHERE shopId = ? AND currency = ? AND day <= ? ORDER BY day DESC LIMIT 1`,
      [shop.id, currency, day],
    );
    if (own) return Number(own.rate);
    const rows = await exec(
      `SELECT quoteCurrency, rate FROM currencyrate WHERE baseCurrency = ? AND quoteCurrency IN (?, ?)`,
      [PLATFORM_BASE_CURRENCY, currency, shop.currency],
    );
    const of = (c: string) =>
      c === PLATFORM_BASE_CURRENCY
        ? 1
        : Number(rows.find((r) => r.quoteCurrency === c)?.rate ?? 0);
    if (!of(currency) || !of(shop.currency))
      throw new BookProblem(
        `This paper is in ${currency}. Add what one ${currency} is worth in ${shop.currency}, then try again.`,
      );
    return of(shop.currency) / of(currency);
  }

  // What this paper has in the books already, without its stock.
  async posted(
    exec: Exec,
    shop: BookShop,
    source: string,
    sourceId: number,
  ): Promise<Line[]> {
    const rows = await exec(
      `SELECT accountId, outletId, labelId, detail, customerId, companyId, supplierId, taxKind, taxRate,
              SUM(debit) - SUM(credit) AS amount
         FROM bookline WHERE shopId = ? AND source = ? AND sourceId = ?
        GROUP BY accountId, outletId, labelId, detail, customerId, companyId, supplierId, taxKind, taxRate`,
      [shop.id, source, sourceId],
    );
    return rows.map((r) => ({
      to: `acc:${r.accountId as number}`,
      amount: minorOf(r.amount as string, shop.currency),
      outletId: r.outletId as number | null,
      labelId: r.labelId as number | null,
      detail: r.detail as string | null,
      customerId: r.customerId as number | null,
      companyId: r.companyId as number | null,
      supplierId: r.supplierId as number | null,
      taxKind: r.taxKind as string | null,
      taxRate: r.taxRate === null ? null : Number(r.taxRate),
    }));
  }

  private withoutBefore(doc: Doc, before: StockLine[]): StockLine[] {
    const all = [...(doc.stock ?? [])];
    for (const b of before) {
      const i = all.findIndex((s) => sameStock(s, b));
      if (i >= 0)
        all[i] = { ...all[i], quantity: all[i].quantity - b.quantity };
      else all.push({ ...b, quantity: -b.quantity });
    }
    return all;
  }

  // The stock side: what has to move so that this paper has moved what it should have.
  private async moveStock(
    conn: PoolConnection,
    exec: Exec,
    shop: BookShop,
    event: Pick<BookEvent, 'id' | 'source' | 'sourceId'>,
    wanted: StockLine[],
    factor: number,
    day: string,
  ): Promise<Line[]> {
    const c = shop.currency;
    const have = await exec(
      `SELECT ingredientId, outletId, against, SUM(quantity) AS quantity, SUM(\`unknown\`) AS unk, COALESCE(SUM(value), 0) AS value
         FROM bookstock WHERE shopId = ? AND source = ? AND sourceId = ? GROUP BY ingredientId, outletId, against`,
      [shop.id, event.source, event.sourceId],
    );
    const todo = new Map<
      string,
      { want: StockLine; got: RowDataPacket | null }
    >();
    const key = (s: {
      ingredientId: unknown;
      outletId: unknown;
      against: unknown;
    }) => [s.ingredientId, s.outletId ?? '', s.against].join('|');
    for (const w of wanted) {
      const k = key(w);
      const t = todo.get(k);
      if (!t) todo.set(k, { want: { ...w }, got: null });
      else {
        t.want.quantity += w.quantity;
        if (w.value === null || t.want.value === null) t.want.value = null;
        else if (w.value !== undefined)
          t.want.value = (t.want.value ?? 0) + w.value;
      }
    }
    for (const h of have) {
      const k = key(h as unknown as StockLine);
      const t = todo.get(k);
      if (t) t.got = h;
      else
        todo.set(k, {
          want: {
            ingredientId: h.ingredientId as number,
            outletId: h.outletId as number | null,
            quantity: 0,
            against: h.against as Role,
          },
          got: h,
        });
    }
    const out: Line[] = [];
    const list = [...todo.values()].sort(
      (a, b) => a.want.ingredientId - b.want.ingredientId,
    );
    for (const { want, got } of list) {
      const gotQ = Number(got?.quantity ?? 0);
      const gotUnknown = Number(got?.unk ?? 0);
      const gotV = got ? minorOf(got.value as string, c) : 0;
      const quantity = want.quantity - gotQ;
      const fixedValue =
        want.value === undefined || want.value === null
          ? want.value
          : Math.round(want.value * factor) - gotV;
      if (!quantity && !fixedValue) continue;
      const item = await this.stockOf(exec, shop, want.ingredientId);
      if (!item) continue;
      let next: StockState;
      let value: number | null;
      let unknown = 0;
      let late = 0;
      const use = (r: ReturnType<typeof stockIn>) => {
        next = r.next;
        value = r.step.value;
        late += r.step.late;
        return r;
      };
      next = item;
      value = null;
      if (fixedValue !== undefined && fixedValue !== null) {
        if (quantity) use(stockIn(item, quantity, fixedValue));
        else {
          // Freight and customs: on what is still here, and on what was sold already.
          const here = Math.max(0, item.quantity - item.unknown);
          const part = want.of
            ? Math.round((fixedValue * Math.min(here, want.of)) / want.of)
            : here
              ? fixedValue
              : 0;
          use(stockIn(item, 0, part));
          late += fixedValue - part;
          value = fixedValue;
        }
      } else if (quantity < 0) {
        const r = use(stockOut(item, -quantity));
        unknown = -r.step.unknown;
      } else if (gotQ < 0) {
        // Comes back at what it left for.
        const back = Math.min(quantity, Math.max(0, -gotUnknown));
        const knownBack = quantity - back;
        const knownOut = -(gotQ - gotUnknown);
        const worth = knownOut
          ? Math.round((-gotV * Math.min(knownBack, knownOut)) / knownOut)
          : 0;
        if (knownBack) use(stockIn(item, knownBack, worth));
        next = {
          ...next,
          quantity: next.quantity + back,
          unknown: next.unknown + back,
        };
        unknown = back;
      } else {
        // Found again at the shelf: worth what the others are. Added by hand as bought: what
        // the shop says it costs.
        const cost =
          want.against === 'stock_diff' && item.average !== null
            ? item.average
            : await this.costOf(exec, shop, want.ingredientId, day);
        const r = use(
          stockIn(
            item,
            quantity,
            fixedValue === null || cost === null
              ? null
              : Math.round(cost * quantity),
          ),
        );
        unknown = r.step.unknown;
      }
      await conn.query(
        `INSERT INTO bookstock (shopId, ingredientId, outletId, eventId, source, sourceId, against, quantity, \`unknown\`, value, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          shop.id,
          want.ingredientId,
          want.outletId,
          event.id || null,
          event.source,
          event.sourceId,
          want.against,
          quantity,
          unknown,
          value === null ? null : this.text(value, c),
          day,
        ],
      );
      await this.saveStock(conn, shop, want.ingredientId, next);
      const tags = { outletId: want.outletId };
      if (value)
        out.push(
          { to: 'stock', amount: value, ...tags },
          { to: want.against, amount: -value, ...tags },
        );
      if (late)
        out.push(
          { to: 'stock', amount: -late, ...tags },
          { to: 'cogs', amount: late, ...tags },
        );
    }
    return merge(out);
  }
  // NULL for something whose stock the shop does not count.
  private async stockOf(
    exec: Exec,
    shop: BookShop,
    ingredientId: number,
  ): Promise<StockState | null> {
    const [i] = await exec(
      `SELECT i.id, v.quantity, v.\`unknown\` AS unk, v.value, v.averageCost FROM ingredient i
         LEFT JOIN stockvalue v ON v.ingredientId = i.id AND v.shopId = i.shopId
        WHERE i.id = ? AND i.shopId = ?`,
      [ingredientId, shop.id],
    );
    if (!i) return null;
    if (i.quantity === null) return emptyStock();
    return {
      quantity: i.quantity as number,
      unknown: i.unk as number,
      value: minorOf(i.value as string, shop.currency),
      average:
        i.averageCost === null
          ? null
          : Number(i.averageCost) * minorUnitFactor(shop.currency),
    };
  }

  private async saveStock(
    conn: PoolConnection,
    shop: BookShop,
    ingredientId: number,
    s: StockState,
  ) {
    const f = minorUnitFactor(shop.currency);
    await conn.query(
      `INSERT INTO stockvalue (shopId, ingredientId, quantity, \`unknown\`, value, averageCost) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE quantity = VALUES(quantity), \`unknown\` = VALUES(\`unknown\`), value = VALUES(value), averageCost = VALUES(averageCost), updatedAt = NOW(3)`,
      [
        shop.id,
        ingredientId,
        s.quantity,
        s.unknown,
        this.text(s.value, shop.currency),
        s.average === null ? null : (s.average / f).toFixed(6),
      ],
    );
  }

  // What the shop itself says one piece costs, in the smallest unit of the books.
  async costOf(
    exec: Exec,
    shop: BookShop,
    ingredientId: number,
    day: string,
  ): Promise<number | null> {
    const [r] = await exec(
      `SELECT COALESCE(i.costPerUnit, p.costPrice) AS cost, s.currency FROM ingredient i JOIN shop s ON s.id = i.shopId
         LEFT JOIN product p ON p.id = i.shadowProductId WHERE i.id = ? AND i.shopId = ?`,
      [ingredientId, shop.id],
    );
    if (!r || r.cost === null || Number(r.cost) <= 0) return null;
    const rate = await this.rateFor(exec, shop, r.currency as string, day);
    return Number(r.cost) * rate * minorUnitFactor(shop.currency);
  }

  // Somebody said what a piece had cost: everything that waited for it gets its value.
  async setCost(
    conn: PoolConnection,
    shop: BookShop,
    ingredientId: number,
    unit: number,
    p: { day: string; name: string; userId: number; clientKey: string },
  ): Promise<number | null> {
    const exec: Exec = async (sql, params) =>
      (await conn.query<RowDataPacket[]>(sql, params))[0];
    const rows = await exec(
      `SELECT id, outletId, against, quantity, \`unknown\` AS unk, value FROM bookstock
        WHERE shopId = ? AND ingredientId = ? AND \`unknown\` <> 0 ORDER BY id FOR UPDATE`,
      [shop.id, ingredientId],
    );
    if (!rows.length) return null;
    const item = await this.stockOf(exec, shop, ingredientId);
    if (!item) return null;
    const lines: Line[] = [];
    let worth = 0;
    for (const r of rows) {
      const v = Math.round((r.unk as number) * unit);
      worth += v;
      const tags = { outletId: r.outletId as number | null };
      lines.push(
        { to: 'stock', amount: v, ...tags },
        { to: r.against as Role, amount: -v, ...tags },
      );
      await conn.query(
        `UPDATE bookstock SET \`unknown\` = 0, value = COALESCE(value, 0) + ? WHERE id = ?`,
        [this.text(v, shop.currency), r.id],
      );
    }
    const value = item.value + worth;
    await this.saveStock(conn, shop, ingredientId, {
      quantity: item.quantity,
      unknown: 0,
      value,
      average:
        item.quantity > 0 && value > 0
          ? value / item.quantity
          : (item.average ?? unit),
    });
    return this.write(conn, {
      shop,
      journal: 'general',
      day: p.day,
      text: `Cost of ${p.name}`,
      source: 'cost',
      sourceId: ingredientId,
      lines: [],
      stock: merge(lines),
      userId: p.userId,
      clientKey: p.clientKey,
    });
  }

  text(minor: number, currency: string) {
    const f = minorUnitFactor(currency);
    return (minor / f).toFixed(String(f).length - 1);
  }

  async write(conn: PoolConnection, e: NewEntry): Promise<number> {
    const { shop } = e;
    const all = [
      ...e.lines.map((l) => ({ ...l, source: e.source })),
      ...(e.stock ?? []).map((l) => ({ ...l, source: 'stock' })),
    ];
    if (
      !all.length ||
      all.some((l) => !Number.isSafeInteger(l.amount)) ||
      totalOf(all) !== 0
    )
      throw new Error(
        `Entry for ${e.source} ${e.sourceId ?? ''} is out by ${totalOf(all)}`,
      );
    const exec: Exec = async (sql, params) =>
      (await conn.query<RowDataPacket[]>(sql, params))[0];
    const accounts = await this.core.accounts(shop.id, exec);
    const find = accountFinder(accounts);
    const day = this.openDay(
      shop,
      e.day,
      accounts,
      all.map((l) => find(l.to)),
    );
    await conn.query(
      `UPDATE bookjournal SET lastNumber = LAST_INSERT_ID(lastNumber + 1) WHERE shopId = ? AND journal = ?`,
      [shop.id, e.journal],
    );
    const [journal] = await exec(
      `SELECT prefix, LAST_INSERT_ID() AS n FROM bookjournal WHERE shopId = ? AND journal = ?`,
      [shop.id, e.journal],
    );
    const [made] = await conn.query(
      `INSERT INTO bookentry (shopId, journal, number, day, belongsTo, currency, text, source, sourceId, eventId, reversesEntryId, clientKey, createdByUserId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        shop.id,
        e.journal,
        `${journal.prefix as string}-${String(journal.n).padStart(5, '0')}`,
        day,
        day === e.day ? null : e.day,
        shop.currency,
        e.text.slice(0, 255),
        e.source,
        e.sourceId,
        e.eventId ?? null,
        e.reversesEntryId ?? null,
        e.clientKey ?? null,
        e.userId ?? null,
      ],
    );
    const id = (made as { insertId: number }).insertId;
    await conn.query(
      `INSERT INTO bookline (shopId, entryId, accountId, day, source, sourceId, debit, credit, outletId, labelId, detail, customerId, companyId, supplierId, taxKind, taxRate)
       VALUES ${all.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      all.flatMap((l) => [
        shop.id,
        id,
        find(l.to),
        day,
        l.source,
        e.sourceId,
        l.amount > 0 ? this.text(l.amount, shop.currency) : 0,
        l.amount < 0 ? this.text(-l.amount, shop.currency) : 0,
        l.outletId ?? null,
        l.labelId ?? null,
        l.detail?.slice(0, 40) ?? null,
        l.customerId ?? null,
        l.companyId ?? null,
        l.supplierId ?? null,
        l.taxKind ?? null,
        l.taxRate ?? null,
      ]),
    );
    // Once more on what was really saved, before anything is kept.
    const [sum] = await exec(
      `SELECT SUM(debit) = SUM(credit) AS same, COUNT(*) AS n FROM bookline WHERE entryId = ?`,
      [id],
    );
    if (!Number(sum.same) || Number(sum.n) !== all.length)
      throw new Error(`Entry ${id} does not balance`);
    return id;
  }

  // The tax lock only holds back entries that change a tax return.
  private openDay(
    shop: BookShop,
    day: string,
    accounts: Account[],
    used: number[],
  ): string {
    const ids = new Set(used);
    const tax = accounts.some(
      (a) =>
        ids.has(a.id) &&
        (TAX_ROLES.includes(a.role ?? '') || a.type === 'income'),
    );
    const locks = [shop.lockedUntil, tax ? shop.taxLockedUntil : null];
    let open = shop.startDate && day < shop.startDate ? shop.startDate : day;
    for (const l of locks) if (l && open <= l) open = nextDay(l);
    return open;
  }
}

const sameStock = (a: StockLine, b: StockLine) =>
  a.ingredientId === b.ingredientId &&
  (a.outletId ?? null) === (b.outletId ?? null) &&
  a.against === b.against;

const parsed = (v: unknown) =>
  typeof v === 'string' ? (JSON.parse(v) as unknown) : v;
