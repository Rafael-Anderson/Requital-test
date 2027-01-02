import { again, noteForBooks } from '../books/book-note';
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
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
  minorUnitDecimals,
  minorUnitFactor,
} from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { assertDays } from '../buying/buying-catalogue.service';
import { AGE_GROUPS, ageOf, minorOf, type AgeGroup } from './company-rules';
import {
  CompanyCoreService,
  execOn,
  inList,
  type ShopFacts,
} from './company-core.service';
import { INVOICE_COLUMNS } from './company-invoices.service';
import {
  exposureOf,
  orderStates,
  refreshOrders,
  unusedCredit,
} from './company-ledger';
import type {
  CompanyPaymentDto,
  StatementDto,
  UseCreditDto,
} from './company-sales.dto';

interface Part {
  invoiceId: number;
  // In the smallest unit.
  amount: number;
}

export interface NewPayment {
  companyId: number;
  direction: 'in' | 'out';
  paidOn: string;
  method: string;
  reference: string | null;
  // In the smallest unit.
  amount: number;
  currency: string;
  note: string | null;
  outletId: number | null;
  chargeId?: number | null;
  clientKey: string | null;
  userId: number | null;
}

// Money of companies: what came in and which invoices it is for, what is owed and how
// late, and a statement. We only write down what happened; nothing is charged here.
@Injectable()
export class CompanyMoneyService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly audit: AuditLogService,
  ) {}

  private say(minor: number, currency: string) {
    return `${currency} ${(minor / minorUnitFactor(currency)).toFixed(minorUnitDecimals(currency))}`;
  }

  // ------------------------------------------------------------ payments

  // Open invoices of a company, oldest due date first. The company is locked, so nobody
  // else changes them in the meantime.
  private async open(
    conn: PoolConnection,
    shopId: number,
    companyId: number,
    currency: string,
  ) {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, number, total, paidAmount, creditedAmount FROM companyinvoice
        WHERE shopId = ? AND companyId = ? AND currency = ? AND kind IN ('invoice', 'deposit')
          AND total - paidAmount - creditedAmount > 0
        ORDER BY dueOn, id FOR UPDATE`,
      [shopId, companyId, currency],
    );
    return rows.map((r) => ({
      id: r.id as number,
      number: r.number as string,
      open:
        minorOf(r.total as string, currency) -
        minorOf(r.paidAmount as string, currency) -
        minorOf(r.creditedAmount as string, currency),
    }));
  }

  private share(
    open: { id: number; number: string; open: number }[],
    amount: number,
    parts: Part[] | undefined,
    currency: string,
  ): Part[] {
    if (parts) {
      const sum = parts.reduce((n, p) => n + p.amount, 0);
      if (sum > amount)
        throw new BadRequestException(
          'The amounts for the invoices are more than the payment',
        );
      for (const p of parts) {
        const i = open.find((x) => x.id === p.invoiceId);
        if (!i)
          throw new ConflictException(
            'One of these invoices is paid already. Open the page again.',
          );
        if (p.amount > i.open)
          throw new ConflictException(
            `Only ${this.say(i.open, currency)} is open on ${i.number}`,
          );
      }
      return parts.filter((p) => p.amount > 0);
    }
    let left = amount;
    const out: Part[] = [];
    for (const i of open) {
      if (left <= 0) break;
      const take = Math.min(left, i.open);
      left -= take;
      out.push({ invoiceId: i.id, amount: take });
    }
    return out;
  }

  private async use(
    conn: PoolConnection,
    shopId: number,
    paymentId: number,
    parts: Part[],
    currency: string,
  ) {
    const f = minorUnitFactor(currency);
    for (const p of parts) {
      await conn.query(
        `INSERT INTO companypaymentpart (shopId, paymentId, invoiceId, amount) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE amount = amount + VALUES(amount)`,
        [shopId, paymentId, p.invoiceId, p.amount / f],
      );
      const [res] = await conn.query<ResultSetHeader>(
        `UPDATE companyinvoice SET paidAmount = paidAmount + ? WHERE id = ? AND shopId = ?
            AND total - paidAmount - creditedAmount >= ?`,
        [p.amount / f, p.invoiceId, shopId, p.amount / f],
      );
      if (res.affectedRows !== 1)
        throw new ConflictException('That invoice changed. Try again.');
    }
  }

  // Under the lock of the company, in the caller's transaction.
  async record(
    conn: PoolConnection,
    shopId: number,
    p: NewPayment,
    parts?: Part[],
  ): Promise<number> {
    if (p.direction === 'out') {
      const has =
        (await unusedCredit(execOn(conn), shopId, [p.companyId])).get(
          `${p.companyId}:${p.currency}`,
        ) ?? 0;
      if (p.amount > has)
        throw new ConflictException(
          `Only ${this.say(Math.max(0, has), p.currency)} can be given back. That is what they paid and have not used.`,
        );
    }
    const shared =
      p.direction === 'in'
        ? this.share(
            await this.open(conn, shopId, p.companyId, p.currency),
            p.amount,
            parts,
            p.currency,
          )
        : [];
    const number = await this.core.nextNumber(conn, shopId, 'payment');
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO companypayment (shopId, companyId, number, direction, paidOn, method, reference, amount, currency,
                                   note, outletId, chargeId, clientKey, createdByUserId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        shopId,
        p.companyId,
        number,
        p.direction,
        p.paidOn,
        p.method,
        p.reference,
        p.amount / minorUnitFactor(p.currency),
        p.currency,
        p.note,
        p.outletId,
        p.chargeId ?? null,
        p.clientKey,
        p.userId || null,
      ],
    );
    await this.use(conn, shopId, res.insertId, shared, p.currency);
    await refreshOrders(
      conn,
      shopId,
      shared.map((s) => s.invoiceId),
    );
    const id = res.insertId;
    await noteForBooks(conn, shopId, 'companypayment', id, 'made');
    await noteForBooks(conn, shopId, 'company', p.companyId, `paid:${id}`);
    return id;
  }

  async pay(ctx: TenantContext, companyId: number, dto: CompanyPaymentDto) {
    const shop = await this.core.assertMoney(ctx);
    await this.core.company(ctx.shopId, companyId);
    assertDays(dto.paidOn);
    if (dto.paidOn > shop.today)
      throw new BadRequestException('That day is not here yet');
    if (dto.outletId) {
      const [o] = await this.core.pool(
        `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
        [dto.outletId, ctx.shopId],
      );
      if (!o) throw new NotFoundException('Branch not found');
    }
    if (dto.direction === 'out' && dto.parts?.length)
      throw new BadRequestException(
        'Money given back is not for an invoice. Make a credit note first.',
      );
    const amount = minorOf(dto.amount, dto.currency);
    const find = async () => {
      const [r] = await this.core.pool(
        `SELECT id FROM companypayment WHERE shopId = ? AND clientKey = ?`,
        [ctx.shopId, dto.clientKey],
      );
      return (r?.id as number | undefined) ?? null;
    };
    let id = await find();
    if (id === null) {
      try {
        id = await retryOnLockConflict(() =>
          this.db.transaction(async (conn) => {
            await this.core.lockCompany(conn, ctx.shopId, companyId);
            return this.record(
              conn,
              ctx.shopId,
              {
                companyId,
                direction: dto.direction,
                paidOn: dto.paidOn,
                method: dto.method,
                reference: dto.reference?.trim() || null,
                amount,
                currency: dto.currency,
                note: dto.note?.trim() || null,
                outletId: dto.outletId ?? null,
                clientKey: dto.clientKey,
                userId: ctx.userId,
              },
              dto.parts?.map((p) => ({
                invoiceId: p.invoiceId,
                amount: minorOf(p.amount, dto.currency),
              })),
            );
          }),
        );
        await this.audit.logCtx(ctx, {
          action:
            dto.direction === 'in'
              ? 'company_payment.recorded'
              : 'company_payment.given_back',
          entityType: 'companypayment',
          entityId: id,
          after: {
            companyId,
            amount: dto.amount,
            currency: dto.currency,
            method: dto.method,
          },
        });
      } catch (err) {
        // The same press at the same moment: the other one did it.
        const other =
          isDuplicateKeyError(err) || err instanceof ConflictException
            ? await find()
            : null;
        if (other === null) throw err;
        id = other;
      }
    }
    return this.payment(ctx, id);
  }

  async payment(ctx: TenantContext, id: number) {
    await this.core.assertMoney(ctx);
    const [p] = await this.core.pool(
      `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS paidOn, c.name AS companyName, u.name AS byName
         FROM companypayment p JOIN company c ON c.id = p.companyId LEFT JOIN user u ON u.id = p.createdByUserId
        WHERE p.id = ? AND p.shopId = ?`,
      [id, ctx.shopId],
    );
    if (!p) throw new NotFoundException('Payment not found');
    const parts = await this.core.pool(
      `SELECT x.invoiceId, x.amount, i.number FROM companypaymentpart x JOIN companyinvoice i ON i.id = x.invoiceId
        WHERE x.paymentId = ? AND x.shopId = ? ORDER BY x.id`,
      [id, ctx.shopId],
    );
    return {
      ...paymentOut(p),
      company: { id: p.companyId as number, name: p.companyName as string },
      by: p.byName as string | null,
      parts: parts.map((x) => ({
        invoiceId: x.invoiceId as number,
        number: x.number as string,
        amount: Number(x.amount),
      })),
    };
  }

  async payments(ctx: TenantContext, companyId?: number, page = 1) {
    await this.core.assertMoney(ctx);
    const size = 30;
    const where = `p.shopId = ?${companyId ? ' AND p.companyId = ?' : ''}`;
    const params = [ctx.shopId, ...(companyId ? [companyId] : [])];
    const [[n], rows] = await Promise.all([
      this.core.pool(
        `SELECT COUNT(*) AS n FROM companypayment p WHERE ${where}`,
        params,
      ),
      this.core.pool(
        `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS paidOn, c.name AS companyName,
                (SELECT COALESCE(SUM(x.amount), 0) FROM companypaymentpart x WHERE x.paymentId = p.id) AS used,
                (SELECT GROUP_CONCAT(i.number ORDER BY i.id SEPARATOR ', ') FROM companypaymentpart x JOIN companyinvoice i ON i.id = x.invoiceId WHERE x.paymentId = p.id) AS papers
           FROM companypayment p JOIN company c ON c.id = p.companyId
          WHERE ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
        [...params, size, (page - 1) * size],
      ),
    ]);
    return {
      page,
      pageSize: size,
      total: Number(n.n),
      data: rows.map((p) => ({
        ...paymentOut(p),
        company: { id: p.companyId as number, name: p.companyName as string },
        used: Number(p.used),
        papers: (p.papers as string | null) ?? '',
      })),
    };
  }

  // Money that is there already goes on invoices.
  async useCredit(ctx: TenantContext, companyId: number, dto: UseCreditDto) {
    await this.core.assertMoney(ctx);
    const used = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.core.lockCompany(conn, ctx.shopId, companyId);
        const has =
          (await unusedCredit(execOn(conn), ctx.shopId, [companyId])).get(
            `${companyId}:${dto.currency}`,
          ) ?? 0;
        if (has <= 0) throw new ConflictException('There is no unused money');
        const parts = this.share(
          await this.open(conn, ctx.shopId, companyId, dto.currency),
          has,
          dto.parts?.map((p) => ({
            invoiceId: p.invoiceId,
            amount: minorOf(p.amount, dto.currency),
          })),
          dto.currency,
        );
        if (!parts.length)
          throw new ConflictException('There is no open invoice');
        // From the oldest payment on, each only for what it has left. Money given back
        // was taken from the newest.
        const [rows] = await conn.query<RowDataPacket[]>(
          `SELECT p.id, p.direction, p.amount, (SELECT COALESCE(SUM(x.amount), 0) FROM companypaymentpart x WHERE x.paymentId = p.id) AS used
             FROM companypayment p WHERE p.shopId = ? AND p.companyId = ? AND p.currency = ? AND p.voidedAt IS NULL
            ORDER BY p.paidOn, p.id`,
          [ctx.shopId, companyId, dto.currency],
        );
        const left = rows
          .filter((r) => r.direction === 'in')
          .map((r) => ({
            id: r.id as number,
            free:
              minorOf(r.amount as string, dto.currency) -
              minorOf(r.used as string, dto.currency),
          }));
        let back = rows
          .filter((r) => r.direction === 'out')
          .reduce((n, r) => n + minorOf(r.amount as string, dto.currency), 0);
        for (const p of [...left].reverse()) {
          const take = Math.min(back, p.free);
          p.free -= take;
          back -= take;
        }
        for (const part of parts) {
          let need = part.amount;
          for (const p of left) {
            if (need <= 0) break;
            const take = Math.min(need, p.free);
            if (take <= 0) continue;
            await this.use(
              conn,
              ctx.shopId,
              p.id,
              [{ invoiceId: part.invoiceId, amount: take }],
              dto.currency,
            );
            p.free -= take;
            need -= take;
          }
        }
        await refreshOrders(
          conn,
          ctx.shopId,
          parts.map((p) => p.invoiceId),
        );
        await noteForBooks(
          conn,
          ctx.shopId,
          'company',
          companyId,
          again('used'),
        );
        return parts.reduce((n, p) => n + p.amount, 0);
      }),
    );
    const amount = used / minorUnitFactor(dto.currency);
    await this.audit.logCtx(ctx, {
      action: 'company_credit.used',
      entityType: 'company',
      entityId: companyId,
      after: { amount, currency: dto.currency },
    });
    return { used: amount, currency: dto.currency };
  }

  // A payment that was typed by mistake. It stays in the list, crossed out.
  async takeBack(ctx: TenantContext, id: number, reason: string) {
    await this.core.assertMoney(ctx);
    const p = await this.payment(ctx, id);
    if (p.method === 'card_online')
      throw new ConflictException(
        'This was a real card payment. Give the money back at the card company, then record it as money given back.',
      );
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.core.lockCompany(conn, ctx.shopId, p.company.id);
        const [parts] = await conn.query<RowDataPacket[]>(
          `SELECT invoiceId, amount FROM companypaymentpart WHERE paymentId = ? AND shopId = ? ORDER BY invoiceId FOR UPDATE`,
          [id, ctx.shopId],
        );
        const [res] = await conn.query<ResultSetHeader>(
          `UPDATE companypayment SET voidedAt = NOW(3), voidReason = ?, voidedByUserId = ? WHERE id = ? AND shopId = ? AND voidedAt IS NULL`,
          [reason.trim(), ctx.userId || null, id, ctx.shopId],
        );
        if (res.affectedRows !== 1)
          throw new ConflictException('This payment was taken back already');
        for (const x of parts)
          await conn.query(
            `UPDATE companyinvoice SET paidAmount = paidAmount - ? WHERE id = ? AND shopId = ?`,
            [x.amount, x.invoiceId, ctx.shopId],
          );
        await conn.query(
          `DELETE FROM companypaymentpart WHERE paymentId = ? AND shopId = ?`,
          [id, ctx.shopId],
        );
        const has =
          (await unusedCredit(execOn(conn), ctx.shopId, [p.company.id])).get(
            `${p.company.id}:${p.currency}`,
          ) ?? 0;
        if (has < 0)
          throw new ConflictException(
            'Part of this money was given back already. Take that back first.',
          );
        await refreshOrders(
          conn,
          ctx.shopId,
          parts.map((x) => x.invoiceId as number),
        );
        await noteForBooks(conn, ctx.shopId, 'companypayment', id, 'voided');
        await noteForBooks(
          conn,
          ctx.shopId,
          'company',
          p.company.id,
          `void:${id}`,
        );
      }),
    );
    await this.audit.logCtx(ctx, {
      action: 'company_payment.taken_back',
      entityType: 'companypayment',
      entityId: id,
      before: { amount: p.amount, currency: p.currency },
      after: { reason: reason.trim() },
    });
    return this.payment(ctx, id);
  }

  // --------------------------------------------------------------- owed

  // Who owes what, by how late it is. One block for each currency, never added together.
  async owed(ctx: TenantContext) {
    const shop = await this.core.assertMoney(ctx);
    const rows = await this.core.pool(
      `SELECT ${INVOICE_COLUMNS}, c.name AS companyName FROM companyinvoice i JOIN company c ON c.id = i.companyId
        WHERE i.shopId = ? AND i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0`,
      [ctx.shopId],
    );
    const ids = [...new Set(rows.map((r) => r.companyId as number))];
    const credit = await this.allCredit(ctx.shopId);
    type OwedRow = { id: number; name: string } & Record<
      AgeGroup | 'all' | 'unused',
      number
    >;
    const by = new Map<
      string,
      {
        currency: string;
        total: Record<AgeGroup | 'all' | 'unused', number>;
        companies: Map<number, OwedRow>;
      }
    >();
    const empty = () =>
      Object.fromEntries(
        [...AGE_GROUPS, 'all', 'unused'].map((k) => [k, 0]),
      ) as Record<AgeGroup | 'all' | 'unused', number>;
    const block = (currency: string) => {
      const known = by.get(currency);
      if (known) return known;
      const fresh = {
        currency,
        total: empty(),
        companies: new Map<number, OwedRow>(),
      };
      by.set(currency, fresh);
      return fresh;
    };
    for (const r of rows) {
      const currency = r.currency as string;
      const b = block(currency);
      const c = b.companies.get(r.companyId as number) ?? {
        id: r.companyId as number,
        name: r.companyName as string,
        ...empty(),
      };
      b.companies.set(c.id, c);
      const open =
        minorOf(r.total as string, currency) -
        minorOf(r.paidAmount as string, currency) -
        minorOf(r.creditedAmount as string, currency);
      const age = ageOf(r.dueOn as string | null, shop.today);
      for (const k of [age, 'all'] as const) {
        c[k] += open;
        b.total[k] += open;
      }
    }
    for (const x of credit) {
      if (x.unused <= 0) continue;
      const b = block(x.currency);
      const c = b.companies.get(x.companyId) ?? {
        id: x.companyId,
        name: x.name,
        ...empty(),
      };
      b.companies.set(c.id, c);
      c.unused += x.unused;
      b.total.unused += x.unused;
    }
    const scale = <T extends Record<string, unknown>>(o: T, f: number): T =>
      Object.fromEntries(
        Object.entries(o).map(([k, v]) => [
          k,
          typeof v === 'number' && k !== 'id' ? v / f : v,
        ]),
      ) as T;
    return {
      today: shop.today,
      companies: ids.length,
      currencies: [...by.values()]
        .sort((a, b) =>
          a.currency === shop.currency
            ? -1
            : b.currency === shop.currency
              ? 1
              : a.currency.localeCompare(b.currency),
        )
        .map((b) => ({
          currency: b.currency,
          total: scale(b.total, minorUnitFactor(b.currency)),
          companies: [...b.companies.values()]
            .sort((x, y) => y.all - x.all)
            .map((c) => scale(c, minorUnitFactor(b.currency))),
        })),
    };
  }

  private async allCredit(shopId: number) {
    const rows = await this.core.pool(
      `SELECT DISTINCT p.companyId, c.name FROM companypayment p JOIN company c ON c.id = p.companyId WHERE p.shopId = ? AND p.voidedAt IS NULL`,
      [shopId],
    );
    const by = await unusedCredit(
      this.core.pool,
      shopId,
      rows.map((r) => r.companyId as number),
    );
    return [...by].map(([key, unused]) => {
      const [id, currency] = key.split(':');
      return {
        companyId: Number(id),
        currency,
        unused,
        name: rows.find((r) => r.companyId === Number(id))?.name as string,
      };
    });
  }

  // The first look: what waits for somebody.
  async overview(ctx: TenantContext) {
    const shop = await this.core.assertOn(ctx.shopId);
    const money = ctx.role === 'admin' || ctx.role === 'manager';
    const outlet = ctx.role === 'branch' ? ctx.outletId : null;
    const mine = outlet ? ' AND d.outletId = ?' : '';
    const own = outlet ? [outlet] : [];
    const [quotes, questions, problems, runs] = await Promise.all([
      this.core.pool(
        `SELECT q.id, q.number, q.title, q.state, DATE_FORMAT(q.validUntil, '%Y-%m-%d') AS validUntil, c.name AS companyName, v.total, v.currency
           FROM quote q JOIN draftorder d ON d.id = q.draftOrderId JOIN company c ON c.id = q.companyId
           LEFT JOIN quoteversion v ON v.quoteId = q.id AND v.version = q.version
          WHERE q.shopId = ? AND q.state IN ('sent', 'seen') AND q.validUntil >= ?${mine} ORDER BY q.validUntil, q.id LIMIT 6`,
        [ctx.shopId, shop.today, ...own],
      ),
      this.core.pool(
        `SELECT q.id, q.number, c.name AS companyName, e.text FROM quote q JOIN draftorder d ON d.id = q.draftOrderId JOIN company c ON c.id = q.companyId
           JOIN quoteevent e ON e.id = (SELECT MAX(x.id) FROM quoteevent x WHERE x.quoteId = q.id AND x.kind IN ('question', 'answer'))
          WHERE q.shopId = ? AND e.kind = 'question' AND q.state <> 'cancelled'${mine} ORDER BY e.id LIMIT 10`,
        [ctx.shopId, ...own],
      ),
      this.core.pool(
        `SELECT q.id, q.number, c.name AS companyName, q.orderProblem FROM quote q JOIN draftorder d ON d.id = q.draftOrderId JOIN company c ON c.id = q.companyId
          WHERE q.shopId = ? AND q.state = 'accepted' AND NOT EXISTS (SELECT 1 FROM companyorder co WHERE co.quoteId = q.id)${mine} ORDER BY q.id LIMIT 10`,
        [ctx.shopId, ...own],
      ),
      this.core.pool(
        `SELECT COUNT(*) AS n FROM standingrun r JOIN standingorder s ON s.id = r.standingOrderId
          WHERE r.shopId = ? AND r.state = 'waiting'${outlet ? ' AND s.outletId = ?' : ''}`,
        [ctx.shopId, ...own],
      ),
    ]);
    const owed = money ? await this.owed(ctx) : null;
    return {
      today: shop.today,
      money: owed && {
        currencies: owed.currencies.map((c) => ({
          currency: c.currency,
          owed: c.total.all,
          late: c.total.d30 + c.total.d60 + c.total.d90 + c.total.older,
          unused: c.total.unused,
        })),
      },
      quotes: quotes.map((q) => ({
        id: q.id as number,
        number: q.number as string,
        title: q.title as string | null,
        state: q.state as string,
        validUntil: q.validUntil as string,
        companyName: q.companyName as string,
        total: Number(q.total),
        currency: q.currency as string,
      })),
      questions: questions.map((q) => ({
        id: q.id as number,
        number: q.number as string,
        companyName: q.companyName as string,
        text: q.text as string,
      })),
      problems: problems.map((q) => ({
        id: q.id as number,
        number: q.number as string,
        companyName: q.companyName as string,
        problem: q.orderProblem as string | null,
      })),
      waitingRuns: Number(runs[0].n),
    };
  }

  // ----------------------------------------------------------- statement

  // Everything that changed what a company owes between two days, with the balance before.
  async statement(shop: ShopFacts, companyId: number, dto: StatementDto) {
    assertDays(dto.from, dto.to);
    if (dto.from > dto.to)
      throw new BadRequestException('The last day is before the first day');
    const company = await this.core.company(shop.id, companyId);
    const currency = dto.currency ?? shop.currency;
    const rows = await this.core.pool(
      `SELECT kind, id, number, DATE_FORMAT(day, '%Y-%m-%d') AS day, DATE_FORMAT(dueOn, '%Y-%m-%d') AS dueOn, amount, extra FROM (
         SELECT kind, id, number, issuedOn AS day, dueOn, IF(kind = 'credit', -total, total) AS amount, poNumber AS extra
           FROM companyinvoice WHERE shopId = ? AND companyId = ? AND currency = ? AND kind <> 'proforma' AND issuedOn <= ?
         UNION ALL
         SELECT IF(direction = 'in', 'payment', 'back'), id, number, paidOn, NULL, IF(direction = 'in', -amount, amount), reference
           FROM companypayment WHERE shopId = ? AND companyId = ? AND currency = ? AND voidedAt IS NULL AND paidOn <= ?
       ) x ORDER BY day, FIELD(kind, 'invoice', 'deposit', 'credit', 'payment', 'back'), id`,
      [
        shop.id,
        companyId,
        currency,
        dto.to,
        shop.id,
        companyId,
        currency,
        dto.to,
      ],
    );
    const f = minorUnitFactor(currency);
    let balance = 0;
    let before = 0;
    const lines: {
      kind: string;
      id: number;
      number: string;
      day: string;
      dueOn: string | null;
      extra: string | null;
      amount: number;
      balance: number;
    }[] = [];
    for (const r of rows) {
      const amount = minorOf(r.amount as string, currency);
      balance += amount;
      if ((r.day as string) < dto.from) {
        before = balance;
        continue;
      }
      lines.push({
        kind: r.kind as string,
        id: r.id as number,
        number: r.number as string,
        day: r.day as string,
        dueOn: r.dueOn as string | null,
        extra: r.extra as string | null,
        amount: amount / f,
        balance: balance / f,
      });
    }
    const open = await this.core.pool(
      `SELECT total - paidAmount - creditedAmount AS open, DATE_FORMAT(dueOn, '%Y-%m-%d') AS dueOn FROM companyinvoice
        WHERE shopId = ? AND companyId = ? AND currency = ? AND kind IN ('invoice', 'deposit') AND total - paidAmount - creditedAmount > 0`,
      [shop.id, companyId, currency],
    );
    const ages = Object.fromEntries(AGE_GROUPS.map((a) => [a, 0])) as Record<
      AgeGroup,
      number
    >;
    for (const o of open)
      ages[ageOf(o.dueOn as string | null, shop.today)] += minorOf(
        o.open as string,
        currency,
      );
    return {
      company: { id: company.id as number, name: company.name as string },
      from: dto.from,
      to: dto.to,
      today: shop.today,
      currency,
      before: before / f,
      lines,
      after: balance / f,
      // How it stands today, whatever period the paper is about.
      ages: Object.fromEntries(
        AGE_GROUPS.map((a) => [a, ages[a] / f]),
      ) as Record<AgeGroup, number>,
    };
  }

  async statementFor(ctx: TenantContext, companyId: number, dto: StatementDto) {
    return this.statement(await this.core.assertMoney(ctx), companyId, dto);
  }

  // The orders of a company, with what is on an invoice.
  async orders(ctx: TenantContext, companyId: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.core.company(ctx.shopId, companyId);
    const outlet = ctx.role === 'branch' ? ctx.outletId : null;
    const rows = await this.core.pool(
      `SELECT o.id, o.shopOrderNumber, o.status, o.paymentStatus, o.total, o.currency, o.createdAt,
              DATE_FORMAT(o.deliveryDate, '%Y-%m-%d') AS deliveryDate, co.poNumber, q.number AS quoteNumber, q.id AS quoteId
         FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0 LEFT JOIN quote q ON q.id = co.quoteId
        WHERE co.shopId = ? AND co.companyId = ?${outlet ? ' AND o.outletId = ?' : ''} ORDER BY o.id DESC LIMIT 100`,
      [ctx.shopId, companyId, ...(outlet ? [outlet] : [])],
    );
    const seesMoney = ctx.role === 'admin' || ctx.role === 'manager';
    const states = seesMoney
      ? await orderStates(
          this.core.pool,
          ctx.shopId,
          companyId,
          rows.map((r) => r.id as number),
        )
      : [];
    return {
      today: shop.today,
      data: rows.map((r) => {
        const s = states.find((x) => x.id === r.id);
        return {
          id: r.id as number,
          number: r.shopOrderNumber as number,
          status: r.status as string,
          paymentStatus: r.paymentStatus as string,
          total: Number(r.total),
          currency: r.currency as string,
          createdAt: r.createdAt as Date,
          deliveryDate: r.deliveryDate as string | null,
          poNumber: r.poNumber as string | null,
          quote: r.quoteId
            ? { id: r.quoteId as number, number: r.quoteNumber as string }
            : null,
          leftToInvoice: s
            ? s.leftToInvoice / minorUnitFactor(s.currency)
            : null,
        };
      }),
    };
  }

  exposure(shopId: number, companyId: number, currency: string) {
    return exposureOf(this.core.pool, shopId, companyId, currency);
  }
}

const paymentOut = (p: RowDataPacket) => ({
  id: p.id as number,
  number: p.number as string,
  direction: p.direction as 'in' | 'out',
  paidOn: p.paidOn as string,
  method: p.method as string,
  reference: p.reference as string | null,
  amount: Number(p.amount),
  currency: p.currency as string,
  note: p.note as string | null,
  voided: p.voidedAt !== null,
  voidReason: p.voidReason as string | null,
});

export { inList };
