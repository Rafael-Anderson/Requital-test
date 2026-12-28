import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { AbandonedCartsService } from '../abandoned-carts/abandoned-carts.service';
import { createLogger } from '../common/logging/logger';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { OrdersService } from '../orders/orders.service';
import { NomodConfirmService } from './nomod/nomod-confirm.service';
import { NomodPaymentService } from './nomod/nomod-payment.service';
import type { CheckoutSessionOutcome } from './payment-provider.interface';
import { PaymentProviderRegistry } from './payment-provider.registry';
import { PaymentSettingsService } from './payment-settings.service';
import { PaymentsService } from './payments.service';

const logger = createLogger('UnpaidOrders');

// How long an unpaid online checkout keeps its stock, time slot, discount use, gift card
// balance and store credit.
export const UNPAID_HOLD_MINUTES = 30;
// Nobody is sent to a payment page with less than this left.
const LAST_MINUTES = 10;
// The return page may ask this often per order, however many tabs are open.
const PAGE_ASKS_EVERY_SECONDS = 4;
// While it is held: a payment whose message never came, or that has to be collected.
const OPEN_ASKS_EVERY_MINUTES = 3;
// After the release, where the payment page cannot be closed.
const LATE_ASKS_EVERY_MINUTES = 30;
// Then the page is dead everywhere, and a payment company that never answered has had
// its chance.
const GIVE_UP_AFTER_HOURS = 24;
const PER_TICK = 60;
const AT_ONCE = 6;

interface Attempt {
  id: number;
  shopId: number;
  status: string;
  gateway: string | null;
  sessionId: string | null;
  replaced: boolean;
  // Older than GIVE_UP_AFTER_HOURS.
  old: boolean;
}

const COLUMNS = `o.id, o.shopId, o.status, o.paymentSessionGateway AS gateway, o.paymentSessionId AS sessionId,
        u.replacedAt IS NOT NULL AS replaced, u.createdAt < NOW(3) - INTERVAL ${GIVE_UP_AFTER_HOURS} HOUR AS old`;
const FROM = `FROM unpaidorder u JOIN \`order\` o ON o.id = u.orderId AND o.shopId = u.shopId AND o.awaitingPayment = 1 AND o.paymentStatus = 'unpaid'`;

