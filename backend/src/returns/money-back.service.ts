import { again, noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { amountDueMinor } from '../common/amount-due';
import { minorUnitFactor } from '../common/currency-minor-units';
import { owedBackMinor } from '../common/paid-amount';
import { createLogger } from '../common/logging/logger';
import { decimalToMinor, minorToDecimal } from '../drivers/cash';
import { OrdersService } from '../orders/orders.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { RefundNotAttemptedError } from '../payments/payment-provider.interface';
import { GiveMoneyBackDto } from './dto/give-money-back.dto';
import { moneyBackKey } from './refund-key';
import { ReturnsService } from './returns.service';

const logger = createLogger('MoneyBackService');

// A row that reached the customer, or may be on its way there. 'sending' for longer than
// five minutes means the server stopped in the middle: like 'failed', nobody knows, so it
// does not count and the same refund can be sent again (with the same key, so a gateway
// that already did it answers with that one instead of paying twice).
const COUNTS = `(status IN ('manual', 'pending', 'completed')
  OR (status = 'sending' AND triedAt >= NOW(3) - INTERVAL 5 MINUTE))`;

const ORDER_COLUMNS = `id, status, paymentStatus, total, giftCardAmount, storeCreditAmount, currency, paidAmount`;

// Money owed back because an order costs less than was paid for it: it was edited down, or
// cancelled. Shown to staff and given back only when they press the button. A return after
// delivery is ReturnsService's; the gift card and store credit parts are given back by the
// edit or the cancel itself.
@Injectable()
export class MoneyBackService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly branchRolesService: BranchRolesService,
    private readonly auditLogService: AuditLogService,
    private readonly returnsService: ReturnsService,
  ) {}

  async forOrder(ctx: TenantContext, orderId: number) {
    // Shop and outlet are checked here: another shop's order is a 404.
    const { shopId } = await this.ordersService.findOne(ctx, orderId);
    const [orders, rows] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT ${ORDER_COLUMNS} FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
        [orderId, shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, amount, status, note, staffName, createdAt, ${COUNTS} AS counts
           FROM ordermoneyback WHERE orderId = ? AND shopId = ? ORDER BY id DESC`,
        [orderId, shopId],
      ),
    ]);
    const order = orders[0];
    const currency = order.currency as string;
    const given = sumMinor(
      rows.filter((r) => Boolean(r.counts)),
      currency,
    );
    const owed = owedBackMinor(order, given);
    const target =
      owed > 0
        ? await this.returnsService.loadRefundTarget(orderId, shopId)
        : null;
    return {
      currency,
      owed: minorToDecimal(owed, currency),
      paid:
        order.paidAmount == null
          ? null
          : minorToDecimal(minorOf(order.paidAmount, currency), currency),
      costsNow: minorToDecimal(
        order.status === 'cancelled' ? 0 : amountDueMinor(order),
        currency,
      ),
      // The gateway it can be sent back through; null = only by hand.
      gateway: target?.gateway ?? null,
      given: rows.map((r) => ({
        id: r.id as number,
        amount: minorToDecimal(minorOf(r.amount, currency), currency),
        // A send that never came back is told apart from one still on its way.
        status:
          r.status === 'sending' && !r.counts ? 'failed' : (r.status as string),
        note: r.note as string | null,
        staffName: r.staffName as string,
        createdAt: r.createdAt as Date,
      })),
    };
  }

  async give(ctx: TenantContext, orderId: number, dto: GiveMoneyBackDto) {
    const order = await this.ordersService.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    const { shopId } = order;
    const currency = order.currency;
    const byHand = dto.how === 'by_hand';
    // Pool reads, so before the transaction.
    const target = byHand
      ? null
      : await this.returnsService.loadRefundTarget(orderId, shopId);
    if (!byHand && !target) {
      throw new BadRequestException(
        'This payment cannot be sent back from here. Give it back another way, then record it.',
      );
    }
    const [staff] = await this.db.query<RowDataPacket[]>(
      `SELECT name FROM user WHERE id = ?`,
      [ctx.userId],
    );

    // The row is written under the order's lock BEFORE any money moves: a second click
    // waits for it, then finds nothing owed any more. The gateway is asked afterwards,
    // with no lock held.
    const row = await this.db.transaction(async (conn) => {
      const [locked] = await conn.query<RowDataPacket[]>(
        `SELECT ${ORDER_COLUMNS} FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ? FOR UPDATE`,
        [orderId, shopId],
      );
      const given = await this.givenMinor(conn, shopId, orderId, currency);
      const owed = owedBackMinor(locked[0], given);
      if (owed <= 0) {
        throw new ConflictException('Nothing is owed back on this order now');
      }
      if (decimalToMinor(dto.amount, currency) !== owed) {
        throw new ConflictException(
          'The amount owed back has changed. Look at the order again.',
        );
      }
      const key = moneyBackKey(orderId, given, owed);
      const status = byHand ? 'manual' : 'sending';
      // The same refund tried before and not done: that row is taken up again, with the
      // key the gateway has already seen.
      const [upd] = await conn.query(
        `INSERT INTO ordermoneyback (shopId, orderId, amount, currency, status, refundKey, note, staffUserId, staffName, triedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3))
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id), status = VALUES(status), note = VALUES(note),
           staffUserId = VALUES(staffUserId), staffName = VALUES(staffName), triedAt = NOW(3)`,
        [
          shopId,
          orderId,
          minorToDecimal(owed, currency),
          currency,
          status,
          key,
          byHand ? dto.note : null,
          ctx.userId,
          (staff?.name as string | undefined) ?? '',
        ],
      );
      if (byHand) {
        await this.settleCancelled(conn, shopId, orderId);
        await noteForBooks(conn, shopId, 'order', orderId, again('back'));
      }
      return { id: (upd as { insertId: number }).insertId, owed, key };
    });

    if (target) {
      let sent: { providerReference: string; status?: string | null };
      try {
        sent = await target.provider.refundPayment!({
          chargeReference: target.chargeReference,
          amount: row.owed / minorUnitFactor(currency),
          currency: target.currency,
          credentials: target.credentials,
          idempotencyKey: row.key,
        });
      } catch (error) {
        logger.warn(`money back failed for order ${orderId}`, {
          orderId,
          shopId,
          error: error instanceof Error ? error.message : String(error),
        });
        await this.db.execute(
          `UPDATE ordermoneyback SET status = 'failed' WHERE id = ? AND shopId = ? AND status = 'sending'`,
          [row.id, shopId],
        );
        throw new BadRequestException(
          error instanceof RefundNotAttemptedError
            ? 'Your payment gateway does not take this refund from here. Make it in the gateway dashboard, then record it here.'
            : 'The gateway could not complete the refund. Try again, or refund it in the gateway dashboard and record it here.',
        );
      }
      await this.db.transaction(async (conn) => {
        await conn.query(
          `SELECT id FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ? FOR UPDATE`,
          [orderId, shopId],
        );
        await conn.query(
          `UPDATE ordermoneyback SET status = ?, providerReference = ? WHERE id = ? AND shopId = ?`,
          [
            sent.status === 'pending' ? 'pending' : 'completed',
            sent.providerReference,
            row.id,
            shopId,
          ],
        );
        await this.settleCancelled(conn, shopId, orderId);
        await noteForBooks(conn, shopId, 'order', orderId, again('back'));
      });
    }

    await this.auditLogService.logCtx(ctx, {
      action: byHand ? 'order.money_back.recorded' : 'order.money_back.sent',
      entityType: 'order',
      entityId: orderId,
      after: { amount: minorToDecimal(row.owed, currency), currency },
    });
    return this.forOrder(ctx, orderId);
  }

  private async givenMinor(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
    currency: string,
  ): Promise<number> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT amount FROM ordermoneyback WHERE orderId = ? AND shopId = ? AND ${COUNTS}`,
      [orderId, shopId],
    );
    return sumMinor(rows, currency);
  }

  // A cancelled order whose whole payment went back reads "refunded", like a fully
  // returned one. An edited order that still costs something stays paid.
  private async settleCancelled(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
  ) {
    await conn.query(
      `UPDATE \`order\` o SET o.paymentStatus = 'refunded'
        WHERE o.id = ? AND o.shopId = ? AND o.status = 'cancelled' AND o.paymentStatus = 'paid'
          AND o.paidAmount <= (SELECT COALESCE(SUM(amount), 0) FROM ordermoneyback
                                WHERE orderId = ? AND status IN ('manual', 'pending', 'completed'))`,
      [orderId, shopId, orderId],
    );
  }
}

const minorOf = (v: unknown, currency: string) =>
  decimalToMinor(String(v), currency) ?? 0;

const sumMinor = (rows: RowDataPacket[], currency: string) =>
  rows.reduce((sum, r) => sum + minorOf(r.amount, currency), 0);
