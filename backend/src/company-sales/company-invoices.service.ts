import { noteForBooks } from '../books/book-note';
import { randomBytes } from 'crypto';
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
import { minorUnitFactor } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { InvoicesService } from '../invoices/invoices.service';
import { CREDIT_NOTE_COUNTER_TYPE } from '../invoices/invoices.constants';
import {
  addDays,
  ageOf,
  depositLines,
  depositOff,
  groupKey,
  minorOf,
  partOf,
  taxGroups,
  type TaxGroup,
} from './company-rules';
import {
  CompanyCoreService,
  execOn,
  inList,
  type Exec,
  type InvoicePolicy,
  type ShopFacts,
} from './company-core.service';
import {
  openDeposits,
  orderStates,
  refreshOrders,
  type OrderState,
} from './company-ledger';
import type {
  CreditDto,
  DepositDto,
  InvoiceDto,
  ListInvoicesDto,
} from './company-sales.dto';

type Row = RowDataPacket;
const PAGE = 30;

// A line before it is written, in the smallest unit of the currency.
export interface NewLine extends TaxGroup {
  kind: 'item' | 'delivery' | 'deposit' | 'deposit_off';
  orderId: number | null;
  orderItemId: number | null;
  outletId: number | null;
  description: string;
  detail: string | null;
  quantity: number | null;
  unitPrice: number | null;
  discount: number;
  taxType: string | null;
  creditOfLineId: number | null;
}

interface Built {
  currency: string;
  taxInclusive: boolean;
  lines: NewLine[];
  net: number;
  tax: number;
  total: number;
  poNumber: string | null;
  personId: number | null;
  quoteId: number | null;
}

const sum = (lines: NewLine[], key: 'net' | 'tax') =>
  lines.reduce((n, l) => n + l[key], 0);

