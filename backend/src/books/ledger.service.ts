import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../audit-log/audit-log.service';
import { assertDays } from '../buying/buying-catalogue.service';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { minorOf } from '../company-sales/company-rules';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { BookCoreService, type BookShop } from './book-core.service';
import type { Line } from './book-lines';
import { again, noteForBooks } from './book-note';
import { BookPostingService } from './book-posting.service';
import type {
  AccountDto,
  ChoiceDto,
  CostOfItemDto,
  EntryDto,
  LabelDto,
  LabelLinkDto,
  ListDto,
  LockDto,
  MoveDto,
  PaperDto,
  RateDto,
  ReverseDto,
} from './books.dto';
import { CostsService, day } from './costs.service';
import { APPS, type Source } from './paper-docs';

type Row = RowDataPacket;
const PAGE = 50;

// Who keeps card and online payments until a payout. The names the orders carry.
export const CARD_COMPANIES = [
  'stripe',
  'nomod',
  'tabby',
  'tamara',
  'paypal',
  'card machine',
  'shopify',
];
const PLACES = ['bank', 'safe', 'card'];
// Accounts that follow from papers. Typed by hand they would no longer agree with the shop.
const FROM_PAPERS = [
  'cash',
  'rider_cash',
  'stock',
  'gift_cards',
  'store_credit',
  'unbilled',
];
// Where money may have gone or come from when the shop's records do not say.
const CHOSEN = [
  'bank',
  'safe',
  'card',
  'gateway',
  'capital',
  'drawings',
  'prepaid',
  'staff',
  'loan',
];

