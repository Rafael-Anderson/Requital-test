import { noteGoods, noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  ConflictException,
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
import { isOutletPinned } from '../common/outlet-scope';
import type { Permission } from '../common/permissions';
import { roundMoney } from '../common/currency-minor-units';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { statusAfterReceipt } from '../purchase-orders/purchase-order-rules';
import { BuyingCoreService } from './buying-core.service';
import { BuyingPapersService } from './buying-papers.service';
import { SupplierBillsService } from './supplier-bills.service';
import { addMoney, partOfLine, split } from './buying-rules';
import type { CostDto, ReverseReceiptDto, SendPaperDto } from './buying.dto';

export type StepState = 'done' | 'now' | 'later' | 'skipped' | 'problem';
export interface Step {
  key: 'ask' | 'order' | 'receive' | 'bill' | 'pay';
  state: StepState;
  text: string;
}

type Row = RowDataPacket;

// One purchase from question to payment. The order itself, its lines and its receiving
// stay with PurchaseOrdersService; this adds what a shop with the fuller buying does with
// it. Rows are locked in this order: purchase order, its lines, stock by ingredient.
@Injectable()
export class PurchasesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly orders: PurchaseOrdersService,
    private readonly papers: BuyingPapersService,
    private readonly bills: SupplierBillsService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
  ) {}

  // The order if this person may see it. Another branch's and another shop's answer the
  // same 404.
  private async own(ctx: TenantContext, id: number, permission: Permission) {
    await this.core.assertOn(ctx.shopId);
    const [po] = await this.db.query<Row[]>(
      `SELECT * FROM purchaseorder WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!po || (isOutletPinned(ctx) && po.outletId !== ctx.outletId))
      throw new NotFoundException(`Purchase order ${id} not found`);
    await this.branchRoles.assertPermission(
      ctx,
      po.outletId as number,
      permission,
    );
    return po;
  }

  async detail(ctx: TenantContext, id: number) {
    const po = await this.own(ctx, id, 'purchase_orders.view');
    const [order, costs, bills, people, request, settings, complaints] =
      await Promise.all([
        this.orders.findOne(ctx, id),
        this.costs(ctx.shopId, id),
        this.bills.forOrder(ctx, id),
        this.db.query<Row[]>(
          `SELECT id, name FROM user WHERE id IN (?, ?, ?) AND shopId = ?`,
          [
            po.createdByUserId as number | null,
            po.approvalAskedByUserId as number | null,
            po.approvalByUserId as number | null,
            ctx.shopId,
          ],
        ),
        this.db.query<Row[]>(
          `SELECT id, number FROM pricerequest WHERE id = ? AND shopId = ?`,
          [po.requestId as number | null, ctx.shopId],
        ),
        this.core.settings(ctx.shopId),
        this.db.query<Row[]>(
          `SELECT id, text, status, createdAt, photoKey IS NOT NULL AS hasPhoto FROM suppliercomplaint WHERE poId = ? AND shopId = ? ORDER BY id DESC`,
          [id, ctx.shopId],
        ),
      ]);
    const name = (userId: unknown) =>
      (people.find((p) => p.id === userId)?.name as string | undefined) ?? null;
    const overLimit =
      settings.approvalLimit !== null &&
      (po.currency !== settings.approvalCurrency ||
        Number(po.total) > settings.approvalLimit);
    const billed = bills.lines;
    const lines = order.lines.map((l) => {
      const b = billed.get(l.id);
      const shared = addMoney(
        costs
          .filter((c) => !c.voidedAt)
          .flatMap((c) =>
            c.shares
              .filter((s) => s.poLineId === l.id)
              .map((s) => Number(s.amount)),
          ),
        po.currency as string,
      );
      return {
        ...l,
        quantityBilled: b?.quantity ?? 0,
        // What this line really costs with its share of freight and customs, for one stock
        // unit. Left out while nothing is shared.
        sharedCost: shared ? String(shared) : null,
        fullUnitCost: shared
          ? String(
              Math.round(
                ((Number(l.lineTotal) + shared) / l.quantityOrdered) * 10_000,
              ) / 10_000,
            )
          : null,
      };
    });
    const steps = this.steps(
      order,
      lines,
      bills.bills,
      overLimit,
      request.length > 0,
    );
    return {
      ...order,
      lines,
      costs,
      bills: bills.bills,
      complaints: complaints.map((c) => ({
        ...c,
        hasPhoto: Boolean(c.hasPhoto),
      })),
      request: request[0] ?? null,
      approvalState: {
        needed: overLimit && ['draft'].includes(order.status),
        state: order.approval,
        askedBy: name(order.approvalAskedByUserId),
        by: name(order.approvalByUserId),
        at: order.approvalAt,
        note: order.approvalNote,
        // Not the person who made it or asked for it.
        mayDecide:
          order.approval === 'needed' &&
          (ctx.role === 'admin' || ctx.role === 'manager') &&
          order.approvalAskedByUserId !== ctx.userId &&
          order.createdByUserId !== ctx.userId,
      },
      overReceivePercent: settings.overReceivePercent,
      // Apart from the order's own note.
      warnings: await this.core.notes(
        ctx.shopId,
        order.supplierId,
        order.lines.flatMap((l) => (l.ingredientId ? [l.ingredientId] : [])),
      ),
      steps,
    };
  }

  private steps(
    order: Awaited<ReturnType<PurchaseOrdersService['findOne']>>,
    lines: {
      quantityOrdered: number;
      quantityReceived: number;
      quantityBilled: number;
    }[],
    bills: { status: string; state: string }[],
    overLimit: boolean,
    asked: boolean,
  ): Step[] {
    const cancelled = order.status === 'cancelled';
    const closed = order.status === 'received';
    const some = lines.some((l) => l.quantityReceived > 0);
    const open = lines.reduce(
      (s, l) => s + Math.max(0, l.quantityOrdered - l.quantityReceived),
      0,
    );
    const live = bills.filter((b) => b.status !== 'void');
    const confirmed = live.filter((b) => b.status === 'confirmed');
    const toBill = lines.reduce(
      (s, l) =>
        s +
        Math.max(
          0,
          (closed ? l.quantityReceived : l.quantityOrdered) - l.quantityBilled,
        ),
      0,
    );
    const look = confirmed.some((b) => b.state === 'look');
    const paid =
      confirmed.length > 0 && confirmed.every((b) => b.state === 'paid');
    const step = (key: Step['key'], state: StepState, text: string): Step => ({
      key,
      state:
        cancelled && state !== 'done' && state !== 'skipped' ? 'later' : state,
      text:
        cancelled && state !== 'done' && state !== 'skipped'
          ? 'Cancelled'
          : text,
    });
    return [
      step(
        'ask',
        asked ? 'done' : 'skipped',
        asked ? 'Prices asked' : 'Not needed',
      ),
      order.status === 'draft'
        ? step(
            'order',
            order.approval === 'refused' ? 'problem' : 'now',
            order.approval === 'refused'
              ? 'Not approved'
              : overLimit && order.approval !== 'approved'
                ? order.approval === 'needed'
                  ? 'Waits for approval'
                  : 'Needs approval'
                : 'Ready to send',
          )
        : step('order', 'done', 'Sent'),
      order.status === 'draft'
        ? step('receive', 'later', 'After sending')
        : closed
          ? step(
              'receive',
              'done',
              order.closedShortAt
                ? `Closed, ${open} did not come`
                : 'All received',
            )
          : step(
              'receive',
              'now',
              some ? `${open} still to come` : 'Nothing yet',
            ),
      !confirmed.length && !some
        ? step(
            'bill',
            live.length ? 'now' : 'later',
            live.length ? 'Bill not confirmed' : 'After receiving',
          )
        : look
          ? step('bill', 'problem', 'Needs a look')
          : toBill > 0
            ? step(
                'bill',
                'now',
                confirmed.length ? 'Part billed' : 'No bill yet',
              )
            : step(
                'bill',
                live.length > confirmed.length ? 'now' : 'done',
                live.length > confirmed.length
                  ? 'Bill not confirmed'
                  : 'Billed',
              ),
      !confirmed.length
        ? step('pay', 'later', 'After the bill')
        : paid
          ? step(
              'pay',
              toBill > 0 ? 'later' : 'done',
              toBill > 0 ? 'Paid so far' : 'Paid',
            )
          : step('pay', 'now', 'To pay'),
    ];
  }

  // ---- approval ----

  async ask(ctx: TenantContext, id: number, note?: string) {
    const po = await this.own(ctx, id, 'purchase_orders.manage');
    const r = await this.db.execute(
      `UPDATE purchaseorder SET approval = 'needed', approvalAskedByUserId = ?, approvalByUserId = NULL,
              approvalAt = NULL, approvalNote = ?, updatedAt = ?
       WHERE id = ? AND shopId = ? AND status = 'draft' AND (approval IS NULL OR approval = 'refused')`,
      [ctx.userId, note?.trim() || null, new Date(), id, ctx.shopId],
    );
    if (!r.affectedRows)
      throw new ConflictException('Approval was already asked for this order');
    await this.log(ctx, id, 'purchase_order.approval_asked', {
      total: trimDecimal(po.total as string),
    });
    return this.detail(ctx, id);
  }

  async decide(ctx: TenantContext, id: number, yes: boolean, note?: string) {
    const po = await this.own(ctx, id, 'purchase_orders.manage');
    if (
      po.approvalAskedByUserId === ctx.userId ||
      po.createdByUserId === ctx.userId
    )
      throw new ConflictException(
        'Somebody else has to decide: you made this order or asked for the approval',
      );
    const r = await this.db.execute(
      // The total is compared: a yes is for the amount that was on the screen.
      `UPDATE purchaseorder SET approval = ?, approvalByUserId = ?, approvalAt = ?, approvalNote = ?, updatedAt = ?
       WHERE id = ? AND shopId = ? AND status = 'draft' AND approval = 'needed' AND total = ?`,
      [
        yes ? 'approved' : 'refused',
        ctx.userId,
        new Date(),
        note?.trim() || null,
        new Date(),
        id,
        ctx.shopId,
        po.total as string,
      ],
    );
    if (!r.affectedRows)
      throw new ConflictException(
        'This order is not waiting for approval any more',
      );
    await this.log(
      ctx,
      id,
      yes ? 'purchase_order.approved' : 'purchase_order.refused',
      { total: trimDecimal(po.total as string), note: note?.trim() || null },
    );
    return this.detail(ctx, id);
  }

  // ---- sending ----

  async send(ctx: TenantContext, id: number, dto: SendPaperDto) {
    const po = await this.own(ctx, id, 'purchase_orders.manage');
    if (po.status === 'cancelled')
      throw new ConflictException('A cancelled order cannot be sent');
    if (po.status === 'draft') await this.orders.send(ctx, id);
    if (dto.how === 'email') {
      await this.papers.queue(ctx, {
        paper: 'order',
        id,
        supplierId: po.supplierId as number,
        email: dto.email!,
        message: dto.message,
      });
      await this.db.execute(
        `UPDATE purchaseorder SET emailedAt = ? WHERE id = ? AND shopId = ?`,
        [new Date(), id, ctx.shopId],
      );
      await this.log(ctx, id, 'purchase_order.emailed', { email: dto.email });
    }
    return this.detail(ctx, id);
  }

  async pdf(ctx: TenantContext, id: number) {
    await this.own(ctx, id, 'purchase_orders.view');
    return this.papers.order(ctx.shopId, id);
  }

  // ---- closing and taking back ----

  // The rest will not come. What was received stays; the order is finished.
  async closeShort(ctx: TenantContext, id: number, reason: string) {
    await this.own(ctx, id, 'purchase_orders.manage');
    const r = await this.db.execute(
      `UPDATE purchaseorder SET status = 'received', receivedAt = ?, closedShortAt = ?, closedShortNote = ?, updatedAt = ?
       WHERE id = ? AND shopId = ? AND status = 'partially_received'`,
      [new Date(), new Date(), reason.trim(), new Date(), id, ctx.shopId],
    );
    if (!r.affectedRows)
      throw new ConflictException(
        'Only an order that came in part can be closed. One that never came is cancelled.',
      );
    await this.log(ctx, id, 'purchase_order.closed_short', {
      reason: reason.trim(),
    });
    return this.detail(ctx, id);
  }

  // Takes a receipt, or part of it, back out of stock with a receipt of its own. Stock that
  // is already used or sold cannot be taken back.
  async reverse(
    ctx: TenantContext,
    id: number,
    receiptId: number,
    dto: ReverseReceiptDto,
  ) {
    await this.own(ctx, id, 'purchase_orders.receive');
    const run = () =>
      this.db.transaction(async (conn) => {
        const [pos] = await conn.query<Row[]>(
          `SELECT * FROM purchaseorder WHERE id = ? AND shopId = ? FOR UPDATE`,
          [id, ctx.shopId],
        );
        const po = pos[0];
        const [done] = await conn.query<Row[]>(
          `SELECT id FROM purchaseorderreceipt WHERE poId = ? AND idempotencyKey = ?`,
          [id, dto.clientKey],
        );
        if (done.length) return done[0].id as number;
        const [lines] = await conn.query<Row[]>(
          `SELECT * FROM purchaseorderline WHERE poId = ? AND shopId = ? ORDER BY id FOR UPDATE`,
          [id, ctx.shopId],
        );
        const [receipts] = await conn.query<Row[]>(
          `SELECT * FROM purchaseorderreceipt WHERE id = ? AND poId = ? AND shopId = ? AND reversesReceiptId IS NULL`,
          [receiptId, id, ctx.shopId],
        );
        if (!receipts.length) throw new NotFoundException('Receipt not found');
        const [was] = await conn.query<Row[]>(
          `SELECT rl.*, (SELECT COALESCE(-SUM(b.quantity), 0) FROM purchaseorderreceiptline b WHERE b.reversesLineId = rl.id) AS takenBack
           FROM purchaseorderreceiptline rl WHERE rl.receiptId = ? AND rl.shopId = ?`,
          [receiptId, ctx.shopId],
        );
        const wanted =
          dto.lines ??
          was
            .map((l) => ({
              lineId: l.id as number,
              quantity: (l.quantity as number) - Number(l.takenBack),
            }))
            .filter((l) => l.quantity > 0);
        if (!wanted.length)
          throw new ConflictException('This receipt was already taken back');
        if (new Set(wanted.map((w) => w.lineId)).size !== wanted.length)
          throw new BadRequestException('A line appears more than once');
        const plan = wanted.map((w) => {
          const from = was.find((l) => l.id === w.lineId);
          const line = lines.find((l) => l.id === from?.poLineId);
          if (!from || !line) throw new NotFoundException('Line not found');
          const before = Number(from.takenBack);
          if (before + w.quantity > (from.quantity as number))
            throw new ConflictException(
              `Only ${(from.quantity as number) - before} of "${line.description as string}" can still be taken back`,
            );
          if (from.ingredientId === null)
            throw new ConflictException(
              `"${line.description as string}" is not in your stock list any more`,
            );
          return {
            from,
            line,
            quantity: w.quantity,
            total: -partOfLine(
              Number(from.lineTotal),
              from.quantity as number,
              before,
              before + w.quantity,
              po.currency as string,
            ),
          };
        });
        plan.sort(
          (a, b) =>
            (a.from.ingredientId as number) - (b.from.ingredientId as number) ||
            (a.line.id as number) - (b.line.id as number),
        );
        const [head] = await conn.query(
          `INSERT INTO purchaseorderreceipt (poId, shopId, outletId, receivedByUserId, note, idempotencyKey, currency, total, reversesReceiptId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            ctx.shopId,
            receipts[0].outletId,
            ctx.userId,
            dto.reason.trim(),
            dto.clientKey,
            po.currency,
            addMoney(
              plan.map((p) => p.total),
              po.currency as string,
            ),
            receiptId,
          ],
        );
        const newId = (head as { insertId: number }).insertId;
        for (const p of plan) await this.takeBack(conn, ctx, po, newId, p);
        const [after] = await conn.query<Row[]>(
          `SELECT quantityOrdered, quantityReceived FROM purchaseorderline WHERE poId = ? AND shopId = ?`,
          [id, ctx.shopId],
        );
        // An order that was closed by hand stays closed.
        const status = po.closedShortAt
          ? 'received'
          : after.every((l) => l.quantityReceived === 0)
            ? 'sent'
            : statusAfterReceipt(
                after as {
                  quantityOrdered: number;
                  quantityReceived: number;
                }[],
              );
        await conn.query(
          `UPDATE purchaseorder SET status = ?, receivedAt = ${status === 'received' ? 'receivedAt' : 'NULL'}, updatedAt = ? WHERE id = ? AND shopId = ?`,
          [status, new Date(), id, ctx.shopId],
        );
        await noteGoods(conn, ctx.shopId, id, newId);
        return newId;
      });
    try {
      await retryOnLockConflict(run);
    } catch (e) {
      // The same press twice at the same moment: the other one did it.
      if (!isDuplicateKeyError(e)) throw e;
    }
    await this.log(ctx, id, 'purchase_order.receipt_reversed', {
      receiptId,
      reason: dto.reason.trim(),
    });
    return this.detail(ctx, id);
  }

  private async takeBack(
    conn: PoolConnection,
    ctx: TenantContext,
    po: Row,
    receiptId: number,
    p: { from: Row; line: Row; quantity: number; total: number },
  ) {
    await conn.query(
      `UPDATE purchaseorderline SET quantityReceived = quantityReceived - ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
      [p.quantity, new Date(), p.line.id, ctx.shopId],
    );
    const [stock] = await conn.query(
      `UPDATE outletingredientstock SET stockQuantity = stockQuantity - ?
       WHERE outletId = ? AND ingredientId = ? AND stockQuantity >= ?`,
      [p.quantity, po.outletId, p.from.ingredientId, p.quantity],
    );
    if (!(stock as { affectedRows: number }).affectedRows)
      throw new ConflictException(
        `There are fewer than ${p.quantity} of "${p.line.description as string}" left in stock, so they cannot be taken back. Take back fewer, or count the stock first.`,
      );
    const [move] = await conn.query(
      `INSERT INTO stockmovement (shopId, productId, variantId, ingredientId, type, reason, delta, outletId, toOutletId, note, actorUserId)
       VALUES (?, ?, ?, ?, 'PURCHASE_REVERSAL', NULL, ?, ?, NULL, ?, ?)`,
      [
        ctx.shopId,
        p.line.productId,
        p.line.variantId,
        p.from.ingredientId,
        -p.quantity,
        po.outletId,
        `${po.poNumber as string} receipt ${p.from.receiptId as number} taken back`,
        ctx.userId,
      ],
    );
    await conn.query(
      `INSERT INTO purchaseorderreceiptline (receiptId, poId, poLineId, shopId, ingredientId, quantity, unitCost, currency, lineTotal, stockMovementId, reversesLineId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        receiptId,
        po.id,
        p.line.id,
        ctx.shopId,
        p.from.ingredientId,
        -p.quantity,
        p.from.unitCost,
        po.currency,
        p.total,
        (move as { insertId: number }).insertId,
        p.from.id,
      ],
    );
  }

  // ---- freight, customs and the rest ----

  private async costs(shopId: number, poId: number) {
    const [rows, shares] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT id, kind, label, amount, currency, splitBy, createdAt, voidedAt FROM purchaseordercost WHERE poId = ? AND shopId = ? ORDER BY id`,
        [poId, shopId],
      ),
      this.db.query<Row[]>(
        `SELECT s.costId, s.poLineId, s.amount FROM purchaseordercostshare s JOIN purchaseordercost c ON c.id = s.costId WHERE c.poId = ? AND s.shopId = ?`,
        [poId, shopId],
      ),
    ]);
    return rows.map((c) => ({
      id: c.id as number,
      kind: c.kind as string,
      label: (c.label as string | null) ?? null,
      amount: trimDecimal(c.amount as string),
      currency: c.currency as string,
      splitBy: c.splitBy as string,
      createdAt: c.createdAt as Date,
      voidedAt: (c.voidedAt as Date | null) ?? null,
      shares: shares
        .filter((s) => s.costId === c.id)
        .map((s) => ({
          poLineId: s.poLineId as number,
          amount: trimDecimal(s.amount as string),
        })),
    }));
  }

  async addCost(ctx: TenantContext, id: number, dto: CostDto) {
    await this.own(ctx, id, 'purchase_orders.manage');
    await this.db.transaction(async (conn) => {
      const [pos] = await conn.query<Row[]>(
        `SELECT status, currency FROM purchaseorder WHERE id = ? AND shopId = ? FOR UPDATE`,
        [id, ctx.shopId],
      );
      const po = pos[0];
      if (po.status === 'cancelled' || po.status === 'draft')
        throw new ConflictException('Add costs after the order was sent');
      const currency = po.currency as string;
      const amount = roundMoney(dto.amount, currency);
      if (amount <= 0) throw new BadRequestException('The amount is too small');
      const [lines] = await conn.query<Row[]>(
        `SELECT id, quantityOrdered, quantityReceived, lineTotal FROM purchaseorderline WHERE poId = ? AND shopId = ? ORDER BY id`,
        [id, ctx.shopId],
      );
      // A finished order shares over what came, an open one over what was ordered.
      const q = (l: Row) =>
        (po.status === 'received'
          ? l.quantityReceived
          : l.quantityOrdered) as number;
      const shares = split(
        amount,
        lines.map((l) =>
          dto.splitBy === 'quantity'
            ? q(l)
            : (Number(l.lineTotal) * q(l)) / (l.quantityOrdered as number),
        ),
        currency,
      );
      const [r] = await conn.query(
        `INSERT INTO purchaseordercost (shopId, poId, kind, label, amount, currency, splitBy, createdByUserId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          id,
          dto.kind,
          dto.label?.trim() || null,
          amount,
          currency,
          dto.splitBy,
          ctx.userId,
        ],
      );
      const costId = (r as { insertId: number }).insertId;
      for (const [i, l] of lines.entries())
        await conn.query(
          `INSERT INTO purchaseordercostshare (costId, poLineId, shopId, amount) VALUES (?, ?, ?, ?)`,
          [costId, l.id, ctx.shopId, shares[i]],
        );
      await noteForBooks(conn, ctx.shopId, 'pocost', costId, 'made');
    });
    await this.log(ctx, id, 'purchase_order.cost_added', { ...dto });
    return this.detail(ctx, id);
  }

  async removeCost(ctx: TenantContext, id: number, costId: number) {
    await this.own(ctx, id, 'purchase_orders.manage');
    await this.db.transaction(async (conn) => {
      const [r] = await conn.query(
        `UPDATE purchaseordercost SET voidedAt = ? WHERE id = ? AND poId = ? AND shopId = ? AND voidedAt IS NULL`,
        [new Date(), costId, id, ctx.shopId],
      );
      if (!(r as { affectedRows: number }).affectedRows)
        throw new NotFoundException('Cost not found');
      await noteForBooks(conn, ctx.shopId, 'pocost', costId, 'voided');
    });
    await this.log(ctx, id, 'purchase_order.cost_removed', { costId });
    return this.detail(ctx, id);
  }

  private log(ctx: TenantContext, id: number, action: string, after: object) {
    return this.audit.logCtx(ctx, {
      action,
      entityType: 'purchaseorder',
      entityId: id,
      after,
    });
  }
}