// The papers of company sales: invoices for what was ordered or delivered, deposits that
// are taken off later, credit notes, and pro formas. A paper never changes after it was
// made; a mistake gets a credit note. Every amount comes from what the orders saved.
@Injectable()
export class CompanyInvoicesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly invoices: InvoicesService,
    private readonly audit: AuditLogService,
  ) {}

  // --------------------------------------------------------------- reading

  async list(ctx: TenantContext, query: ListInvoicesDto) {
    const shop = await this.core.assertMoney(ctx);
    const where = ['i.shopId = ?'];
    const params: unknown[] = [ctx.shopId];
    const add = (sql: string, ...values: unknown[]) => {
      where.push(sql);
      params.push(...values);
    };
    if (query.companyId) add('i.companyId = ?', query.companyId);
    if (query.kind) add('i.kind = ?', query.kind);
    if (query.state === 'open' || query.state === 'late')
      add(
        "i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0",
      );
    if (query.state === 'late') add('i.dueOn < ?', shop.today);
    if (query.state === 'paid')
      add(
        "i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount <= 0",
      );
    if (query.search?.trim()) {
      const like = `%${query.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      add(
        '(i.number LIKE ? OR c.name LIKE ? OR i.poNumber LIKE ?)',
        like,
        like,
        like,
      );
    }
    const page = query.page ?? 1;
    const [[n], rows] = await Promise.all([
      this.core.pool(
        `SELECT COUNT(*) AS n FROM companyinvoice i JOIN company c ON c.id = i.companyId WHERE ${where.join(' AND ')}`,
        params,
      ),
      this.core.pool(
        `SELECT ${INVOICE_COLUMNS}, c.name AS companyName FROM companyinvoice i JOIN company c ON c.id = i.companyId
          WHERE ${where.join(' AND ')} ORDER BY i.id DESC LIMIT ? OFFSET ?`,
        [...params, PAGE, (page - 1) * PAGE],
      ),
    ]);
    return {
      page,
      pageSize: PAGE,
      total: Number(n.n),
      data: rows.map((r) => ({
        ...head(r, shop.today),
        company: { id: r.companyId as number, name: r.companyName as string },
      })),
    };
  }

  async row(shopId: number, id: number, exec: Exec = this.core.pool) {
    const [r] = await exec(
      `SELECT ${INVOICE_COLUMNS} FROM companyinvoice i WHERE i.id = ? AND i.shopId = ?`,
      [id, shopId],
    );
    if (!r) throw new NotFoundException('Invoice not found');
    return r;
  }

  async lines(invoiceId: number, exec: Exec = this.core.pool) {
    return exec(
      `SELECT l.*, o.shopOrderNumber,
              (SELECT COALESCE(SUM(c.quantity), 0) FROM companyinvoiceline c WHERE c.creditOfLineId = l.id AND c.kind = l.kind) AS creditedQuantity,
              (SELECT COALESCE(SUM(c.total), 0) FROM companyinvoiceline c WHERE c.creditOfLineId = l.id AND c.kind = l.kind) AS creditedTotal
         FROM companyinvoiceline l LEFT JOIN \`order\` o ON o.id = l.orderId AND o.awaitingPayment = 0
        WHERE l.invoiceId = ? ORDER BY l.position`,
      [invoiceId],
    );
  }

  async get(ctx: TenantContext, id: number) {
    const shop = await this.core.assertMoney(ctx);
    const i = await this.row(ctx.shopId, id);
    const [lines, payments, credits, of, reminders, company] =
      await Promise.all([
        this.lines(id),
        this.core.pool(
          `SELECT p.id, p.number, p.method, p.reference, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS paidOn, x.amount
             FROM companypaymentpart x JOIN companypayment p ON p.id = x.paymentId
            WHERE x.invoiceId = ? AND x.shopId = ? ORDER BY p.paidOn, p.id`,
          [id, ctx.shopId],
        ),
        this.core.pool(
          `SELECT id, number, total, DATE_FORMAT(issuedOn, '%Y-%m-%d') AS issuedOn, note FROM companyinvoice WHERE creditOfId = ? AND shopId = ? ORDER BY id`,
          [id, ctx.shopId],
        ),
        i.creditOfId ? this.row(ctx.shopId, i.creditOfId as number) : null,
        this.core.pool(
          `SELECT days, sentTo, createdAt FROM duereminder WHERE invoiceId = ? AND shopId = ? ORDER BY id`,
          [id, ctx.shopId],
        ),
        this.core.company(ctx.shopId, i.companyId as number),
      ]);
    const people = await this.core.pool(
      `SELECT name, email, getsInvoices FROM companyperson WHERE companyId = ? AND shopId = ? AND email IS NOT NULL ORDER BY getsInvoices DESC, id`,
      [i.companyId, ctx.shopId],
    );
    return {
      ...head(i, shop.today),
      company: {
        id: company.id as number,
        name: company.name as string,
        email: company.email as string | null,
      },
      emails: [
        ...new Set(
          [
            ...people.map((p) => p.email as string),
            company.email as string | null,
          ].filter(Boolean),
        ),
      ] as string[],
      parties: i.partiesJson as object,
      note: i.note as string | null,
      creditOf: of && { id: of.id as number, number: of.number as string },
      lines: lines.map((l) => lineOut(l)),
      payments: payments.map((p) => ({
        id: p.id as number,
        number: p.number as string,
        method: p.method as string,
        reference: p.reference as string | null,
        paidOn: p.paidOn as string,
        amount: Number(p.amount),
      })),
      credits: credits.map((c) => ({
        id: c.id as number,
        number: c.number as string,
        total: Number(c.total),
        issuedOn: c.issuedOn as string,
        note: c.note as string | null,
      })),
      reminders: reminders.map((r) => ({
        days: r.days as number,
        sentTo: r.sentTo as string,
        createdAt: r.createdAt as Date,
      })),
      // What may still be given back.
      canCredit:
        (i.kind === 'invoice' || i.kind === 'deposit') &&
        lines.some(
          (l) => Math.abs(Number(l.total)) > Math.abs(Number(l.creditedTotal)),
        ),
    };
  }

  // What waits for an invoice, by company. A company that wants one invoice a month shows
  // up when the month of the order is over.
  async waiting(ctx: TenantContext, companyId?: number) {
    const shop = await this.core.assertMoney(ctx);
    const settings = await this.core.settings(ctx.shopId);
    const companies = await this.core.pool(
      `SELECT DISTINCT c.id, c.name, c.invoicePolicy, c.monthlyInvoice FROM companyorder co JOIN company c ON c.id = co.companyId
        WHERE co.shopId = ? ${companyId ? 'AND c.id = ?' : ''} ORDER BY c.name LIMIT 200`,
      [ctx.shopId, ...(companyId ? [companyId] : [])],
    );
    const out: unknown[] = [];
    for (const c of companies) {
      const policy =
        (c.invoicePolicy as InvoicePolicy | null) ?? settings.invoicePolicy;
      const orders = await orderStates(
        this.core.pool,
        ctx.shopId,
        c.id as number,
      );
      if (!orders.length) continue;
      const month = shop.today.slice(0, 7);
      const deposits = await openDeposits(this.core.pool, ctx.shopId, {
        orderIds: orders.map((o) => o.id),
      });
      out.push({
        company: { id: c.id as number, name: c.name as string },
        policy,
        monthly: Boolean(c.monthlyInvoice),
        orders: orders.map((o) => {
          const f = minorUnitFactor(o.currency);
          return {
            id: o.id,
            number: o.number,
            status: o.status,
            day: o.day,
            outletName: o.outletName,
            quoteNumber: o.quoteNumber,
            poNumber: o.poNumber,
            currency: o.currency,
            total: o.total / f,
            left: o.leftToInvoice / f,
            deposit:
              deposits
                .filter((d) => d.orderId === o.id)
                .reduce((n, d) => n + d.net + d.tax, 0) / f,
            // Why it is not suggested yet.
            waitsFor: mayInvoice(o, policy)
              ? c.monthlyInvoice && o.day.slice(0, 7) >= month
                ? 'month'
                : null
              : 'delivery',
            lines: o.lines
              .filter((l) => l.left > 0)
              .map((l) => ({
                itemId: l.part.itemId,
                name: l.name,
                detail: l.detail,
                quantity: l.part.quantity,
                left: l.left,
                amount:
                  (l.part.net + l.part.tax - l.soFar.net - l.soFar.tax) / f,
              })),
          };
        }),
      });
    }
    return out;
  }

  // --------------------------------------------------------------- invoices

  async build(
    exec: Exec,
    shop: ShopFacts,
    company: Row,
    dto: InvoiceDto,
  ): Promise<Built> {
    const ids = dto.orders.map((o) => o.orderId);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('An order appears more than once');
    const orders = await orderStates(exec, shop.id, company.id as number, ids);
    if (orders.length !== ids.length)
      throw new NotFoundException('Order not found');
    const currency = orders[0].currency;
    if (orders.some((o) => o.currency !== currency))
      throw new BadRequestException(
        'These orders are in different currencies. Make an invoice for each.',
      );
    const settings = await this.core.settings(shop.id, exec);
    const policy =
      (company.invoicePolicy as InvoicePolicy | null) ?? settings.invoicePolicy;
    const lines: NewLine[] = [];
    for (const o of orders) {
      if (dto.kind === 'invoice' && !mayInvoice(o, policy))
        throw new ConflictException(
          `Order #${o.number} is not delivered yet. This company is invoiced for what was delivered.`,
        );
      const asked = dto.orders.find((x) => x.orderId === o.id)!.lines;
      if (asked) {
        for (const a of asked)
          if (!o.lines.some((l) => l.part.itemId === (a.itemId ?? null)))
            throw new NotFoundException('That line is not on the order');
      }
      let any = false;
      for (const l of o.lines) {
        const quantity = asked
          ? asked
              .filter((a) => (a.itemId ?? null) === l.part.itemId)
              .reduce((n, a) => n + a.quantity, 0)
          : l.left;
        if (quantity > l.left)
          throw new ConflictException(
            `Order #${o.number}, ${l.name}: ${l.left} left to invoice`,
          );
        if (!quantity) continue;
        any = true;
        const amounts = partOf(l.part, quantity, l.done, l.soFar);
        lines.push({
          kind: l.part.itemId === null ? 'delivery' : 'item',
          orderId: o.id,
          orderItemId: l.part.itemId,
          outletId: o.outletId,
          description: l.name,
          detail: l.detail,
          quantity,
          unitPrice: l.unitPrice,
          ...amounts,
          taxClassId: l.part.taxClassId,
          taxType: l.taxType,
          taxRate: l.part.taxRate,
          creditOfLineId: null,
        });
      }
      if (!any)
        throw new ConflictException(
          `Nothing is left to invoice on order #${o.number}`,
        );
    }
    // Deposits come off until nothing of their rate is left on this invoice.
    const open = await openDeposits(exec, shop.id, { orderIds: ids });
    for (const d of open) {
      const groups = taxGroups(lines.filter((l) => l.orderId === d.orderId));
      const [off] = depositOff(groups, [d]);
      if (!off) continue;
      const order = orders.find((o) => o.id === d.orderId)!;
      lines.push({
        kind: 'deposit_off',
        orderId: d.orderId,
        orderItemId: null,
        outletId: order.outletId,
        description: `Deposit ${d.invoiceNumber}`,
        detail: null,
        quantity: null,
        unitPrice: null,
        discount: 0,
        net: -off.net,
        tax: -off.tax,
        taxClassId: d.taxClassId,
        taxType: d.taxType,
        taxRate: d.taxRate,
        creditOfLineId: d.lineId,
      });
    }
    const one = <T>(values: (T | null)[]) =>
      new Set(values).size === 1 ? values[0] : null;
    const net = sum(lines, 'net');
    const tax = sum(lines, 'tax');
    return {
      currency,
      taxInclusive: orders[0].taxInclusive,
      lines,
      net,
      tax,
      total: net + tax,
      poNumber: dto.poNumber?.trim() || one(orders.map((o) => o.poNumber)),
      personId: dto.personId ?? one(orders.map((o) => o.personId)),
      quoteId: one(orders.map((o) => o.quoteId)),
    };
  }

  async preview(ctx: TenantContext, dto: InvoiceDto) {
    const shop = await this.core.assertMoney(ctx);
    const company = await this.core.company(ctx.shopId, dto.companyId);
    const built = await this.build(this.core.pool, shop, company, dto);
    const f = minorUnitFactor(built.currency);
    return {
      currency: built.currency,
      issuedOn: shop.today,
      dueOn: await this.dueOn(shop, company),
      net: built.net / f,
      tax: built.tax / f,
      total: built.total / f,
      lines: built.lines.map((l) => ({
        kind: l.kind,
        description: l.description,
        detail: l.detail,
        quantity: l.quantity,
        net: l.net / f,
        tax: l.tax / f,
        taxRate: l.taxRate,
        total: (l.net + l.tax) / f,
      })),
    };
  }

  private async dueOn(shop: ShopFacts, company: Row) {
    const settings = await this.core.settings(shop.id);
    return addDays(
      shop.today,
      (company.paymentDays as number | null) ?? settings.paymentDays,
    );
  }

  async issue(ctx: TenantContext, dto: InvoiceDto) {
    const shop = await this.core.assertMoney(ctx);
    await this.core.person(ctx.shopId, dto.companyId, dto.personId);
    const id = await this.once(ctx.shopId, dto.clientKey, async (conn) => {
      const company = await this.core.lockCompany(
        conn,
        ctx.shopId,
        dto.companyId,
      );
      await this.lockOrders(
        conn,
        ctx.shopId,
        dto.orders.map((o) => o.orderId),
      );
      const built = await this.build(execOn(conn), shop, company, dto);
      return this.write(conn, shop, company, {
        ...built,
        kind: dto.kind,
        note: dto.note?.trim() || null,
        clientKey: dto.clientKey,
        userId: ctx.userId,
      });
    });
    await this.log(ctx, id, dto.kind === 'proforma' ? 'proforma' : 'issued');
    return this.get(ctx, id);
  }

  // An edit or a cancel of an order locks the same row, so it is either seen here or it
  // sees the invoice.
  async lockOrders(conn: PoolConnection, shopId: number, ids: number[]) {
    if (!ids.length) return;
    await conn.query(
      `SELECT id FROM \`order\` WHERE awaitingPayment = 0 AND shopId = ? AND id IN (${inList(ids)}) ORDER BY id FOR UPDATE`,
      [shopId, ...ids],
    );
  }

  // The same press twice gives the same paper.
  async once(
    shopId: number,
    clientKey: string | null,
    work: (conn: PoolConnection) => Promise<number>,
  ): Promise<number> {
    const find = async () => {
      if (!clientKey) return null;
      const [r] = await this.core.pool(
        `SELECT id FROM companyinvoice WHERE shopId = ? AND clientKey = ?`,
        [shopId, clientKey],
      );
      return (r?.id as number | undefined) ?? null;
    };
    const before = await find();
    if (before) return before;
    try {
      return await retryOnLockConflict(() => this.db.transaction(work));
    } catch (err) {
      // The other press may have won in the meantime: then this one found nothing left.
      const other =
        isDuplicateKeyError(err) || err instanceof ConflictException
          ? await find()
          : null;
      if (other) return other;
      throw err;
    }
  }

  async write(
    conn: PoolConnection,
    shop: ShopFacts,
    company: Row,
    p: Built & {
      kind: 'invoice' | 'deposit' | 'credit' | 'proforma';
      note: string | null;
      clientKey: string | null;
      userId: number | null;
      creditOfId?: number;
      billAgain?: boolean;
    },
  ): Promise<number> {
    const exec = execOn(conn);
    const settings = await this.core.settings(shop.id, exec);
    const person = await this.core.person(
      shop.id,
      company.id as number,
      p.personId,
      exec,
    );
    const number =
      p.kind === 'proforma'
        ? await this.core.nextNumber(conn, shop.id, 'proforma')
        : await this.invoices.nextInvoiceNumber(
            conn,
            shop.id,
            p.kind === 'credit' ? CREDIT_NOTE_COUNTER_TYPE : 'INVOICE',
          );
    const days = (company.paymentDays as number | null) ?? settings.paymentDays;
    const owed = p.kind === 'invoice' || p.kind === 'deposit';
    const f = minorUnitFactor(p.currency);
    const parties = {
      shop: {
        name: shop.name,
        legalName: shop.legalName,
        trn: shop.trn,
        address: shop.address,
        email: shop.email,
        phone: shop.phone,
      },
      company: {
        name: company.name as string,
        legalName: company.legalName as string | null,
        trn: company.trn as string | null,
        address: company.address as string | null,
        countryCode: company.countryCode as string | null,
      },
      person: person && { name: person.name as string },
      bankDetails: settings.bankDetails,
      language: company.language as string | null,
    };
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO companyinvoice (shopId, companyId, personId, kind, number, issuedOn, dueOn, currency, taxInclusive,
                                   netAmount, taxAmount, total, partiesJson, poNumber, note, token, creditOfId, billAgain,
                                   quoteId, clientKey, createdByUserId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        shop.id,
        company.id,
        p.personId,
        p.kind,
        number,
        shop.today,
        // A deposit is asked for now, whatever the terms are.
        owed ? addDays(shop.today, p.kind === 'deposit' ? 0 : days) : null,
        p.currency,
        p.taxInclusive ? 1 : 0,
        p.net / f,
        p.tax / f,
        p.total / f,
        JSON.stringify(parties),
        p.poNumber,
        p.note,
        randomBytes(16).toString('hex'),
        p.creditOfId ?? null,
        p.billAgain ? 1 : 0,
        p.quoteId,
        p.clientKey,
        p.userId || null,
      ],
    );
    await conn.query(
      `INSERT INTO companyinvoiceline (shopId, invoiceId, position, kind, orderId, orderItemId, outletId, description, detail,
                                       quantity, unitPrice, discountAmount, netAmount, taxClassId, taxType, taxRate, taxAmount, total, creditOfLineId)
       VALUES ?`,
      [
        p.lines.map((l, i) => [
          shop.id,
          res.insertId,
          i + 1,
          l.kind,
          l.orderId,
          l.orderItemId,
          l.outletId,
          l.description.slice(0, 255),
          l.detail?.slice(0, 255) ?? null,
          l.quantity,
          l.unitPrice,
          l.discount / f,
          l.net / f,
          l.taxClassId,
          l.taxType,
          l.taxRate,
          l.tax / f,
          (l.net + l.tax) / f,
          l.creditOfLineId,
        ]),
      ],
    );
    // An invoice of nothing (all paid by deposits) settles its orders at once.
    if (p.kind !== 'proforma')
      await refreshOrders(conn, shop.id, [res.insertId]);
    if (p.kind === 'credit')
      await noteForBooks(
        conn,
        shop.id,
        'company',
        company.id as number,
        `credit:${res.insertId}`,
      );
    return res.insertId;
  }

  // --------------------------------------------------------------- deposits

  // Part of an order before the work starts, with the same mix of tax as what is left of it.
  async buildDeposit(
    exec: Exec,
    shop: ShopFacts,
    company: Row,
    orderId: number,
    amountMinor: number | { percent: number },
  ): Promise<Built> {
    const [o] = await orderStates(exec, shop.id, company.id as number, [
      orderId,
    ]);
    if (!o) throw new NotFoundException('Order not found');
    const open = await openDeposits(exec, shop.id, { orderIds: [orderId] });
    const asked = open.reduce((n, d) => n + d.net + d.tax, 0);
    const wanted =
      typeof amountMinor === 'number'
        ? amountMinor
        : Math.round((o.total * amountMinor.percent) / 100);
    if (wanted <= 0) throw new BadRequestException('Enter an amount');
    if (wanted > o.leftToInvoice - asked)
      throw new ConflictException(
        `Only ${((o.leftToInvoice - asked) / minorUnitFactor(o.currency)).toFixed(2)} of order #${o.number} is still open`,
      );
    // What earlier deposits took of each rate is not there for this one.
    const groups = taxGroups(
      o.lines.map((l) => ({
        taxClassId: l.part.taxClassId,
        taxRate: l.part.taxRate,
        net: l.part.net - l.soFar.net,
        tax: l.part.tax - l.soFar.tax,
      })),
    )
      .map((g) => {
        const taken = open.filter((d) => groupKey(d) === groupKey(g));
        return {
          ...g,
          net: g.net - taken.reduce((n, d) => n + d.net, 0),
          tax: g.tax - taken.reduce((n, d) => n + d.tax, 0),
        };
      })
      .filter((g) => g.net + g.tax > 0);
    const types = new Map(
      o.lines.map((l) => [
        groupKey({ taxClassId: l.part.taxClassId, taxRate: l.part.taxRate }),
        l.taxType,
      ]),
    );
    const lines = depositLines(wanted, groups).map((g): NewLine => ({
      ...g,
      kind: 'deposit',
      orderId: o.id,
      orderItemId: null,
      outletId: o.outletId,
      description: `Deposit for order #${o.number}`,
      detail: o.quoteNumber ? `Quote ${o.quoteNumber}` : null,
      quantity: 1,
      unitPrice: null,
      discount: 0,
      taxType: types.get(groupKey(g)) ?? null,
      creditOfLineId: null,
    }));
    return {
      currency: o.currency,
      taxInclusive: o.taxInclusive,
      lines,
      net: sum(lines, 'net'),
      tax: sum(lines, 'tax'),
      total: sum(lines, 'net') + sum(lines, 'tax'),
      poNumber: o.poNumber,
      personId: o.personId,
      quoteId: o.quoteId,
    };
  }

  async deposit(ctx: TenantContext, dto: DepositDto) {
    const shop = await this.core.assertMoney(ctx);
    const [co] = await this.core.pool(
      `SELECT co.companyId, o.currency FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
        WHERE co.orderId = ? AND co.shopId = ?`,
      [dto.orderId, ctx.shopId],
    );
    if (!co) throw new NotFoundException('Order not found');
    const id = await this.once(ctx.shopId, dto.clientKey, async (conn) => {
      const company = await this.core.lockCompany(
        conn,
        ctx.shopId,
        co.companyId as number,
      );
      await this.lockOrders(conn, ctx.shopId, [dto.orderId]);
      const built = await this.buildDeposit(
        execOn(conn),
        shop,
        company,
        dto.orderId,
        dto.type === 'percent'
          ? { percent: dto.value }
          : minorOf(dto.value, co.currency as string),
      );
      return this.write(conn, shop, company, {
        ...built,
        kind: 'deposit',
        note: dto.note?.trim() || null,
        clientKey: dto.clientKey,
        userId: ctx.userId,
      });
    });
    await this.log(ctx, id, 'deposit');
    return this.get(ctx, id);
  }

  // ------------------------------------------------------------ credit notes

  async credit(ctx: TenantContext, invoiceId: number, dto: CreditDto) {
    const shop = await this.core.assertMoney(ctx);
    const paper = await this.row(ctx.shopId, invoiceId);
    if (paper.kind !== 'invoice' && paper.kind !== 'deposit')
      throw new ConflictException('Only an invoice can be credited');
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Say why');
    const id = await this.once(ctx.shopId, dto.clientKey, async (conn) => {
      const company = await this.core.lockCompany(
        conn,
        ctx.shopId,
        paper.companyId as number,
      );
      const exec = execOn(conn);
      const lines = await this.lines(invoiceId, exec);
      await this.lockOrders(conn, ctx.shopId, [
        ...new Set(
          lines
            .map((l) => l.orderId as number | null)
            .filter((x) => x !== null),
        ),
      ]);
      const built = await this.buildCredit(exec, shop, paper, lines, dto);
      const creditId = await this.write(conn, shop, company, {
        ...built,
        kind: 'credit',
        note: reason,
        clientKey: dto.clientKey,
        userId: ctx.userId,
        creditOfId: invoiceId,
        billAgain: dto.billAgain,
      });
      const f = minorUnitFactor(built.currency);
      await conn.query(
        `UPDATE companyinvoice SET creditedAmount = creditedAmount + ? WHERE id = ? AND shopId = ?`,
        [built.total / f, invoiceId, ctx.shopId],
      );
      await this.release(conn, ctx.shopId, invoiceId);
      await refreshOrders(conn, ctx.shopId, [invoiceId]);
      return creditId;
    });
    await this.log(ctx, id, 'credited');
    return this.get(ctx, id);
  }

  private async buildCredit(
    exec: Exec,
    shop: ShopFacts,
    paper: Row,
    lines: Row[],
    dto: CreditDto,
  ): Promise<Built> {
    const currency = paper.currency as string;
    const m = (v: unknown) => minorOf(v as string, currency);
    const before = await exec(
      `SELECT creditOfLineId, SUM(netAmount) AS net, SUM(taxAmount) AS tax, SUM(discountAmount) AS discount, SUM(quantity) AS quantity
         FROM companyinvoiceline WHERE shopId = ? AND creditOfLineId IN (${inList(lines)}) AND invoiceId IN (SELECT id FROM companyinvoice WHERE creditOfId = ?)
        GROUP BY creditOfLineId`,
      [shop.id, ...lines.map((l) => l.id as number), paper.id],
    );
    const all = !dto.lines;
    const out: NewLine[] = [];
    for (const l of lines) {
      const b = before.find((x) => x.creditOfLineId === l.id);
      const left = {
        net: m(l.netAmount) - m(b?.net),
        tax: m(l.taxAmount) - m(b?.tax),
        discount: m(l.discountAmount) - m(b?.discount),
        quantity: Number(l.quantity ?? 0) - Number(b?.quantity ?? 0),
      };
      const ask = dto.lines?.find((x) => x.lineId === l.id);
      if (!all && !ask) continue;
      if (left.net + left.tax === 0) {
        if (all) continue;
        throw new ConflictException('That line was credited already');
      }
      let take = left;
      if (ask?.amount !== undefined) {
        // A lower price for the same pieces: the pieces stay invoiced.
        const gross = m(ask.amount);
        const has = left.net + left.tax;
        if (gross <= 0 || gross > has)
          throw new BadRequestException(
            `${l.description as string}: at most ${(has / minorUnitFactor(currency)).toFixed(2)} can be credited`,
          );
        const tax =
          gross === has ? left.tax : Math.round((left.tax * gross) / has);
        take = { net: gross - tax, tax, discount: 0, quantity: 0 };
      } else if (ask?.quantity !== undefined) {
        if (ask.quantity > left.quantity || ask.quantity <= 0)
          throw new BadRequestException(
            `${l.description as string}: at most ${left.quantity} can be credited`,
          );
        const share = (v: number) =>
          ask.quantity === left.quantity
            ? v
            : Math.round((v * ask.quantity!) / left.quantity);
        take = {
          net: share(left.net),
          tax: share(left.tax),
          discount: share(left.discount),
          quantity: ask.quantity,
        };
      }
      out.push({
        kind: l.kind as NewLine['kind'],
        orderId: l.orderId as number | null,
        orderItemId: l.orderItemId as number | null,
        outletId: l.outletId as number | null,
        description: l.description as string,
        detail: l.detail as string | null,
        quantity: l.quantity === null ? null : take.quantity || null,
        unitPrice: l.unitPrice === null ? null : Number(l.unitPrice),
        discount: take.discount,
        net: take.net,
        tax: take.tax,
        taxClassId: l.taxClassId as number | null,
        taxType: l.taxType as string | null,
        taxRate: l.taxRate === null ? null : Number(l.taxRate),
        creditOfLineId: l.id as number,
      });
    }
    if (dto.lines && out.length !== dto.lines.length)
      throw new NotFoundException('That line is not on the invoice');
    if (dto.billAgain && dto.lines?.some((x) => x.amount !== undefined))
      throw new BadRequestException(
        'A lower price cannot be invoiced again. Credit the pieces instead.',
      );
    const net = sum(out, 'net');
    const tax = sum(out, 'tax');
    const open = m(paper.total) - m(paper.creditedAmount);
    if (!out.length) throw new ConflictException('Nothing is left to credit');
    if (net + tax > open)
      throw new ConflictException(
        `At most ${(open / minorUnitFactor(currency)).toFixed(2)} can be credited. Credit the whole invoice to give the deposit back as well.`,
      );
    // Part of a deposit that was taken off an invoice is not here any more.
    if (paper.kind === 'deposit') {
      const deposits = await openDeposits(exec, shop.id, {
        invoiceId: paper.id as number,
      });
      for (const l of out) {
        const d = deposits.find((x) => x.lineId === l.creditOfLineId);
        if (!d || l.net + l.tax > d.net + d.tax)
          throw new ConflictException(
            'This deposit was taken off an invoice. Credit that invoice first.',
          );
      }
    }
    return {
      currency,
      taxInclusive: Boolean(paper.taxInclusive),
      lines: out,
      net,
      tax,
      total: net + tax,
      poNumber: paper.poNumber as string | null,
      personId: paper.personId as number | null,
      quoteId: paper.quoteId as number | null,
    };
  }

  // What was paid above the new amount is the company's again, for the next invoice.
  private async release(
    conn: PoolConnection,
    shopId: number,
    invoiceId: number,
  ) {
    const i = await this.row(shopId, invoiceId, execOn(conn));
    const currency = i.currency as string;
    const f = minorUnitFactor(currency);
    let over =
      minorOf(i.paidAmount as string, currency) +
      minorOf(i.creditedAmount as string, currency) -
      minorOf(i.total as string, currency);
    if (over <= 0) return;
    await conn.query(
      `UPDATE companyinvoice SET paidAmount = paidAmount - ? WHERE id = ? AND shopId = ?`,
      [over / f, invoiceId, shopId],
    );
    const [parts] = await conn.query<Row[]>(
      `SELECT id, amount FROM companypaymentpart WHERE invoiceId = ? AND shopId = ? ORDER BY id DESC FOR UPDATE`,
      [invoiceId, shopId],
    );
    for (const p of parts) {
      if (over <= 0) break;
      const has = minorOf(p.amount as string, currency);
      const take = Math.min(has, over);
      over -= take;
      await conn.query(
        take === has
          ? `DELETE FROM companypaymentpart WHERE id = ? AND shopId = ?`
          : `UPDATE companypaymentpart SET amount = amount - ${take / f} WHERE id = ? AND shopId = ?`,
        [p.id, shopId],
      );
    }
  }

  private async log(ctx: TenantContext, id: number, what: string) {
    const i = await this.row(ctx.shopId, id);
    await this.audit.logCtx(ctx, {
      action: `company_invoice.${what}`,
      entityType: 'companyinvoice',
      entityId: id,
      after: {
        number: i.number as string,
        companyId: i.companyId as number,
        total: Number(i.total),
        currency: i.currency as string,
      },
    });
  }
}

