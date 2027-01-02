import { noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { roundMoney } from '../common/currency-minor-units';
import { toCsvLine, UTF8_BOM } from '../exports/csv';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BuyingCoreService, execOn, inList } from './buying-core.service';
import { assertDays, safeCell } from './buying-catalogue.service';
import { hashOf, SupplierBillsService } from './supplier-bills.service';
import { addDays, addMoney } from './buying-rules';
import type { ListPaymentsQueryDto, PaymentDto } from './buying.dto';

type Row = RowDataPacket;
const PAGE = 50;

// What was paid to suppliers. A note of a payment made somewhere else: nothing here moves
// money. Bills are locked in the order of their ids, so two people paying at once wait for
// each other, and nothing is paid twice or above its total.
@Injectable()
export class SupplierPaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly bills: SupplierBillsService,
    private readonly audit: AuditLogService,
  ) {}

  private async assertPays(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    if (ctx.role !== 'admin' && ctx.role !== 'manager')
      throw new ForbiddenException(
        'Only an admin or a manager records payments',
      );
  }

  async record(ctx: TenantContext, dto: PaymentDto) {
    await this.assertPays(ctx);
    assertDays(dto.paidOn);
    if (dto.paidOn > addDays(await this.core.today(ctx.shopId), 1))
      throw new BadRequestException('The day of the payment is in the future');
    const ids = dto.parts.map((p) => p.billId);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('A bill appears more than once');

    let made: number[] = [];
    let fresh = true;
    try {
      made = await retryOnLockConflict(() =>
        this.db.transaction((conn) => this.write(conn, ctx, dto)),
      );
    } catch (e) {
      // The same press twice at the same moment: the other one recorded it.
      if (!isDuplicateKeyError(e)) throw e;
    }
    if (!made.length) {
      fresh = false;
      made = (
        await this.db.query<Row[]>(
          `SELECT id FROM supplierpayment WHERE shopId = ? AND batchKey = ? ORDER BY id`,
          [ctx.shopId, dto.clientKey],
        )
      ).map((r) => r.id as number);
    }
    const payments = await this.load(
      ctx.shopId,
      `p.id IN (${inList(made)})`,
      made,
      '',
    );
    if (fresh)
      for (const p of payments)
        await this.audit.logCtx(ctx, {
          action: 'supplier_payment.recorded',
          entityType: 'supplierpayment',
          entityId: p.id,
          after: {
            supplierId: p.supplierId,
            amount: p.amount,
            currency: p.currency,
            method: p.method,
            bills: p.parts.map((x) => x.billNumber),
          },
        });
    return { payments };
  }

  // Empty: this key was used before.
  private async write(
    conn: PoolConnection,
    ctx: TenantContext,
    dto: PaymentDto,
  ) {
    const wanted = dto.parts.map((p) => p.billId);
    if (dto.method === 'credit') wanted.push(dto.creditBillId!);
    const [bills] = await conn.query<Row[]>(
      `SELECT * FROM supplierbill WHERE shopId = ? AND id IN (${inList(wanted)}) ORDER BY id FOR UPDATE`,
      [ctx.shopId, ...wanted],
    );
    // Read after the lock: a second press waited there and now sees what the first one did.
    const [done] = await conn.query<Row[]>(
      `SELECT id FROM supplierpayment WHERE shopId = ? AND batchKey = ? LIMIT 1`,
      [ctx.shopId, dto.clientKey],
    );
    if (done.length) return [];
    const byId = new Map(bills.map((b) => [b.id as number, b]));
    const rows = dto.parts.map((p) => {
      const bill = byId.get(p.billId);
      if (!bill) throw new NotFoundException('Bill not found');
      return { bill, amount: roundMoney(p.amount, bill.currency as string) };
    });
    // Paying bills, or a supplier paying back what a credit note says. Not both at once.
    const kinds = new Set(rows.map((r) => r.bill.kind as string));
    if (kinds.size > 1)
      throw new BadRequestException(
        'Record what you paid and what came back separately',
      );
    const direction = kinds.has('credit') ? 'in' : 'out';

    for (const { bill, amount } of rows) {
      const no = bill.number as string;
      if (bill.status !== 'confirmed')
        throw new ConflictException(`${no} is not a confirmed bill`);
      if (amount <= 0)
        throw new BadRequestException(`${no}: the amount is too small`);
      const left = addMoney(
        [Number(bill.total), -Number(bill.settled)],
        bill.currency as string,
      );
      if (amount > left)
        throw new ConflictException({
          statusCode: 409,
          code: 'more_than_left',
          message: `${no}: only ${left} ${bill.currency as string} is left to pay`,
        });
    }
    if (direction === 'out')
      await this.assertChecked(conn, ctx, rows, dto.anyway);

    let credit: Row | undefined;
    if (dto.method === 'credit') {
      credit = byId.get(dto.creditBillId!);
      if (!credit || credit.kind !== 'credit' || credit.status !== 'confirmed')
        throw new NotFoundException('Credit note not found');
      if (direction === 'in')
        throw new BadRequestException(
          'A credit note pays bills, not credit notes',
        );
      if (
        rows.some(
          (r) =>
            r.bill.supplierId !== credit!.supplierId ||
            r.bill.currency !== credit!.currency,
        )
      )
        throw new BadRequestException(
          'A credit note can only pay bills of the same supplier in the same currency',
        );
      const total = addMoney(
        rows.map((r) => r.amount),
        credit.currency as string,
      );
      const left = addMoney(
        [Number(credit.total), -Number(credit.settled)],
        credit.currency as string,
      );
      if (total > left)
        throw new ConflictException(`Only ${left} is left on this credit note`);
      await this.settle(conn, ctx.shopId, credit.id as number, total);
    }

    // One payment for each supplier and currency. Currencies are never added together.
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = `${r.bill.supplierId as number}|${r.bill.currency as string}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const out: number[] = [];
    for (const group of groups.values()) {
      const { supplierId, currency } = group[0].bill;
      const outlets = new Set(
        group.map((r) => r.bill.outletId as number | null),
      );
      const [r] = await conn.query(
        `INSERT INTO supplierpayment (shopId, supplierId, outletId, number, batchKey, direction, method, creditBillId, paidOn, amount, currency, reference, note, createdByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          supplierId,
          outlets.size === 1 ? [...outlets][0] : null,
          await this.core.nextNumber(conn, ctx.shopId, 'payment'),
          dto.clientKey,
          direction,
          dto.method,
          credit?.id ?? null,
          dto.paidOn,
          addMoney(
            group.map((x) => x.amount),
            currency as string,
          ),
          currency,
          dto.reference?.trim() || null,
          dto.note?.trim() || null,
          ctx.userId,
        ],
      );
      const id = (r as { insertId: number }).insertId;
      for (const x of group) {
        await conn.query(
          `INSERT INTO supplierpaymentpart (shopId, paymentId, billId, amount) VALUES (?, ?, ?, ?)`,
          [ctx.shopId, id, x.bill.id, x.amount],
        );
        await this.settle(conn, ctx.shopId, x.bill.id as number, x.amount);
      }
      await noteForBooks(conn, ctx.shopId, 'supplierpayment', id, 'made');
      out.push(id);
    }
    return out;
  }

  private async settle(
    conn: PoolConnection,
    shopId: number,
    billId: number,
    amount: number,
  ) {
    const [r] = await conn.query(
      `UPDATE supplierbill SET settled = settled + ?, updatedAt = ?
       WHERE id = ? AND shopId = ? AND settled + ? BETWEEN 0 AND total`,
      [amount, new Date(), billId, shopId, amount],
    );
    if (!(r as { affectedRows: number }).affectedRows)
      throw new ConflictException(
        'This bill was paid by somebody else in the meantime',
      );
  }

  // A bill that says Wait or Look is paid only when the person said so, and the difference
  // they saw is remembered with their name.
  private async assertChecked(
    conn: PoolConnection,
    ctx: TenantContext,
    rows: { bill: Row; amount: number }[],
    anyway?: boolean,
  ) {
    const checks = await this.bills.checks(
      ctx.shopId,
      rows.map((r) => r.bill),
      execOn(conn),
    );
    const odd = rows.filter((r) =>
      ['wait', 'look'].includes(checks.get(r.bill.id as number)!.state),
    );
    if (!odd.length) return;
    if (!anyway)
      throw new ConflictException({
        statusCode: 409,
        code: 'needs_a_look',
        message: `${odd.map((o) => o.bill.number as string).join(', ')}: this does not match the order yet. Look at it first, or pay it anyway.`,
        bills: odd.map((o) => ({
          id: o.bill.id as number,
          number: o.bill.number as string,
          ...checks.get(o.bill.id as number)!,
        })),
      });
    for (const o of odd) {
      const c = checks.get(o.bill.id as number)!;
      if (c.needsLook)
        await conn.query(
          `UPDATE supplierbill SET lookedByUserId = ?, lookedAt = ?, lookedNote = 'Paid anyway', lookedAtProblems = ? WHERE id = ? AND shopId = ?`,
          [ctx.userId, new Date(), hashOf(c.problems), o.bill.id, ctx.shopId],
        );
    }
  }

  async void(ctx: TenantContext, id: number, reason: string) {
    await this.assertPays(ctx);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const [parts] = await conn.query<Row[]>(
          `SELECT pp.billId, pp.amount, p.creditBillId, p.amount AS total, p.voidedAt FROM supplierpayment p
           JOIN supplierpaymentpart pp ON pp.paymentId = p.id WHERE p.id = ? AND p.shopId = ?`,
          [id, ctx.shopId],
        );
        if (!parts.length) throw new NotFoundException('Payment not found');
        const billIds = parts.map((p) => p.billId as number);
        if (parts[0].creditBillId)
          billIds.push(parts[0].creditBillId as number);
        await conn.query(
          `SELECT id FROM supplierbill WHERE shopId = ? AND id IN (${inList(billIds)}) ORDER BY id FOR UPDATE`,
          [ctx.shopId, ...billIds],
        );
        const [r] = await conn.query(
          `UPDATE supplierpayment SET voidedAt = ?, voidedByUserId = ?, voidReason = ? WHERE id = ? AND shopId = ? AND voidedAt IS NULL`,
          [new Date(), ctx.userId, reason.trim(), id, ctx.shopId],
        );
        if (!(r as { affectedRows: number }).affectedRows)
          throw new ConflictException('This payment is already void');
        for (const p of parts)
          await this.settle(
            conn,
            ctx.shopId,
            p.billId as number,
            -Number(p.amount),
          );
        if (parts[0].creditBillId)
          await this.settle(
            conn,
            ctx.shopId,
            parts[0].creditBillId as number,
            -Number(parts[0].total),
          );
        await noteForBooks(conn, ctx.shopId, 'supplierpayment', id, 'voided');
      }),
    );
    await this.audit.logCtx(ctx, {
      action: 'supplier_payment.voided',
      entityType: 'supplierpayment',
      entityId: id,
      after: { reason: reason.trim() },
    });
    const [p] = await this.load(ctx.shopId, 'p.id = ?', [id], '');
    return p;
  }

  async list(ctx: TenantContext, q: ListPaymentsQueryDto) {
    await this.assertPays(ctx);
    const page = q.page ?? 1;
    const rows = await this.load(
      ctx.shopId,
      q.supplierId ? 'p.supplierId = ?' : '1 = 1',
      q.supplierId ? [q.supplierId] : [],
      `LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`,
    );
    return { payments: rows.slice(0, PAGE), more: rows.length > PAGE };
  }

  private async load(
    shopId: number,
    where: string,
    params: unknown[],
    limit: string,
  ) {
    const rows = await this.db.query<Row[]>(
      `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS day, s.name AS supplierName, u.name AS byName, c.number AS creditNumber
       FROM supplierpayment p JOIN supplier s ON s.id = p.supplierId
       LEFT JOIN user u ON u.id = p.createdByUserId
       LEFT JOIN supplierbill c ON c.id = p.creditBillId
       WHERE p.shopId = ? AND ${where} ORDER BY p.paidOn DESC, p.id DESC ${limit}`,
      [shopId, ...params] as never[],
    );
    const ids = rows.map((r) => r.id as number);
    const parts = ids.length
      ? await this.db.query<Row[]>(
          `SELECT pp.paymentId, pp.billId, pp.amount, b.number, b.supplierNumber FROM supplierpaymentpart pp JOIN supplierbill b ON b.id = pp.billId
           WHERE pp.shopId = ? AND pp.paymentId IN (${inList(ids)}) ORDER BY pp.id`,
          [shopId, ...ids],
        )
      : [];
    return rows.map((p) => ({
      id: p.id as number,
      number: p.number as string,
      supplierId: p.supplierId as number,
      supplierName: p.supplierName as string,
      direction: p.direction as 'out' | 'in',
      method: p.method as string,
      creditNumber: (p.creditNumber as string | null) ?? null,
      paidOn: p.day as string,
      amount: trimDecimal(p.amount as string),
      currency: p.currency as string,
      reference: (p.reference as string | null) ?? null,
      note: (p.note as string | null) ?? null,
      by: (p.byName as string | null) ?? null,
      voidedAt: (p.voidedAt as Date | null) ?? null,
      voidReason: (p.voidReason as string | null) ?? null,
      parts: parts
        .filter((x) => x.paymentId === p.id)
        .map((x) => ({
          billId: x.billId as number,
          billNumber: x.number as string,
          supplierNumber: (x.supplierNumber as string | null) ?? null,
          amount: trimDecimal(x.amount as string),
        })),
    }));
  }

  // The list to type into the bank, or to upload there: one line for each supplier and
  // currency with what is left on the chosen bills. Recording it is a step of its own.
  async bankList(ctx: TenantContext, billIds: number[]) {
    await this.assertPays(ctx);
    const rows = await this.db.query<Row[]>(
      `SELECT b.number, b.supplierNumber, b.supplierId, b.currency, b.total, b.settled, s.name,
              d.accountName, d.bankName, d.iban, d.swift
       FROM supplierbill b JOIN supplier s ON s.id = b.supplierId
       LEFT JOIN supplierdetail d ON d.supplierId = s.id
       WHERE b.shopId = ? AND b.id IN (${inList(billIds)}) AND b.kind = 'bill' AND b.status = 'confirmed' AND b.settled < b.total
       ORDER BY s.name, b.id`,
      [ctx.shopId, ...billIds],
    );
    if (!rows.length)
      throw new BadRequestException('Nothing is left to pay on these bills');
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const k = `${r.supplierId as number}|${r.currency as string}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    await this.audit.logCtx(ctx, {
      action: 'supplier_payment.bank_list',
      entityType: 'supplierpayment',
      after: { bills: rows.map((r) => r.number as string) },
    });
    return (
      UTF8_BOM +
      toCsvLine([
        'Supplier',
        'Account name',
        'IBAN',
        'SWIFT',
        'Bank',
        'Amount',
        'Currency',
        'Reference',
      ]) +
      [...groups.values()]
        .map((g) =>
          toCsvLine([
            safeCell(g[0].name as string),
            safeCell(g[0].accountName as string | null),
            safeCell(g[0].iban as string | null),
            safeCell(g[0].swift as string | null),
            safeCell(g[0].bankName as string | null),
            addMoney(
              g.flatMap((r) => [Number(r.total), -Number(r.settled)]),
              g[0].currency as string,
            ),
            g[0].currency as string,
            safeCell(
              g
                .map((r) => (r.supplierNumber ?? r.number) as string)
                .join(' ')
                .slice(0, 140),
            ),
          ]),
        )
        .join('')
    );
  }
}
