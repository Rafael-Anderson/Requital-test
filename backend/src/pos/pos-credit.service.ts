import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { GiftcardRow, PospaymentRow, PostabRow } from '../db/types';
import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { StoreCreditService } from '../store-credit/store-credit.service';
import { PosAccessService } from './pos-access.service';
import { posProblem } from './pos-tabs.service';
import type { PosWay } from './pos.dto';

type Card = GiftcardRow & RowDataPacket;

const spendKey = (paymentId: number) => `pos-${paymentId}`;
const isOff = (card: GiftcardRow) =>
  !['active', 'redeemed'].includes(card.status) ||
  (card.expiresAt !== null && card.expiresAt < new Date());

// Gift cards and store credit as payment at the till. They are the shop's normal ones: the
// balance goes down in the same transaction that records the payment, so two tills can
// never use the same money twice, and the finished order carries them exactly like an order
// from the website. That is why refunds and cancelled orders need nothing special.
@Injectable()
export class PosCreditService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly giftCards: GiftCardsService,
    private readonly storeCredit: StoreCreditService,
  ) {}

  // What the pay screen may offer for this bill, on top of money.
  async ways(ctx: TenantContext, key: string) {
    const tab = await this.access.tab(ctx, key);
    const [[shop], minor] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT s.practiceOfShopId, (SELECT g.code FROM giftcard g WHERE g.shopId = s.id AND g.status = 'active' ORDER BY g.id LIMIT 1) AS code
           FROM shop s WHERE s.id = ?`,
        [ctx.shopId],
      ),
      tab.customerId && ctx.role !== 'waiter'
        ? this.storeCredit.balanceMinor(
            ctx.shopId,
            tab.customerId,
            tab.currency,
          )
        : 0,
    ]);
    return {
      giftCard: shop.code !== null,
      // Something to try in practice mode. A real code never leaves the server this way.
      example: shop.practiceOfShopId ? (shop.code as string | null) : null,
      storeCredit: minor > 0 ? money(minor, tab.currency) : null,
    };
  }

  // The code travels in the body: a code in an address ends up in logs.
  async giftCard(ctx: TenantContext, code: string) {
    await this.access.assertOn(ctx.shopId);
    const found = await this.byCode(ctx.shopId, code);
    return {
      last4: found.code.slice(-4),
      balance: String(Number(found.remainingBalance)),
      currency: found.currency,
      expiresAt: found.expiresAt,
    };
  }

  // Before the payment's transaction: which card is meant.
  async cardFor(shopId: number, method: PosWay, code?: string) {
    return method === 'gift_card' ? this.byCode(shopId, code ?? '') : null;
  }

  // Inside the payment's transaction, BEFORE the payment is written: that row points at the
  // card, which would share-lock it, and two tills asking for more would then block each
  // other. This way the second one simply waits.
  async takeCard(
    conn: PoolConnection,
    ctx: TenantContext,
    card: Card,
    minor: number,
    currency: string,
  ) {
    const [rows] = await conn.query<Card[]>(
      `SELECT * FROM giftcard WHERE id = ? AND shopId = ? FOR UPDATE`,
      [card.id, ctx.shopId],
    );
    if (!rows[0] || isOff(rows[0])) throw notUsable();
    if (rows[0].currency !== currency)
      throw new BadRequestException(`This gift card is in ${rows[0].currency}`);
    const have = toMinorUnits(Number(rows[0].remainingBalance), currency);
    if (have < minor)
      throw posProblem(
        'pos_card_low',
        `There is ${money(have, currency)} ${currency} left on this gift card.`,
      );
    await this.giftCards.draw(conn, card.id, Number(money(minor, currency)));
  }

  // Inside the payment's transaction, after the payment is written: its id is the key.
  async takeCredit(
    conn: PoolConnection,
    ctx: TenantContext,
    tab: PostabRow,
    paymentId: number,
    minor: number,
    currency: string,
  ) {
    if (ctx.role === 'waiter')
      throw new ForbiddenException('Ask the till to use store credit');
    if (!tab.customerId)
      throw new BadRequestException('Add the customer to the bill first');
    try {
      await this.storeCredit.spend(
        conn,
        ctx.shopId,
        tab.customerId,
        null,
        currency,
        minor,
        spendKey(paymentId),
      );
    } catch (err) {
      // Used on another bill a moment ago. That message is written for the customer.
      if (err instanceof ConflictException)
        throw posProblem(
          'pos_credit_low',
          'There is not enough store credit left. It may have just been used on another bill.',
        );
      throw err;
    }
  }

  // The payment is taken off the bill: the balance is there again.
  async putBack(
    conn: PoolConnection,
    ctx: TenantContext,
    payment: PospaymentRow,
  ) {
    if (payment.method === 'gift_card' && payment.giftCardId)
      await this.giftCards.creditRefund(
        conn,
        payment.giftCardId,
        Number(payment.amount),
      );
    if (payment.method === 'store_credit')
      await this.storeCredit.undoSpend(
        conn,
        ctx.shopId,
        spendKey(payment.id),
        ctx.userId,
        'Taken off a bill at the till',
      );
  }

  // Inside the transaction that makes the order.
  async toOrder(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
    payments: PospaymentRow[],
  ) {
    const gift = payments.find((p) => p.method === 'gift_card');
    const credit = payments.find((p) => p.method === 'store_credit');
    if (!gift && !credit) return;
    await conn.query(
      `UPDATE \`order\` SET giftCardId = ?, giftCardCode = (SELECT code FROM giftcard WHERE id = ?), giftCardAmount = ?, storeCreditAmount = ?
        WHERE id = ? AND shopId = ? AND awaitingPayment = 0`,
      [
        gift?.giftCardId ?? null,
        gift?.giftCardId ?? null,
        gift?.amount ?? null,
        credit?.amount ?? null,
        orderId,
        shopId,
      ],
    );
    if (gift?.giftCardId)
      await this.giftCards.recordRedemption(
        conn,
        gift.giftCardId,
        Number(gift.amount),
        orderId,
      );
    if (credit)
      await this.storeCredit.attachSpend(
        conn,
        shopId,
        spendKey(credit.id),
        orderId,
      );
  }

  private async byCode(shopId: number, code: string): Promise<Card> {
    const found = await this.giftCards.validateCode(shopId, code);
    if (!found.valid) {
      if (found.reason === 'no_balance')
        throw posProblem('pos_card_low', 'This gift card is empty.');
      throw notUsable();
    }
    return (await this.giftCards.resolveById(
      shopId,
      found.giftCardId!,
    )) as Card;
  }
}

const notUsable = () =>
  posProblem(
    'pos_card_wrong',
    'This gift card cannot be used. Check the code.',
  );
const money = (minor: number, currency: string) =>
  String(roundMoney(minor / toMinorUnits(1, currency), currency));
