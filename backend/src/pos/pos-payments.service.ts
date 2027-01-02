import { again, noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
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
  isLockConflict,
  retryOnLockConflict,
} from '../database/mysql-errors';
import type { PospaymentRow, PostabRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { OrdersService } from '../orders/orders.service';
import { ReturnsService } from '../returns/returns.service';
import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { sumMinor, type Bill } from './pos-bill';
import { PosAccessService } from './pos-access.service';
import { PosCreditService } from './pos-credit.service';
import { PosKitchenService } from './pos-kitchen.service';
import { cashRounding } from './pos-rounding';
import { PosShiftsService } from './pos-shifts.service';
import { PosTabsService, posProblem, toBillLine } from './pos-tabs.service';
import { POS_CREDITS, type PosPaymentDto, type PosRefundDto } from './pos.dto';

const logger = createLogger('PosPayments');
type Tab = PostabRow & RowDataPacket;
type Payment = PospaymentRow & RowDataPacket;

// Money at the till. The first payment locks the bill, the last one turns it into an
// order. The last payment and the order are two steps on purpose (making an order uses
// the pool, so it cannot sit inside the payment's transaction): in between the bill is
// 'closing', and whoever looks at it next finishes the job. The order carries the bill's
// id under a unique key and is made under a lock on the bill, so it is made once.
@Injectable()
export class PosPaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly tabs: PosTabsService,
    private readonly shifts: PosShiftsService,
    private readonly kitchen: PosKitchenService,
    private readonly credit: PosCreditService,
    private readonly orders: OrdersService,
    private readonly returns: ReturnsService,
    private readonly auditLog: AuditLogService,
  ) {}

  private async assertMayPay(ctx: TenantContext) {
    const settings = await this.access.settings(ctx.shopId);
    if (!this.access.can(ctx, settings).pay)
      throw new ForbiddenException('Ask the till to take the payment');
    return settings;
  }

  async pay(ctx: TenantContext, key: string, dto: PosPaymentDto) {
    const { cashRounding: coin } = await this.assertMayPay(ctx);
    for (let attempt = 0; ; attempt++) {
      const tab = await this.access.tab(ctx, key);
      const lines = (await this.tabs.linesOf([tab.id])).get(tab.id)!;
      const bill = await this.tabs.bill(tab, lines.map(toBillLine));
      const total = toMinorUnits(Number(bill.total), bill.currency);
      const amount = toMinorUnits(dto.amount, bill.currency);
      const known = await this.paymentByKey(ctx.shopId, dto.key);
      if (!known) {
        if (!lines.length) throw new BadRequestException('Add an item first');
        if (bill.discount?.problem)
          throw posProblem('pos_code', bill.discount.problem);
        if (!tab.billJson) await this.assertStillSold(ctx.shopId, bill);
        if (!dto.sellAnyway) await this.assertInStock(tab, bill);
      }
      const card = known
        ? null
        : await this.credit.cardFor(ctx.shopId, dto.method, dto.giftCode);
      const reference = card
        ? `ends in ${card.code.slice(-4)}`
        : dto.reference?.trim() || null;
      const outcome = await retryOnLockConflict(() =>
        this.db.transaction(async (conn) => {
          const locked = await this.tabs.lock(conn, ctx.shopId, key);
          const [taken] = await conn.query<Payment[]>(
            `SELECT * FROM pospayment WHERE tabId = ? AND kind = 'payment'`,
            [locked.id],
          );
          // Sent twice: say what happened the first time.
          if (taken.some((p) => p.clientKey === dto.key))
            return 'again' as const;
          if (locked.status !== 'open')
            throw posProblem('pos_closed', 'This bill is already paid.');
          if (locked.version !== tab.version) return 'changed' as const;
          const paid = sumMinor(
            taken.filter((p) => !p.removedAt).map((p) => p.amount),
            bill.currency,
          );
          const due = total - paid;
          if (toMinorUnits(dto.expectedDue, bill.currency) !== due)
            throw posProblem(
              'pos_total_changed',
              'The amount to pay has changed. Check the bill and try again.',
            );
          if (amount > due)
            throw new BadRequestException('That is more than what is left');
          if (amount <= 0 && due > 0)
            throw new BadRequestException('Enter an amount');
          // The order has room for one gift card and one draw on the customer's credit.
          if (
            isCredit(dto.method) &&
            taken.some((p) => !p.removedAt && p.method === dto.method)
          )
            throw new BadRequestException(
              dto.method === 'gift_card'
                ? 'One gift card can be used for each bill'
                : 'Store credit is already used on this bill. Take it off to change the amount.',
            );
          // Only the coins are rounded. The bill, its tax and what is left to pay go by
          // `amount`.
          const cash = dto.method === 'cash';
          const rounding = cash ? cashRounding(amount, coin, bill.currency) : 0;
          const tendered = !cash
            ? null
            : dto.tendered === undefined
              ? amount + rounding
              : toMinorUnits(dto.tendered, bill.currency);
          if (tendered !== null && tendered < amount + rounding)
            throw new BadRequestException('The cash given is too little');
          await this.shifts.hold(
            conn,
            {
              shopId: ctx.shopId,
              outletId: locked.outletId,
              currency: bill.currency,
            },
            dto.shiftId,
          );
          const money = (minor: number) =>
            roundMoney(minor / toMinorUnits(1, bill.currency), bill.currency);
          if (card)
            await this.credit.takeCard(conn, ctx, card, amount, bill.currency);
          const [made] = await conn.query<ResultSetHeader>(
            `INSERT INTO pospayment (shopId, outletId, tabId, clientKey, method, amount, tendered, changeGiven, roundingAmount, currency, reference, giftCardId, shiftId, userId)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              ctx.shopId,
              locked.outletId,
              locked.id,
              dto.key,
              dto.method,
              money(amount),
              tendered === null ? null : money(tendered),
              tendered === null ? null : money(tendered - amount - rounding),
              rounding === 0 ? null : money(rounding),
              bill.currency,
              reference,
              card?.id ?? null,
              dto.shiftId,
              ctx.userId,
            ],
          );
          if (dto.method === 'store_credit')
            await this.credit.takeCredit(
              conn,
              ctx,
              locked,
              made.insertId,
              amount,
              bill.currency,
            );
          const last = amount === due;
          await conn.query(
            `UPDATE postab SET billJson = COALESCE(billJson, CAST(? AS JSON)), version = version + 1,
                    status = ?, closedByUserId = ?, closedAt = IF(?, NOW(3), NULL)
              WHERE id = ? AND shopId = ? AND status = 'open'`,
            [
              JSON.stringify(bill),
              last ? 'closing' : 'open',
              last ? ctx.userId : null,
              last ? 1 : 0,
              locked.id,
              ctx.shopId,
            ],
          );
          return 'taken' as const;
        }),
      ).catch((err: unknown) => {
        // The same key on another bill of this shop.
        if (isDuplicateKeyError(err))
          throw posProblem('pos_key_used', 'Try this payment again.');
        throw err;
      });
      if (outcome === 'changed') {
        if (attempt < 3) continue;
        throw posProblem(
          'pos_total_changed',
          'Somebody else is changing this bill. Check it and try again.',
        );
      }
      if (outcome === 'taken')
        await this.auditLog.logCtx(ctx, {
          action: 'pos.payment_taken',
          entityType: 'pos_bill',
          entityId: tab.id,
          after: {
            method: dto.method,
            amount: String(roundMoney(dto.amount, bill.currency)),
            currency: bill.currency,
            reference,
            ...(dto.sellAnyway ? { soldWithoutStock: true } : {}),
          },
        });
      await this.finish(ctx, key);
      return this.tabs.view(ctx, key);
    }
  }

  // Makes the order of a bill that is paid in full. Safe to call at any time.
  async finish(ctx: TenantContext, key: string): Promise<void> {
    const tab = await this.access.tab(ctx, key);
    if (tab.status !== 'closing') return;
    const bill = await this.tabs.bill(tab, []);
    const [people, payments] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT id, name, phone FROM customer WHERE id = ? AND shopId = ?`,
        [tab.customerId ?? 0, ctx.shopId],
      ),
      this.db.query<Payment[]>(
        `SELECT * FROM pospayment WHERE tabId = ? AND kind = 'payment' AND removedAt IS NULL`,
        [tab.id],
      ),
    ]);
    const customer = people[0]
      ? {
          id: people[0].id as number,
          name: people[0].name as string,
          phone: people[0].phone as string,
        }
      : null;
    // How the money came in. The gift card and store credit parts are on the order itself.
    const all = [...new Set(payments.map((p) => p.method))];
    const money = all.filter((m) => !isCredit(m));
    const methods = money.length ? money : all;
    const routes = await this.kitchen.routes(
      ctx.shopId,
      bill.lines.map((l) => l.productId),
    );
    try {
      await this.orders.create(
        ctx,
        {
          outletId: tab.outletId,
          customerName: customer?.name ?? 'Walk-in customer',
          customerPhone: customer?.phone ?? '',
          customerAddress: 'Sold in the shop',
          orderType: 'pickup',
          channel: 'pos',
          deliveryFee: 0,
          items: bill.lines.map((l) => ({
            productId: l.productId,
            variantId: l.variantId ?? undefined,
            quantity: l.quantity,
            priceOverride: Number(l.unitPrice),
          })),
        },
        {
          reserveStock: true,
          pos: {
            tabId: tab.id,
            createdByUserId: tab.closedByUserId,
            manualPaymentMethod:
              methods.length === 1
                ? methods[0]
                : methods.length
                  ? 'split'
                  : 'other',
            currency: bill.currency,
            taxInclusive: bill.taxInclusive,
            total: bill.total,
            customer,
            discount: bill.discount
              ? {
                  id: bill.discount.discountId,
                  code: bill.discount.code,
                  amount: Number(bill.discount.amount),
                }
              : null,
            lines: bill.lines.map((l) => ({
              name: l.name,
              unitPrice: l.unitPrice,
              autoDiscountAmount: l.autoDiscountAmount,
              taxClassId: l.taxClassId,
              taxRate: l.taxRate,
              note: l.note,
            })),
            before: async (conn: PoolConnection) => {
              const locked = await this.tabs.lock(conn, ctx.shopId, key);
              if (locked.status !== 'closing') throw new AlreadyFinished();
            },
            after: async (conn: PoolConnection, orderId: number) => {
              await this.credit.toOrder(conn, ctx.shopId, orderId, payments);
              await conn.query(
                `UPDATE postab SET status = 'paid' WHERE id = ? AND shopId = ? AND status = 'closing'`,
                [tab.id, ctx.shopId],
              );
              // Paid at the counter: whatever the kitchen does not know yet goes now.
              await this.kitchen.sendIn(conn, tab, routes, ctx.userId, true);
            },
          },
        },
      );
    } catch (err) {
      if (err instanceof AlreadyFinished) return;
      logger.error(`bill ${tab.id}: paid, but its order could not be made`, {
        shopId: ctx.shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw posProblem(
        'pos_finishing',
        'The payment is recorded, but the sale is not finished yet. Do not take the money again. Press Try again.',
      );
    }
  }

  // A payment typed by mistake, or a card that was refused after all. Only while the
  // bill is open; after that it is a refund.
  async remove(
    ctx: TenantContext,
    key: string,
    paymentKey: string,
    reason?: string,
  ) {
    await this.assertMayPay(ctx);
    const tab = await this.access.tab(ctx, key);
    const removed = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const locked = await this.tabs.lock(conn, ctx.shopId, key);
        const [taken] = await conn.query<Payment[]>(
          `SELECT * FROM pospayment WHERE tabId = ? AND kind = 'payment'`,
          [locked.id],
        );
        const payment = taken.find((p) => p.clientKey === paymentKey);
        if (!payment) throw new NotFoundException('Payment not found');
        if (payment.removedAt) return null;
        if (locked.status !== 'open')
          throw posProblem(
            'pos_closed',
            'This sale is finished. Refund it instead.',
          );
        await conn.query(
          `UPDATE pospayment SET removedAt = NOW(3), removedByUserId = ?, removedReason = ? WHERE id = ?`,
          [ctx.userId, reason?.trim() || null, payment.id],
        );
        await this.credit.putBack(conn, ctx, payment);
        const left = taken.some((p) => p.id !== payment.id && !p.removedAt);
        await conn.query(
          `UPDATE postab SET version = version + 1, billJson = IF(?, billJson, NULL) WHERE id = ? AND shopId = ?`,
          [left ? 1 : 0, locked.id, ctx.shopId],
        );
        return payment;
      }),
    );
    if (removed)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.payment_removed',
        entityType: 'pos_bill',
        entityId: tab.id,
        after: {
          method: removed.method,
          amount: String(Number(removed.amount)),
          currency: removed.currency,
          reason: reason?.trim() || null,
        },
      });
    return this.tabs.view(ctx, key);
  }

  // Money back over the counter: the normal return, plus how the money was given.
  async refund(ctx: TenantContext, key: string, dto: PosRefundDto) {
    const tab = await this.access.tab(ctx, key);
    const settings = await this.access.settings(ctx.shopId);
    if (!this.access.can(ctx, settings).refund)
      throw new ForbiddenException('Ask a manager to refund this sale');
    const orderId = await this.orderOf(ctx.shopId, tab.id);
    const known = await this.paymentByKey(ctx.shopId, dto.key);
    if (known) {
      if (known.tabId !== tab.id || known.kind !== 'refund')
        throw posProblem('pos_key_used', 'Try this refund again.');
      if (known.amount === null)
        throw posProblem(
          'pos_refund_unknown',
          'We do not know if this refund was saved. Open the sale and check before you give money back.',
        );
      return this.givenBack(known, ctx.shopId);
    }
    // The key is claimed first, so a double tap can never make two returns.
    try {
      await this.db.transaction(async (conn) => {
        await this.shifts.hold(
          conn,
          {
            shopId: ctx.shopId,
            outletId: tab.outletId,
            currency: tab.currency,
          },
          dto.shiftId,
        );
        await conn.query(
          `INSERT INTO pospayment (shopId, outletId, tabId, clientKey, kind, method, currency, shiftId, userId)
           VALUES (?, ?, ?, ?, 'refund', ?, ?, ?, ?)`,
          [
            ctx.shopId,
            tab.outletId,
            tab.id,
            dto.key,
            dto.method,
            tab.currency,
            dto.shiftId,
            ctx.userId,
          ],
        );
      });
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw posProblem('pos_busy', 'This refund is being saved.');
      throw err;
    }
    let made: Awaited<ReturnType<ReturnsService['create']>>;
    try {
      made = await this.returns.create(ctx, orderId, {
        items: dto.items,
        reason: dto.reason,
        restock: dto.restock ?? true,
        ...(dto.method === 'store_credit' && {
          refundTo: 'store_credit' as const,
        }),
      });
    } catch (err) {
      // Refused by a rule, or undone by the database: nothing was returned, so the key
      // is free again.
      if (err instanceof HttpException || isLockConflict(err))
        await this.db.execute(
          `DELETE FROM pospayment WHERE shopId = ? AND clientKey = ? AND kind = 'refund' AND amount IS NULL`,
          [ctx.shopId, dto.key],
        );
      throw err;
    }
    // The return gave a gift card and store credit their own part back. Only the rest
    // leaves the till.
    const minor = (v: unknown) => toMinorUnits(Number(v ?? 0), tab.currency);
    const money = (n: number) =>
      roundMoney(n / toMinorUnits(1, tab.currency), tab.currency);
    const gift = minor(made.giftCardRefundAmount);
    const credit = minor(made.storeCreditRefundAmount);
    const rest = minor(made.refundAmount) - gift - credit;
    const main = dto.method === 'store_credit' ? rest + credit : rest;
    const rounding =
      dto.method === 'cash'
        ? cashRounding(main, settings.cashRounding, tab.currency)
        : 0;
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE pospayment SET amount = ?, roundingAmount = ?, returnId = ? WHERE shopId = ? AND clientKey = ? AND amount IS NULL`,
        [
          money(main),
          rounding === 0 ? null : money(rounding),
          made.id,
          ctx.shopId,
          dto.key,
        ],
      );
      const parts: [string, number][] = [
        ['gift_card', gift],
        ['store_credit', dto.method === 'store_credit' ? 0 : credit],
      ];
      for (const [method, part] of parts)
        if (part > 0)
          await conn.query(
            `INSERT INTO pospayment (shopId, outletId, tabId, clientKey, kind, method, amount, currency, returnId, shiftId, userId)
             VALUES (?, ?, ?, ?, 'refund', ?, ?, ?, ?, ?, ?)`,
            [
              ctx.shopId,
              tab.outletId,
              tab.id,
              `refund-${made.id}-${method}`,
              method,
              money(part),
              tab.currency,
              made.id,
              dto.shiftId,
              ctx.userId,
            ],
          );
      await noteForBooks(conn, ctx.shopId, 'order', orderId, again('refund'));
    });
    const amount = money(main);
    await this.auditLog.logCtx(ctx, {
      action: 'pos.refund_given',
      entityType: 'order',
      entityId: orderId,
      after: {
        method: dto.method,
        amount: String(amount),
        currency: tab.currency,
        reason: dto.reason,
        ...(gift > 0 && { toGiftCard: String(money(gift)) }),
        ...(credit > 0 &&
          dto.method !== 'store_credit' && {
            toStoreCredit: String(money(credit)),
          }),
      },
    });
    const row = await this.paymentByKey(ctx.shopId, dto.key);
    return this.givenBack(row, ctx.shopId);
  }

  // What the cashier gives by hand, and what went back by itself.
  private async givenBack(row: Payment, shopId: number) {
    const parts = await this.db.query<Payment[]>(
      `SELECT method, amount FROM pospayment WHERE shopId = ? AND returnId = ? AND id <> ? ORDER BY id`,
      [shopId, row.returnId ?? 0, row.id],
    );
    const minor = (v: unknown) => toMinorUnits(Number(v ?? 0), row.currency);
    return {
      // By hand: what leaves the drawer.
      amount: String(
        roundMoney(
          (minor(row.amount) + minor(row.roundingAmount)) /
            toMinorUnits(1, row.currency),
          row.currency,
        ),
      ),
      currency: row.currency,
      also: parts.map((p) => ({
        method: p.method,
        amount: String(Number(p.amount)),
      })),
    };
  }

  async orderOf(shopId: number, tabId: number): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE posTabId = ? AND shopId = ? AND awaitingPayment = 0`,
      [tabId, shopId],
    );
    if (!rows[0]) throw new NotFoundException('This bill is not paid yet');
    return rows[0].id as number;
  }

  private async paymentByKey(shopId: number, key: string) {
    const rows = await this.db.query<Payment[]>(
      `SELECT * FROM pospayment WHERE shopId = ? AND clientKey = ?`,
      [shopId, key],
    );
    return rows[0];
  }

  private async assertStillSold(shopId: number, bill: Bill) {
    const ids = [...new Set(bill.lines.map((l) => l.productId))];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.id, v.id AS variantId FROM product p LEFT JOIN productvariant v ON v.productId = p.id
        WHERE p.shopId = ? AND p.id IN (${ids.map(() => '?').join(', ')})`,
      [shopId, ...ids],
    );
    const gone = bill.lines.find(
      (l) =>
        !rows.some(
          (r) =>
            r.id === l.productId &&
            (l.variantId === null || r.variantId === l.variantId),
        ),
    );
    if (gone)
      throw posProblem(
        'pos_product_gone',
        `${gone.name} is no longer in your products. Take it off the bill.`,
      );
  }

  // A warning, not a wall: the goods are in front of the cashier. Plain products only;
  // a recipe's flowers are counted when the sale is made.
  private async assertInStock(tab: Tab | PostabRow, bill: Bill) {
    const wanted = new Map<string, { name: string; quantity: number }>();
    for (const l of bill.lines) {
      if (l.customName) continue;
      const id = `${l.productId}:${l.variantId ?? ''}`;
      const name = l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name;
      wanted.set(id, {
        name,
        quantity: (wanted.get(id)?.quantity ?? 0) + l.quantity,
      });
    }
    if (!wanted.size) return;
    const ids = [...new Set(bill.lines.map((l) => l.productId))];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.id AS productId, ing.shadowVariantId AS variantId, COALESCE(s.stockQuantity, 0) AS stock
         FROM ingredient ing
         LEFT JOIN productvariant v ON v.id = ing.shadowVariantId
         JOIN product p ON p.id = COALESCE(ing.shadowProductId, v.productId)
         LEFT JOIN outletingredientstock s ON s.ingredientId = ing.id AND s.outletId = ?
        WHERE ing.shopId = ? AND ing.trackInventory = 1 AND p.trackInventory = 1
          AND p.continueSellingOutOfStock = 0 AND p.usesIngredients = 0
          AND p.id IN (${ids.map(() => '?').join(', ')})`,
      [tab.outletId, tab.shopId, ...ids],
    );
    const short = rows.flatMap((r) => {
      const w = wanted.get(
        `${r.productId as number}:${(r.variantId as number | null) ?? ''}`,
      );
      return w && w.quantity > Number(r.stock)
        ? [
            {
              name: w.name,
              wanted: w.quantity,
              left: Math.max(0, Number(r.stock)),
            },
          ]
        : [];
    });
    if (short.length)
      throw posProblem(
        'pos_stock',
        'The stock says there is not enough of something on this bill.',
        { details: { short } },
      );
  }
}

class AlreadyFinished extends Error {}

const isCredit = (method: string) =>
  (POS_CREDITS as readonly string[]).includes(method);