// An online order nobody has paid yet is not an order (order.awaitingPayment = 1): no list,
// count, report or alert shows it. This service finds out how it ended. The payment
// company's own answer is the only proof, and it is always asked before anything is given
// back.
@Injectable()
export class UnpaidOrdersService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly registry: PaymentProviderRegistry,
    private readonly settings: PaymentSettingsService,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
    private readonly nomodRows: NomodPaymentService,
    private readonly nomod: NomodConfirmService,
    private readonly carts: AbandonedCartsService,
  ) {}

  onModuleInit() {
    this.carts.onBeforeReminder((orderId) => this.confirm(orderId));
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    await this.scheduler.runLocked('unpaid-orders-sweep', 300, () =>
      this.sweep(),
    );
  }

  // One shop only for a test, which shares its database with the others.
  async sweep(onlyShopId?: number): Promise<void> {
    const shop = onlyShopId ? 'AND u.shopId = ?' : '';
    const params = onlyShopId ? [onlyShopId] : [];
    const read = (where: string, order: string) =>
      this.db.query<(Attempt & RowDataPacket)[]>(
        `SELECT ${COLUMNS} ${FROM} WHERE u.settledAt IS NULL ${shop} AND ${where} ORDER BY ${order} LIMIT ${PER_TICK}`,
        params,
      );
    // Out of time. One the company gave no clear answer about waits a few minutes.
    const due = await read(
      `u.releasedAt IS NULL AND u.holdUntil <= NOW(3) AND (u.lastCheckedAt IS NULL OR u.lastCheckedAt < GREATEST(u.holdUntil, NOW(3) - INTERVAL ${OPEN_ASKS_EVERY_MINUTES} MINUTE))`,
      'u.holdUntil',
    );
    const open = await read(
      `u.releasedAt IS NULL AND u.holdUntil > NOW(3) AND o.paymentSessionId IS NOT NULL
         AND COALESCE(u.lastCheckedAt, u.createdAt) < NOW(3) - INTERVAL ${OPEN_ASKS_EVERY_MINUTES} MINUTE`,
      'COALESCE(u.lastCheckedAt, u.createdAt)',
    );
    const late = await read(
      `u.releasedAt IS NOT NULL AND u.lastCheckedAt < NOW(3) - INTERVAL ${LATE_ASKS_EVERY_MINUTES} MINUTE`,
      'u.lastCheckedAt',
    );
    await this.each(due, (a) => this.end(a));
    await this.each(open, (a) => this.look(a));
    await this.each(late, async (a) => {
      const outcome = await this.look(a);
      if (outcome === 'expired' || (outcome !== 'paid' && Number(a.old)))
        await this.settle(a);
    });
  }

  private async each(
    attempts: Attempt[],
    fn: (a: Attempt) => Promise<unknown>,
  ): Promise<void> {
    for (let i = 0; i < attempts.length; i += AT_ONCE)
      await Promise.all(
        attempts.slice(i, i + AT_ONCE).map((a) =>
          fn(a).catch((err: unknown) =>
            logger.error('unpaid order check failed', {
              orderId: a.id,
              shopId: a.shopId,
              error: err instanceof Error ? err.message : 'non-error',
            }),
          ),
        ),
      );
  }

  // The shopper is back on their order page (or somebody is about to write to them): ask
  // now. True when it turned out to be paid.
  async confirm(orderId: number): Promise<boolean> {
    const [a] = await this.db.query<(Attempt & RowDataPacket)[]>(
      `SELECT ${COLUMNS} ${FROM} WHERE u.orderId = ? AND u.settledAt IS NULL`,
      [orderId],
    );
    if (!a?.sessionId) return false;
    const mine = await this.db.execute(
      `UPDATE unpaidorder SET lastCheckedAt = NOW(3)
        WHERE orderId = ? AND (lastCheckedAt IS NULL OR lastCheckedAt < NOW(3) - INTERVAL ${PAGE_ASKS_EVERY_SECONDS} SECOND)`,
      [orderId],
    );
    if (mine.affectedRows !== 1) return false;
    return (await this.look(a, false)) === 'paid';
  }

  // The same shopper starts again: the attempt before is finished first, so its stock and
  // balances are free for the new one and only one of the two can be paid. `token` is the
  // order's own tracking token, which only that browser has. Returns the token's order when
  // it is paid: just now, or while this page was still open.
  async finishPrevious(shopId: number, token: string): Promise<number | null> {
    const [a] = await this.db.query<(Attempt & RowDataPacket)[]>(
      `SELECT ${COLUMNS} ${FROM} WHERE o.trackingToken = ? AND o.shopId = ?`,
      [token, shopId],
    );
    if (!a) {
      const [paid] = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM \`order\` WHERE trackingToken = ? AND shopId = ? AND paymentStatus = 'paid'
            AND status <> 'cancelled' AND onlinePaidAt > NOW(3) - INTERVAL 1 HOUR`,
        [token, shopId],
      );
      return (paid?.id as number | undefined) ?? null;
    }
    if (a.status === 'cancelled') {
      await this.db.execute(
        `UPDATE unpaidorder SET replacedAt = COALESCE(replacedAt, NOW(3)) WHERE orderId = ?`,
        [a.id],
      );
      return null;
    }
    try {
      return (await this.end(a, true)) === 'paid' ? a.id : null;
    } catch (err) {
      // The new checkout goes on; the old one keeps its hold until the sweep has an answer.
      logger.warn('previous unpaid checkout could not be finished', {
        orderId: a.id,
        shopId,
        error: err instanceof Error ? err.name : 'non-error',
      });
      return null;
    }
  }

  // The shopper asks for the payment page again. Too little of its half hour left to pay in
  // peace: it is finished here, and they start a new one with a full half hour.
  async nearlyOver(orderId: number): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT orderId FROM unpaidorder WHERE orderId = ? AND holdUntil < NOW(3) + INTERVAL ${LAST_MINUTES} MINUTE`,
      [orderId],
    );
    return rows.length > 0;
  }

  // Asks; a payment is applied on the spot. Null = no clear answer.
  private async look(
    a: Attempt,
    stamp = true,
  ): Promise<CheckoutSessionOutcome['status'] | null> {
    if (stamp)
      await this.db.execute(
        `UPDATE unpaidorder SET lastCheckedAt = NOW(3) WHERE orderId = ?`,
        [a.id],
      );
    if (!a.sessionId || !a.gateway) return null;
    let outcome: CheckoutSessionOutcome | null;
    try {
      const provider = this.registry.get(a.gateway);
      if (!provider.retrieveSessionOutcome) return null;
      outcome = await provider.retrieveSessionOutcome(
        a.sessionId,
        await this.settings.resolveCredentials(a.shopId, a.gateway),
        { collect: !Number(a.replaced) },
      );
    } catch (err) {
      logger.warn('payment company did not answer', {
        orderId: a.id,
        shopId: a.shopId,
        gateway: a.gateway,
        error: err instanceof Error ? err.name : 'non-error',
      });
      return null;
    }
    if (outcome?.status === 'paid') await this.apply(a, outcome);
    return outcome?.status ?? null;
  }

  private async apply(
    a: Attempt,
    outcome: Extract<CheckoutSessionOutcome, { status: 'paid' }>,
  ): Promise<void> {
    const nomod =
      a.gateway === 'nomod' && (await this.nomodRows.findByCheckoutId(a.sessionId!));
    if (nomod) return this.nomod.applyPaid(nomod);
    await this.payments.applyWebhookResult(a.gateway!, a.gateway!, {
      providerReference: `reconciled:${a.sessionId}`,
      orderId: a.id,
      status: 'paid',
      chargeReference: outcome.chargeReference,
      advanceOrderStatus: 'confirmed',
    });
  }

  // Ask, close the page, give everything back. In that order.
  private async end(
    a: Attempt,
    replaced = false,
  ): Promise<'paid' | 'released' | 'waiting'> {
    const release = async (settled: boolean) =>
      (await this.orders.releaseUnpaid(a.shopId, a.id, a.sessionId, {
        settled,
        replaced,
      }))
        ? ('released' as const)
        : ('waiting' as const);
    // It never got a payment page.
    if (!a.sessionId) return release(true);
    const outcome = await this.look(a);
    if (outcome === 'paid') return 'paid';
    if (outcome === 'expired') return release(true);
    if (outcome === 'unpaid') {
      const provider = this.registry.get(a.gateway!);
      if (!provider.closeSession) return release(false);
      try {
        const credentials = await this.settings.resolveCredentials(
          a.shopId,
          a.gateway!,
        );
        if (await provider.closeSession(a.sessionId, credentials))
          return release(true);
        // Refused: somebody may have paid a second ago.
        const again = await this.look(a);
        if (again === 'paid') return 'paid';
        if (again === 'expired') return release(true);
      } catch (err) {
        logger.warn('payment page could not be closed', {
          orderId: a.id,
          shopId: a.shopId,
          gateway: a.gateway,
          error: err instanceof Error ? err.name : 'non-error',
        });
      }
    }
    // No answer for a whole day: the shop gets its stock back. A payment that still turns
    // up brings the order back.
    return Number(a.old) ? release(false) : 'waiting';
  }

  private async settle(a: Attempt): Promise<void> {
    await this.db.execute(
      `UPDATE unpaidorder SET settledAt = NOW(3) WHERE orderId = ? AND settledAt IS NULL`,
      [a.id],
    );
  }
}