export const mayInvoice = (
  o: Pick<OrderState, 'status'>,
  policy: InvoicePolicy,
) => policy === 'ordered' || o.status === 'delivered';

export const INVOICE_COLUMNS = `i.*, DATE_FORMAT(i.issuedOn, '%Y-%m-%d') AS issuedOn, DATE_FORMAT(i.dueOn, '%Y-%m-%d') AS dueOn`;

export function openOf(r: Row): number {
  if (r.kind !== 'invoice' && r.kind !== 'deposit') return 0;
  const m = (v: unknown) => minorOf(v as string, r.currency as string);
  return (
    (m(r.total) - m(r.paidAmount) - m(r.creditedAmount)) /
    minorUnitFactor(r.currency as string)
  );
}

export function head(r: Row, today: string) {
  const open = openOf(r);
  const due = r.dueOn as string | null;
  return {
    id: r.id as number,
    kind: r.kind as 'invoice' | 'deposit' | 'credit' | 'proforma',
    number: r.number as string,
    issuedOn: r.issuedOn as string,
    dueOn: due,
    currency: r.currency as string,
    net: Number(r.netAmount),
    tax: Number(r.taxAmount),
    total: Number(r.total),
    paid: Number(r.paidAmount),
    credited: Number(r.creditedAmount),
    open,
    age: open > 0 ? ageOf(due, today) : null,
    poNumber: r.poNumber as string | null,
    sentAt: r.sentAt as Date | null,
    sentTo: r.sentTo as string | null,
  };
}

export const lineOut = (l: Row) => ({
  id: l.id as number,
  kind: l.kind as NewLine['kind'],
  orderId: l.orderId as number | null,
  orderNumber: l.shopOrderNumber as number | null,
  description: l.description as string,
  detail: l.detail as string | null,
  quantity: l.quantity as number | null,
  unitPrice: l.unitPrice === null ? null : Number(l.unitPrice),
  discount: Number(l.discountAmount),
  net: Number(l.netAmount),
  taxRate: l.taxRate === null ? null : Number(l.taxRate),
  tax: Number(l.taxAmount),
  total: Number(l.total),
  creditedQuantity: Number(l.creditedQuantity ?? 0),
  creditedTotal: Number(l.creditedTotal ?? 0),
});
