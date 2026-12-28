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
import { isLockConflict } from '../database/mysql-errors';
import { JobsService } from '../jobs/jobs.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { languageOfRequest, say } from '../common/shopper-text';
import { normalizePhoneToE164 } from '../common/phone';
import { storefrontUrl } from '../common/storefront-url';
import {
  generateOpaqueToken,
  hashToken,
  LEGACY_TRACKING_TOKEN_LENGTH,
  TRACKING_TOKEN_SHAPE,
} from '../common/token-hash';
import { renderCustomerLinkEmail } from '../customer-auth/customer-link-email';
import type { CustomerContext } from '../customer-auth/customer-context';
import type { ShopRow } from '../db/types';

const PURPOSE = 'order_claim';
const LINK_HOURS = 24;
// Per account: one link a minute, five an hour. Per address: five a day, however
// many accounts ask, so nobody's inbox can be flooded from here.
const MAX_PER_HOUR = 5;
const MAX_PER_ADDRESS_PER_DAY = 5;
const MAX_ATTEMPTS = 3;
const NOT_FOUND =
  'We could not find an order to add. Check the code, and that the order has the same phone number as your account';

const marks = (n: number) => Array(n).fill('?').join(', ');

// Adds earlier guest orders to a signed-in account, only after the person proved
// they are theirs: with the order's own tracking code, or with a link sent to the
// email address on the order. Orders that belong to another ACCOUNT are never moved.
@Injectable()
export class OrderClaimService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobs: JobsService,
    private readonly auditLog: AuditLogService,
  ) {}

  // The tracking page may be shared with the person who receives a gift, so the
  // code alone is not enough: the order must carry this account's phone number.
  // Every refusal reads the same.
  async claimByTrackingCode(ctx: CustomerContext, code: string) {
    const token = code.trim();
    const refused = () => new NotFoundException(NOT_FOUND);
    if (
      !TRACKING_TOKEN_SHAPE.test(token) ||
      token.length === LEGACY_TRACKING_TOKEN_LENGTH
    ) {
      throw refused();
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.customerId, o.customerPhone, me.phone AS myPhone, s.countryCode
         FROM \`order\` o
         JOIN customer me ON me.id = ? AND me.shopId = o.shopId
         JOIN shop s ON s.id = o.shopId
        WHERE o.awaitingPayment = 0 AND o.trackingToken = ? AND o.shopId = ?`,
      [ctx.customerId, token, ctx.shopId],
    );
    const order = rows[0];
    if (!order) throw refused();
    if (order.customerId === ctx.customerId) return { added: 0 };
    const country = order.countryCode as string | null;
    const phone = normalizePhoneToE164(String(order.customerPhone), country);
    if (!phone || phone !== normalizePhoneToE164(String(order.myPhone), country)) {
      throw refused();
    }
    const added = await this.move(ctx, [order.id as number], 'tracking_code');
    if (added === 0) throw refused();
    return { added };
  }

  // Always the same answer: it never says whether the address has orders here.
  async requestLink(ctx: CustomerContext, rawEmail: string) {
    const answer = { success: true as const };
    const email = rawEmail.trim();
    const now = Date.now();
    const shop = await this.shop(ctx.shopId);
    const [recent] = await this.db.query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(t.customerId = ? AND t.createdAt > ?), 0) AS lastMinute,
              COALESCE(SUM(t.customerId = ? AND t.createdAt > ?), 0) AS lastHour,
              COALESCE(SUM(t.targetEmail = ?), 0) AS sameAddress
         FROM customerauthtoken t
         JOIN customer c ON c.id = t.customerId AND c.shopId = ?
        WHERE t.purpose = '${PURPOSE}' AND t.createdAt > ? AND (t.customerId = ? OR t.targetEmail = ?)`,
      [
        ctx.customerId,
        new Date(now - 60_000),
        ctx.customerId,
        new Date(now - 3_600_000),
        email,
        ctx.shopId,
        new Date(now - 24 * 3_600_000),
        ctx.customerId,
        email,
      ],
    );
    if (
      Number(recent.lastMinute) > 0 ||
      Number(recent.lastHour) >= MAX_PER_HOUR ||
      Number(recent.sameAddress) >= MAX_PER_ADDRESS_PER_DAY
    ) {
      return answer;
    }
    // Recorded whether or not anything is sent, so the limits hold either way.
    const raw = generateOpaqueToken();
    const inserted = await this.db.execute(
      `INSERT INTO customerauthtoken (customerId, purpose, tokenHash, expiresAt, targetEmail) VALUES (?, ?, ?, ?, ?)`,
      [
        ctx.customerId,
        PURPOSE,
        hashToken(raw),
        new Date(now + LINK_HOURS * 3_600_000),
        email,
      ],
    );
    const orders = await this.guestOrdersFor(ctx.shopId, email);
    if (orders.length === 0) return answer;
    // Greets the person on the order: the name on the account is whatever the
    // asker typed, and does not belong in someone else's inbox.
    const [named] = await this.db.query<RowDataPacket[]>(
      `SELECT customerName FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
      [orders[orders.length - 1], ctx.shopId],
    );
    await this.sendLink(
      shop,
      ctx.customerId,
      String(named?.customerName ?? ''),
      email,
      raw,
      inserted.insertId,
    );
    return answer;
  }

  // Needs BOTH the link and the session of the account that asked for it. Someone
  // else's request, opened by the real owner of the inbox, adds nothing anywhere.
  async confirmLink(ctx: CustomerContext, raw: string) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, targetEmail, expiresAt, usedAt FROM customerauthtoken
        WHERE tokenHash = ? AND purpose = '${PURPOSE}' AND customerId = ?`,
      [hashToken(raw), ctx.customerId],
    );
    const link = rows[0];
    if (!link?.targetEmail || (link.expiresAt as Date) < new Date() || link.usedAt) {
      throw new BadRequestException(
        'This link has expired, was already used, or was asked for from another account',
      );
    }
    const orders = await this.guestOrdersFor(ctx.shopId, link.targetEmail as string);
    const claimed = await this.db.execute(
      `UPDATE customerauthtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
      [new Date(), link.id],
    );
    if (claimed.affectedRows === 0) {
      throw new BadRequestException(
        'This link has expired, was already used, or was asked for from another account',
      );
    }
    try {
      return { added: await this.move(ctx, orders, 'email_link') };
    } catch (error) {
      // Nothing moved: the link stays usable.
      await this.db.execute(
        `UPDATE customerauthtoken SET usedAt = NULL WHERE id = ?`,
        [link.id],
      );
      throw error;
    }
  }

  private async guestOrdersFor(shopId: number, email: string): Promise<number[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id FROM \`order\` o
         JOIN customer c ON c.id = o.customerId AND c.shopId = o.shopId
        WHERE o.awaitingPayment = 0 AND o.shopId = ? AND o.customerEmail = ? AND c.passwordHash IS NULL
        ORDER BY o.id`,
      [shopId, email],
    );
    return rows.map((r) => r.id as number);
  }

  // The orders, and what belongs to exactly those orders. Order and customer locks
  // can meet a cancel or a merge the other way round, so a deadlock is retried.
  private async move(
    ctx: CustomerContext,
    orderIds: number[],
    proof: 'tracking_code' | 'email_link',
  ): Promise<number> {
    if (orderIds.length === 0) return 0;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const added = await this.db.transaction((conn) =>
          this.moveTx(conn, ctx, orderIds),
        );
        if (added > 0) {
          await this.auditLog.log(
            {
              shopId: ctx.shopId,
              actorUserId: null,
              actorLabel: 'customer (self-service)',
            },
            {
              action: 'customer.orders_added',
              entityType: 'customer',
              entityId: ctx.customerId,
              metadata: { orders: added, proof },
            },
          );
        }
        return added;
      } catch (error) {
        if (!isLockConflict(error)) throw error;
        if (attempt === MAX_ATTEMPTS) {
          throw new ConflictException('Please try again in a moment');
        }
      }
    }
  }

  private async moveTx(
    conn: PoolConnection,
    ctx: CustomerContext,
    orderIds: number[],
  ): Promise<number> {
    const { shopId, customerId: me } = ctx;
    const [owners] = await conn.query<RowDataPacket[]>(
      `SELECT DISTINCT customerId AS id FROM \`order\` WHERE id IN (${marks(orderIds.length)}) AND shopId = ? AND customerId IS NOT NULL`,
      [...orderIds, shopId],
    );
    const ids = [...new Set([me, ...owners.map((o) => o.id as number)])].sort(
      (a, b) => a - b,
    );
    const [people] = await conn.query<RowDataPacket[]>(
      `SELECT id, passwordHash IS NOT NULL AS hasAccount FROM customer
        WHERE id IN (${marks(ids.length)}) AND shopId = ? ORDER BY id FOR UPDATE`,
      [...ids, shopId],
    );
    if (!people.some((p) => p.id === me && p.hasAccount)) return 0;
    const guests = people.filter((p) => !p.hasAccount).map((p) => p.id as number);

    let added = 0;
    for (const guest of guests) {
      const [mine] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM \`order\` WHERE id IN (${marks(orderIds.length)}) AND shopId = ? AND customerId = ? ORDER BY id FOR UPDATE`,
        [...orderIds, shopId, guest],
      );
      const moving = mine.map((o) => o.id as number);
      if (moving.length === 0) continue;
      const list = marks(moving.length);
      const [moved] = await conn.query<ResultSetHeader>(
        `UPDATE \`order\` SET customerId = ? WHERE id IN (${list}) AND shopId = ? AND customerId = ?`,
        [me, ...moving, shopId, guest],
      );
      await conn.query(
        `UPDATE discountredemption SET customerId = ? WHERE orderId IN (${list}) AND customerId = ?`,
        [me, ...moving, guest],
      );
      await conn.query(
        `UPDATE draftorder SET customerId = ? WHERE convertedOrderId IN (${list}) AND shopId = ? AND customerId = ?`,
        [me, ...moving, shopId, guest],
      );
      await conn.query(
        `UPDATE giftcard SET purchasedByCustomerId = ? WHERE purchaseOrderId IN (${list}) AND shopId = ? AND purchasedByCustomerId = ?`,
        [me, ...moving, shopId, guest],
      );
      await this.moveBalances(conn, shopId, guest, me);
      added += moved.affectedRows;
    }
    return added;
  }

  // Store credit and points follow only when nothing is left to prove: every order
  // of the guest record has moved here, and every entry came from one of them. A
  // balance that is partly somebody else's, or was given by hand, stays where it is
  // for the shop to decide (merge the two customers).
  private async moveBalances(
    conn: PoolConnection,
    shopId: number,
    guest: number,
    me: number,
  ) {
    const [left] = await conn.query<RowDataPacket[]>(
      `SELECT 1 FROM \`order\` WHERE customerId = ? AND shopId = ? LIMIT 1`,
      [guest, shopId],
    );
    if (left.length > 0) return;
    for (const table of ['storecreditentry', 'loyaltyentry']) {
      const [other] = await conn.query<RowDataPacket[]>(
        `SELECT 1 FROM ${table} e
           LEFT JOIN orderreturn r ON r.id = e.returnId
           LEFT JOIN \`order\` o ON o.id = COALESCE(e.orderId, r.orderId)
          WHERE e.customerId = ? AND e.shopId = ?
            AND (o.customerId IS NULL OR o.customerId <> ?) LIMIT 1`,
        [guest, shopId, me],
      );
      if (other.length > 0) return;
    }
    for (const table of ['storecreditentry', 'loyaltyentry']) {
      await conn.query(
        `UPDATE ${table} SET customerId = ? WHERE customerId = ? AND shopId = ?`,
        [me, guest, shopId],
      );
    }
  }

  private async sendLink(
    shop: ShopRow,
    customerId: number,
    greetingName: string,
    email: string,
    raw: string,
    tokenId: number,
  ) {
    const lang = languageOfRequest(shop);
    const t = say(lang);
    const hours = LINK_HOURS;
    const link = storefrontUrl(shop, `/account/add-orders?token=${raw}`, lang);
    const name = shop.displayName ?? shop.name;
    const subject = t('Add your earlier orders to your account');
    await this.jobs.enqueue(
      shop.id,
      'send_email',
      {
        to: email,
        subject,
        bodyText: `${subject}: ${link}\n${t('This link expires in {hours} hours.', { hours })}`,
        html: renderCustomerLinkEmail({
          greetingName,
          shopDisplayName: name,
          lang,
          intro: t(
            'Someone signed in to a {shop} account asked to add the orders placed with this email address. If it was you, open the link on the same device. This link expires in {hours} hours.',
            { shop: name, hours },
          ),
          buttonLabel: t('Add my orders'),
          link,
          ignoreNote: t(
            "If you didn't ask for this, ignore this email. Nothing will change.",
          ),
        }),
        fromName: name,
      },
      `customer-order-claim:${customerId}:${tokenId}`,
      { sensitive: true },
    );
  }

  private async shop(shopId: number): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!rows[0]) throw new NotFoundException('Shop not found');
    return rows[0];
  }
}