// Everything a person says to the books themselves: answers, moves, labels, accounts,
// entries by hand, rates and locks.
@Injectable()
export class LedgerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
    private readonly posting: BookPostingService,
    private readonly costs: CostsService,
    private readonly audit: AuditLogService,
  ) {}

  private assertDay(shop: BookShop, d: string) {
    assertDays(d);
    if (d > shop.today)
      throw new BadRequestException('That day is still to come');
    if (d < shop.startDate!)
      throw new BadRequestException(
        'That is before your books started. It belongs to the opening balances.',
      );
  }

  private async log(
    ctx: TenantContext,
    action: string,
    entityType: string,
    entityId: number,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ) {
    await this.audit.logCtx(ctx, {
      action: `books.${action}`,
      entityType,
      entityId,
      ...(before && { before }),
      after,
    });
  }

  // ---- needs a look ----

  async tryAgain(ctx: TenantContext, id: number) {
    await this.core.assertStarted(ctx);
    const r = await this.db.execute(
      `UPDATE bookevent SET state = 'waiting', tries = 0, nextTryAt = NOW(3) WHERE id = ? AND shopId = ? AND state IN ('problem', 'waiting')`,
      [id, ctx.shopId],
    );
    if (!r.affectedRows)
      throw new NotFoundException('This is in your books already');
    return { id };
  }

  async choose(ctx: TenantContext, dto: ChoiceDto) {
    await this.core.assertStarted(ctx);
    const account = (await this.core.accounts(ctx.shopId)).find(
      (a) => a.id === dto.accountId && !a.archived,
    );
    if (!account) throw new NotFoundException('Account not found');
    if (
      account.role
        ? !CHOSEN.includes(account.role) &&
          !['cost', 'income'].includes(account.type)
        : false
    )
      throw new BadRequestException('Choose another account for this');
    // The order a return belongs to is what the books look at.
    const sql: Record<ChoiceDto['source'], string> = {
      order: `SELECT id FROM \`order\` WHERE id = ? AND shopId = ? AND awaitingPayment = 0`,
      return: `SELECT o.id FROM orderreturn r JOIN \`order\` o ON o.id = r.orderId WHERE r.id = ? AND o.shopId = ? AND o.awaitingPayment = 0`,
      companypayment: `SELECT id FROM companypayment WHERE id = ? AND shopId = ?`,
      giftcard: `SELECT id FROM giftcard WHERE id = ? AND shopId = ? AND purchaseOrderId IS NULL`,
      cashmove: `SELECT id FROM poscashmove WHERE id = ? AND shopId = ?`,
    };
    const [paper] = await this.db.query<Row[]>(sql[dto.source], [
      dto.sourceId,
      ctx.shopId,
    ]);
    if (!paper) throw new NotFoundException('Not found');
    const source: Source = dto.source === 'return' ? 'order' : dto.source;
    await this.db.transaction(async (conn) => {
      await conn.query(
        `INSERT INTO bookchoice (shopId, source, sourceId, accountId, note, createdByUserId) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE accountId = VALUES(accountId), note = VALUES(note), createdByUserId = VALUES(createdByUserId), createdAt = NOW(3)`,
        [
          ctx.shopId,
          dto.source,
          dto.sourceId,
          dto.accountId,
          dto.note?.trim() || null,
          ctx.userId,
        ],
      );
      await noteForBooks(
        conn,
        ctx.shopId,
        source,
        paper.id as number,
        again('choice'),
      );
    });
    await this.log(ctx, 'answered', dto.source, dto.sourceId, {
      account: account.code,
    });
    return { ok: true };
  }

  async setCost(ctx: TenantContext, dto: CostOfItemDto) {
    const shop = await this.core.assertStarted(ctx);
    const [item] = await this.db.query<Row[]>(
      `SELECT name FROM ingredient WHERE id = ? AND shopId = ?`,
      [dto.ingredientId, ctx.shopId],
    );
    if (!item) throw new NotFoundException('Item not found');
    try {
      const id = await this.db.transaction(async (conn) => {
        await this.posting.lockShop(conn, ctx.shopId);
        return this.posting.setCost(
          conn,
          shop,
          dto.ingredientId,
          dto.cost * minorUnitFactor(shop.currency),
          {
            day: shop.today,
            name: item.name as string,
            userId: ctx.userId,
            clientKey: dto.clientKey,
          },
        );
      });
      if (id)
        await this.log(ctx, 'cost_set', 'ingredient', dto.ingredientId, {
          cost: dto.cost,
        });
    } catch (e) {
      // The same press twice.
      if (!isDuplicateKeyError(e)) throw e;
    }
    return { ok: true };
  }

  async fixStock(ctx: TenantContext, ingredientId: number) {
    await this.core.assertStarted(ctx);
    const [item] = await this.db.query<Row[]>(
      `SELECT id FROM ingredient WHERE id = ? AND shopId = ?`,
      [ingredientId, ctx.shopId],
    );
    if (!item) throw new NotFoundException('Item not found');
    await this.db.transaction((conn) =>
      noteForBooks(conn, ctx.shopId, 'stockfix', ingredientId, again('fix')),
    );
    await this.log(ctx, 'stock_put_right', 'ingredient', ingredientId, {});
    return { ok: true };
  }

  // ---- money that moved ----

  async moves(ctx: TenantContext, q: ListDto) {
    const shop = await this.core.assertStarted(ctx);
    const page = q.page ?? 1;
    const where = `m.shopId = ?${q.from ? ' AND m.movedOn >= ?' : ''}${q.to ? ' AND m.movedOn <= ?' : ''}`;
    const params = [
      ctx.shopId,
      ...(q.from ? [q.from] : []),
      ...(q.to ? [q.to] : []),
    ];
    const [rows, [n]] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT m.*, ${day('m', 'movedOn')} FROM moneymove m WHERE ${where} ORDER BY m.movedOn DESC, m.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        params,
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n FROM moneymove m WHERE ${where}`,
        params,
      ),
    ]);
    return {
      currency: shop.currency,
      total: Number(n.n),
      page,
      pageSize: PAGE,
      from: { cardCompanies: CARD_COMPANIES, apps: APPS },
      items: rows.map((m) => ({
        id: m.id as number,
        kind: m.kind as string,
        movedOn: m.movedOnDay as string,
        amount: trimDecimal(m.amount as string),
        fee: trimDecimal(m.fee as string),
        feeTax: trimDecimal(m.feeTax as string),
        currency: m.currency as string,
        from: m.fromPlace as string | null,
        to: m.toPlace as string | null,
        note: m.note as string | null,
        voided: m.voidedAt !== null,
      })),
    };
  }

  async addMove(ctx: TenantContext, dto: MoveDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.movedOn);
    const bad = (text: string) => new BadRequestException(text);
    const place = (v: string | undefined) => Boolean(v && PLACES.includes(v));
    const from = dto.from ?? null;
    const to = dto.to ?? null;
    if (dto.kind === 'payout') {
      if (!from || ![...CARD_COMPANIES, ...APPS].includes(from))
        throw bad('Choose who paid you');
      if (!to || !['bank', 'safe'].includes(to))
        throw bad('Choose where the money arrived');
    } else if (dto.kind === 'move') {
      if (!place(dto.from) || !place(dto.to) || from === to)
        throw bad('Choose two different places');
    } else if (dto.kind === 'owner_in') {
      if (!place(dto.to) || from) throw bad('Choose where the money went');
    } else if (dto.kind === 'owner_out') {
      if (!place(dto.from) || to) throw bad('Choose where the money came from');
    } else if (place(dto.from) === place(dto.to) || (from && to))
      throw bad('Choose where the money came from, or where it went');
    if (dto.kind !== 'payout' && (dto.fee || dto.feeTax))
      throw bad('Only a payout has a fee');
    if (dto.feeTax && !dto.fee) throw bad('Enter the fee first');
    await this.costs.assertOwn(ctx.shopId, dto);
    const c = shop.currency;
    const v = {
      amount: roundMoney(dto.amount, c),
      fee: roundMoney(dto.fee ?? 0, c),
      feeTax: roundMoney(dto.feeTax ?? 0, c),
    };
    const { id, isNew } = await this.costs.once(
      'moneymove',
      ctx.shopId,
      dto.clientKey,
      async (conn) => {
        const [r] = await conn.query<ResultSetHeader>(
          `INSERT INTO moneymove (shopId, clientKey, kind, movedOn, amount, fee, feeTax, currency, fromPlace, toPlace, outletId, note, createdByUserId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            dto.clientKey,
            dto.kind,
            dto.movedOn,
            v.amount,
            v.fee,
            v.feeTax,
            c,
            from,
            to,
            dto.outletId ?? null,
            dto.note?.trim() || null,
            ctx.userId,
          ],
        );
        await noteForBooks(conn, ctx.shopId, 'moneymove', r.insertId, 'made');
        return r.insertId;
      },
    );
    if (isNew)
      await this.log(ctx, 'money_moved', 'moneymove', id, {
        kind: dto.kind,
        ...v,
        from,
        to,
      });
    return { id };
  }

  // ---- labels ----

  async labels(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const [rows, sums] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT l.*, ${day('l', 'startsOn', 'endsOn')} FROM booklabel l WHERE l.shopId = ? ORDER BY l.archivedAt IS NOT NULL, l.name`,
        [ctx.shopId],
      ),
      this.db.query<Row[]>(
        `SELECT l.labelId, a.type, SUM(l.debit - l.credit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId
          WHERE l.shopId = ? AND l.labelId IS NOT NULL AND a.type IN ('income', 'cost') GROUP BY l.labelId, a.type`,
        [ctx.shopId],
      ),
    ]);
    const f = minorUnitFactor(shop.currency);
    return {
      currency: shop.currency,
      items: rows.map((r) => {
        const of = (type: string) =>
          minorOf(
            (sums.find((s) => s.labelId === r.id && s.type === type)?.n ??
              '0') as string,
            shop.currency,
          );
        const income = -of('income');
        const spent = of('cost');
        return {
          id: r.id as number,
          name: r.name as string,
          budget: trimDecimal(r.budget as string | null),
          startsOn: r.startsOnDay as string | null,
          endsOn: r.endsOnDay as string | null,
          archived: r.archivedAt !== null,
          income: String(income / f),
          spent: String(spent / f),
          result: String((income - spent) / f),
        };
      }),
    };
  }

  async saveLabel(ctx: TenantContext, dto: LabelDto, id?: number) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(dto.startsOn, dto.endsOn);
    if (dto.startsOn && dto.endsOn && dto.endsOn < dto.startsOn)
      throw new BadRequestException('The last day is before the first day');
    const v = [
      dto.name.trim(),
      dto.budget ?? null,
      shop.currency,
      dto.startsOn ?? null,
      dto.endsOn ?? null,
    ];
    try {
      if (!id) {
        const r = await this.db.execute(
          `INSERT INTO booklabel (name, budget, currency, startsOn, endsOn, shopId) VALUES (?, ?, ?, ?, ?, ?)`,
          [...v, ctx.shopId],
        );
        return { id: r.insertId };
      }
      const [have] = await this.db.query<Row[]>(
        `SELECT id FROM booklabel WHERE id = ? AND shopId = ?`,
        [id, ctx.shopId],
      );
      if (!have) throw new NotFoundException('Label not found');
      await this.db.execute(
        `UPDATE booklabel SET name = ?, budget = ?, currency = ?, startsOn = ?, endsOn = ?, archivedAt = NULL WHERE id = ? AND shopId = ?`,
        [...v, id, ctx.shopId],
      );
      return { id };
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictException('You have a label with this name already');
      throw e;
    }
  }

  private async assertPaper(ctx: TenantContext, p: PaperDto) {
    await this.core.assertStarted(ctx);
    const [paper] = await this.db.query<Row[]>(
      p.source === 'order'
        ? `SELECT id FROM \`order\` WHERE id = ? AND shopId = ? AND awaitingPayment = 0`
        : `SELECT id FROM supplierbill WHERE id = ? AND shopId = ?`,
      [p.sourceId, ctx.shopId],
    );
    if (!paper) throw new NotFoundException('Not found');
  }

  async labelOf(ctx: TenantContext, p: PaperDto) {
    await this.assertPaper(ctx, p);
    const [l] = await this.db.query<Row[]>(
      `SELECT labelId FROM booklabellink WHERE shopId = ? AND source = ? AND sourceId = ?`,
      [ctx.shopId, p.source, p.sourceId],
    );
    return { labelId: (l?.labelId as number | undefined) ?? null };
  }

  async linkLabel(ctx: TenantContext, dto: LabelLinkDto) {
    await this.assertPaper(ctx, dto);
    await this.costs.assertOwn(ctx.shopId, { labelId: dto.labelId });
    await this.db.transaction(async (conn) => {
      if (dto.labelId)
        await conn.query(
          `INSERT INTO booklabellink (shopId, source, sourceId, labelId) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE labelId = VALUES(labelId)`,
          [ctx.shopId, dto.source, dto.sourceId, dto.labelId],
        );
      else
        await conn.query(
          `DELETE FROM booklabellink WHERE shopId = ? AND source = ? AND sourceId = ?`,
          [ctx.shopId, dto.source, dto.sourceId],
        );
      await noteForBooks(
        conn,
        ctx.shopId,
        dto.source,
        dto.sourceId,
        again('label'),
      );
    });
    return { ok: true };
  }

  async archiveLabel(ctx: TenantContext, id: number) {
    await this.core.assertStarted(ctx);
    const r = await this.db.execute(
      `UPDATE booklabel SET archivedAt = COALESCE(archivedAt, NOW(3)) WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!r.affectedRows) throw new NotFoundException('Label not found');
    return { id, archived: true };
  }

  // ---- accounts and entries ----

  async saveAccount(ctx: TenantContext, dto: AccountDto, id?: number) {
    await this.core.assertStarted(ctx);
    const code = dto.code.trim();
    const name = dto.name.trim();
    try {
      if (!id) {
        if (!dto.type)
          throw new BadRequestException('Choose what kind of account it is');
        const r = await this.db.execute(
          `INSERT INTO bookaccount (shopId, code, name, type) VALUES (?, ?, ?, ?)`,
          [ctx.shopId, code, name, dto.type],
        );
        await this.log(ctx, 'account_added', 'bookaccount', r.insertId, {
          code,
          name,
          type: dto.type,
        });
        return { id: r.insertId };
      }
      const [a] = await this.db.query<Row[]>(
        `SELECT a.*, (SELECT SUM(l.debit) - SUM(l.credit) FROM bookline l WHERE l.accountId = a.id AND l.shopId = a.shopId) AS balance
           FROM bookaccount a WHERE a.id = ? AND a.shopId = ?`,
        [id, ctx.shopId],
      );
      if (!a) throw new NotFoundException('Account not found');
      if (dto.type && dto.type !== a.type)
        throw new BadRequestException(
          'The kind of an account cannot change. Add a new one.',
        );
      if (dto.archived && (a.role !== null || a.category !== null))
        throw new BadRequestException(
          'Requital posts to this account. You can rename it, but not hide it.',
        );
      if (dto.archived && Number(a.balance ?? 0) !== 0)
        throw new BadRequestException(
          'There is still money on this account. Move it first.',
        );
      await this.db.execute(
        `UPDATE bookaccount SET code = ?, name = ?, archivedAt = ${dto.archived ? 'COALESCE(archivedAt, NOW(3))' : 'NULL'} WHERE id = ? AND shopId = ?`,
        [code, name, id, ctx.shopId],
      );
      await this.log(
        ctx,
        'account_changed',
        'bookaccount',
        id,
        { code, name, archived: Boolean(dto.archived) },
        { code: a.code, name: a.name },
      );
      return { id };
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictException('This code is used already');
      throw e;
    }
  }

  async addEntry(ctx: TenantContext, dto: EntryDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.day);
    const accounts = await this.core.accounts(ctx.shopId);
    const lines: Line[] = [];
    for (const l of dto.lines) {
      const a = accounts.find((x) => x.id === l.accountId && !x.archived);
      if (!a) throw new NotFoundException('Account not found');
      if (a.role && FROM_PAPERS.includes(a.role))
        throw new BadRequestException(
          `"${a.name}" follows from your stock, till and orders. Change it there.`,
        );
      const debit = minorOf(String(l.debit ?? 0), shop.currency);
      const credit = minorOf(String(l.credit ?? 0), shop.currency);
      if (debit > 0 === credit > 0)
        throw new BadRequestException(
          'Each line has one amount, in debit or in credit',
        );
      await this.costs.assertOwn(ctx.shopId, l);
      lines.push({
        to: `acc:${a.id}`,
        amount: debit - credit,
        outletId: l.outletId ?? null,
        labelId: l.labelId ?? null,
      });
    }
    const apart = lines.reduce((n, l) => n + l.amount, 0);
    if (apart)
      throw new BadRequestException(
        `Debit and credit are ${Math.abs(apart) / minorUnitFactor(shop.currency)} apart`,
      );
    return this.write(ctx, dto.clientKey, {
      day: dto.day,
      text: dto.text.trim(),
      source: 'manual',
      lines,
    });
  }

  // A posted entry is never changed. This adds the same one the other way round.
  async reverse(ctx: TenantContext, id: number, dto: ReverseDto) {
    const shop = await this.core.assertStarted(ctx);
    this.assertDay(shop, dto.day);
    const [e] = await this.db.query<Row[]>(
      `SELECT e.id, e.number, e.source, e.clientKey, ${day('e', 'day')}, (SELECT r.clientKey FROM bookentry r WHERE r.reversesEntryId = e.id) AS reversedBy,
              EXISTS (SELECT 1 FROM bookentry r WHERE r.reversesEntryId = e.id) AS reversed
         FROM bookentry e WHERE e.id = ? AND e.shopId = ?`,
      [id, ctx.shopId],
    );
    if (!e) throw new NotFoundException('Entry not found');
    if (e.source !== 'manual')
      throw new BadRequestException(
        'This entry belongs to an order, a bill or a cost. Change that, and the books follow.',
      );
    if (Number(e.reversed) && e.reversedBy !== dto.clientKey)
      throw new ConflictException('This entry was turned round already');
    if (dto.day < (e.dayDay as string))
      throw new BadRequestException(
        'Choose the day of the entry or a later one',
      );
    const rows = await this.db.query<Row[]>(
      `SELECT accountId, outletId, labelId, debit, credit FROM bookline WHERE entryId = ? AND shopId = ? ORDER BY id`,
      [id, ctx.shopId],
    );
    return this.write(ctx, dto.clientKey, {
      day: dto.day,
      text: `${e.number as string} turned round: ${dto.reason.trim()}`,
      source: 'manual',
      reversesEntryId: id,
      lines: rows.map((l) => ({
        to: `acc:${l.accountId as number}`,
        amount:
          minorOf(l.credit as string, shop.currency) -
          minorOf(l.debit as string, shop.currency),
        outletId: l.outletId as number | null,
        labelId: l.labelId as number | null,
      })),
    });
  }

  private async write(
    ctx: TenantContext,
    clientKey: string,
    e: {
      day: string;
      text: string;
      source: string;
      lines: Line[];
      reversesEntryId?: number;
    },
  ) {
    const key = async () =>
      (
        await this.db.query<Row[]>(
          `SELECT id FROM bookentry WHERE shopId = ? AND clientKey = ?`,
          [ctx.shopId, clientKey],
        )
      )[0]?.id as number | undefined;
    try {
      const id = await this.db.transaction(async (conn) => {
        await this.posting.lockShop(conn, ctx.shopId);
        // Read again inside: somebody may have locked the day a moment ago.
        const shop = await this.core.shop(
          ctx.shopId,
          async (sql, params) => (await conn.query<Row[]>(sql, params))[0],
        );
        return this.posting.write(conn, {
          shop,
          journal: 'general',
          sourceId: null,
          clientKey,
          userId: ctx.userId,
          ...e,
        });
      });
      await this.log(
        ctx,
        e.reversesEntryId ? 'entry_reversed' : 'entry_added',
        'bookentry',
        id,
        { text: e.text, day: e.day },
      );
      return { id };
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const id = await key();
      if (id) return { id };
      throw new ConflictException('This entry was turned round already');
    }
  }

  // ---- what another currency is worth ----

  async rates(ctx: TenantContext) {
    const shop = await this.core.assertStarted(ctx);
    const rows = await this.db.query<Row[]>(
      `SELECT r.currency, r.rate, ${day('r', 'day')} FROM bookrate r WHERE r.shopId = ? ORDER BY r.day DESC, r.currency LIMIT 200`,
      [ctx.shopId],
    );
    return {
      currency: shop.currency,
      items: rows.map((r) => ({
        currency: r.currency as string,
        day: r.dayDay as string,
        rate: trimDecimal(r.rate as string),
      })),
    };
  }

  // Papers that are in the books keep the rate they came in with.
  async saveRate(ctx: TenantContext, dto: RateDto) {
    const shop = await this.core.assertStarted(ctx);
    assertDays(dto.day);
    if (dto.currency === shop.currency)
      throw new BadRequestException('Your books are in this currency already');
    await this.db.execute(
      `INSERT INTO bookrate (shopId, currency, day, rate, createdByUserId) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rate = VALUES(rate), createdByUserId = VALUES(createdByUserId), createdAt = NOW(3)`,
      [ctx.shopId, dto.currency, dto.day, dto.rate, ctx.userId],
    );
    await this.db.execute(
      `UPDATE bookevent SET state = 'waiting', tries = 0, nextTryAt = NOW(3) WHERE shopId = ? AND state = 'problem'`,
      [ctx.shopId],
    );
    await this.log(ctx, 'rate_set', 'bookrate', ctx.shopId, {
      currency: dto.currency,
      day: dto.day,
      rate: dto.rate,
    });
    return this.rates(ctx);
  }

  // ---- locks ----

  // Anybody who runs the books may lock further. Opening a locked day again is for the
  // owner alone.
  async lock(ctx: TenantContext, dto: LockDto) {
    const shop = await this.core.assertStarted(ctx);
    const until = dto.until ?? null;
    assertDays(until);
    if (until && until >= shop.today)
      throw new BadRequestException('Choose a day that is over');
    if (until && until < shop.startDate!)
      throw new BadRequestException('Your books start after that day');
    const column = dto.what === 'tax' ? 'taxLockedUntil' : 'lockedUntil';
    const before = await this.db.transaction(async (conn) => {
      await this.posting.lockShop(conn, ctx.shopId);
      const [[r]] = await conn.query<Row[]>(
        `SELECT ${day('b', column)} FROM booksetting b WHERE b.shopId = ? FOR UPDATE`,
        [ctx.shopId],
      );
      const was = r[`${column}Day`] as string | null;
      if (was && (!until || until < was) && !ctx.isOwner)
        throw new ForbiddenException('Only the owner can open a locked day');
      await conn.query(
        `UPDATE booksetting SET ${column} = ?, updatedAt = NOW(3) WHERE shopId = ?`,
        [until, ctx.shopId],
      );
      return was;
    });
    if (before !== until)
      await this.log(
        ctx,
        !until || (before && until < before) ? 'unlocked' : 'locked',
        'booksetting',
        ctx.shopId,
        { what: dto.what, until },
        { until: before },
      );
    // What is still on its way for those days goes to the first open one.
    const [w] = until
      ? await this.db.query<Row[]>(
          `SELECT COUNT(*) AS n FROM bookevent WHERE shopId = ? AND state IN ('waiting', 'problem') AND happenedAt < ?`,
          [
            ctx.shopId,
            new Date(
              this.core.startOf(until, shop.timezone).getTime() + 86_400_000,
            ),
          ],
        )
      : [];
    return { what: dto.what, until, open: Number(w?.n ?? 0) };
  }
}
