import { languageFor, layOut, say, withoutMarks } from '../common/shopper-text';
import { shopNameIn } from '../translations/shop-name';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { requestLanguage } from '../common/request-language';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import { trimDecimal } from '../database/decimal.util';
import type { AbandonedcartRow } from '../db/types';
import { JobsService } from '../jobs/jobs.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { generateOpaqueToken, hashToken } from '../common/token-hash';
import { escapeHtml } from '../common/email';
import { formatMoney } from '../common/money-format';
import type { TenantContext } from '../common/tenant-context';
import { CaptureAbandonedCartDto } from './dto/capture-abandoned-cart.dto';
import { storefrontUrl } from '../common/storefront-url';
import { normalizePhoneToE164 } from '../common/phone';

// A shopper who was reminded once and comes back much later starts again.
const NEW_EPISODE_MS = 7 * 24 * 3600 * 1000;
// How long the link still brings back what the buyer typed, not only the cart.
const DETAILS_DAYS = 30;

export interface CartItemSnapshot {
  productId: number;
  variantId?: number;
  name: string;
  variantLabel?: string;
  price: number;
  quantity: number;
  thumbnail: string;
  // Saved by the server for an unpaid order; the storefront's own snapshot has neither.
  isGiftCard?: boolean;
  note?: string;
}

@Injectable()
export class AbandonedCartsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobsService: JobsService,
    private readonly schedulerService: SchedulerService,
    private readonly features: FeaturesService,
  ) {}

  // UnpaidOrdersService asks the payment company once more before anybody is reminded.
  // Registered instead of injected: payments already depends on this service.
  private settleBeforeReminder: (orderId: number) => Promise<unknown> = () =>
    Promise.resolve();
  onBeforeReminder(fn: (orderId: number) => Promise<unknown>) {
    this.settleBeforeReminder = fn;
  }

  // Called by the storefront checkout page once name and phone are both filled in. The
  // answer says nothing about the row: anybody can post anybody's phone number, and the
  // row's token opens a cart.
  async capture(shopId: number, dto: CaptureAbandonedCartDto) {
    await this.db.transaction((conn) =>
      this.save(conn, shopId, {
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        customerEmail: dto.customerEmail ?? null,
        outletId: dto.outletId ?? null,
        items: dto.cartItems,
      }),
    );
    return { captured: true };
  }

  // One row per phone number and shop. A still-open episode only gets its snapshot
  // refreshed, so coming back to checkout never causes a second reminder; a row left
  // from an episode that ended in an order starts afresh, with a new link.
  //
  // `unpaidOrderId`: the shopper was sent to pay for this cart (createOrder's own
  // transaction).
  async save(
    conn: PoolConnection,
    shopId: number,
    cart: {
      customerName: string;
      customerPhone: string;
      customerEmail: string | null;
      outletId: number | null;
      items: CartItemSnapshot[];
      unpaidOrderId?: number;
    },
  ) {
    const now = new Date();
    const items = JSON.stringify(cart.items);
    const value = cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const [res] = await conn.query(
      `INSERT INTO abandonedcart (shopId, outletId, customerName, customerPhone, customerEmail, cartItems, cartValue, recoverToken, updatedAt, language)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
      [
        shopId,
        cart.outletId,
        cart.customerName,
        cart.customerPhone,
        cart.customerEmail,
        items,
        value,
        generateOpaqueToken(),
        now,
        requestLanguage(),
      ],
    );
    const id = (res as { insertId: number }).insertId;
    const [rows] = await conn.query<(AbandonedcartRow & RowDataPacket)[]>(
      `SELECT * FROM abandonedcart WHERE id = ? AND shopId = ? FOR UPDATE`,
      [id, shopId],
    );
    const old = rows[0];
    const paying = cart.unpaidOrderId !== undefined;
    const ended =
      old.recoveredOrderId !== null ||
      (paying &&
        old.recoveryEmailSentAt !== null &&
        now.getTime() - old.recoveryEmailSentAt.getTime() > NEW_EPISODE_MS);
    // Someone else's address on this phone number: the old link and the details of the
    // unpaid order behind it must not go there.
    const other =
      (old.customerEmail ?? '').toLowerCase() !==
      (cart.customerEmail ?? '').toLowerCase();
    await conn.query(
      `UPDATE abandonedcart
          SET customerName = ?, customerEmail = ?, outletId = ?, cartItems = ?, cartValue = ?, updatedAt = ?, language = ?
              ${ended ? ', capturedAt = ?, recoveryEmailSentAt = NULL, recoveredOrderId = NULL' : ''}
              ${ended || other ? ', recoverToken = ?, whatsappOpenedAt = NULL' : ''}
              ${paying ? ', unpaidOrderId = ?, unpaidAt = ?' : ended || other ? ', unpaidOrderId = NULL, unpaidAt = NULL' : ''}
        WHERE id = ?`,
      [
        cart.customerName,
        cart.customerEmail,
        cart.outletId ?? (ended ? null : old.outletId),
        items,
        value,
        now,
        requestLanguage(),
        ...(ended ? [now] : []),
        ...(ended || other ? [generateOpaqueToken()] : []),
        ...(paying ? [cart.unpaidOrderId, now] : []),
        id,
      ],
    );
  }

  // Public, token-authenticated (not the row's numeric id) — the storefront's
  // /cart/recover route calls this to bring a shopper's cart back. Spent once the cart
  // ended in an order.
  async resolveByToken(token: string) {
    const rows = await this.db.query<(AbandonedcartRow & RowDataPacket)[]>(
      `SELECT * FROM abandonedcart WHERE recoverToken = ?`,
      [token],
    );
    const cart = rows[0];
    if (!cart || cart.recoveredOrderId !== null) {
      throw new NotFoundException('This recovery link is no longer valid');
    }
    return {
      cartItems: cart.cartItems as unknown as CartItemSnapshot[],
      outletId: cart.outletId,
      details: await this.detailsOf(cart),
    };
  }

  // What the buyer typed about themselves, for a month. Never a word about somebody
  // else: with a separate receiver the address is the receiver's.
  private async detailsOf(cart: AbandonedcartRow) {
    if (!cart.unpaidOrderId) return null;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT customerName, customerPhone, customerEmail, customerAddress, regionId, area, orderType, deliveryNotes,
              receiverName IS NOT NULL OR isGift = 1 AS forSomeoneElse, dropoffLatitude, dropoffLongitude
         FROM \`order\` WHERE id = ? AND shopId = ? AND awaitingPayment = 1
          AND createdAt > NOW(3) - INTERVAL ${DETAILS_DAYS} DAY`,
      [cart.unpaidOrderId, cart.shopId],
    );
    const o = rows[0];
    if (!o) return null;
    const own = !Number(o.forSomeoneElse) && o.orderType === 'delivery';
    return {
      customerName: o.customerName as string,
      customerPhone: o.customerPhone as string,
      customerEmail: (o.customerEmail as string | null) ?? null,
      orderType: o.orderType as string | null,
      address: own
        ? {
            address: o.customerAddress as string,
            regionId: (o.regionId as number | null) ?? null,
            area: (o.area as string | null) ?? null,
            latitude:
              o.dropoffLatitude === null ? null : Number(o.dropoffLatitude),
            longitude:
              o.dropoffLongitude === null ? null : Number(o.dropoffLongitude),
            notes: (o.deliveryNotes as string | null) ?? null,
          }
        : null,
    };
  }

  // The open carts of one person, however they spelled their number: by phone, by email
  // or as the signed-in customer. Read BEFORE the order's transaction.
  async openCartsOf(
    shopId: number,
    who: { phone: string; email?: string | null; customerId?: number | null },
  ): Promise<number[]> {
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT countryCode FROM shop WHERE id = ?`,
      [shopId],
    );
    const country = shop?.countryCode as string | null | undefined;
    const phone = normalizePhoneToE164(who.phone, country);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ac.id, ac.customerPhone,
              (ac.customerPhone = ? OR (? <> '' AND ac.customerEmail = ?) OR (? IS NOT NULL AND o.customerId = ?)) AS sure
         FROM abandonedcart ac
         LEFT JOIN \`order\` o ON o.id = ac.unpaidOrderId AND o.shopId = ac.shopId
        WHERE ac.shopId = ? AND ac.recoveredOrderId IS NULL
          AND (ac.customerPhone = ? OR (? <> '' AND ac.customerEmail = ?) OR (? IS NOT NULL AND o.customerId = ?)
               OR REGEXP_REPLACE(ac.customerPhone, '[^0-9]', '') LIKE ?)`,
      [
        who.phone,
        who.email ?? '',
        who.email ?? '',
        who.customerId ?? null,
        who.customerId ?? null,
        shopId,
        who.phone,
        who.email ?? '',
        who.email ?? '',
        who.customerId ?? null,
        who.customerId ?? null,
        phone ? `%${phone.slice(-7)}` : 'none',
      ],
    );
    return rows
      .filter(
        (r) =>
          Number(r.sure) === 1 ||
          (phone !== null &&
            normalizePhoneToE164(r.customerPhone as string, country) === phone),
      )
      .map((r) => r.id as number)
      .sort((a, b) => a - b);
  }

  // Inside the transaction that makes the order real: placed to pay at the door, or paid.
  // Compare-and-swap, so it and the reminder's own claim cannot both win.
  async markRecovered(
    conn: PoolConnection,
    shopId: number,
    customerPhone: string,
    orderId: number,
    cartIds: number[] = [],
  ) {
    await conn.query(
      `UPDATE abandonedcart SET recoveredOrderId = ?, updatedAt = ? WHERE shopId = ? AND customerPhone = ? AND recoveredOrderId IS NULL`,
      [orderId, new Date(), shopId, customerPhone],
    );
    if (cartIds.length)
      await conn.query(
        `UPDATE abandonedcart SET recoveredOrderId = ?, updatedAt = ?
          WHERE shopId = ? AND id IN (${cartIds.map(() => '?').join(', ')}) AND recoveredOrderId IS NULL`,
        [orderId, new Date(), shopId, ...cartIds],
      );
  }

  async findAllForShop(ctx: TenantContext) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ac.id, ac.customerName, ac.customerPhone, ac.customerEmail, ac.cartItems, ac.cartValue, ac.capturedAt,
              ac.recoveryEmailSentAt, ac.whatsappOpenedAt, ac.recoveredOrderId, ac.unpaidAt,
              o.shopOrderNumber AS recoveredOrderNumber, s.currency,
              u.paymentMethod AS unpaidMethod, u.total AS unpaidTotal, u.currency AS unpaidCurrency, u.status AS unpaidStatus
       FROM abandonedcart ac
       JOIN shop s ON s.id = ac.shopId
       LEFT JOIN \`order\` o ON o.id = ac.recoveredOrderId AND o.shopId = ac.shopId
       LEFT JOIN \`order\` u ON u.id = ac.unpaidOrderId AND u.shopId = ac.shopId
       WHERE ac.shopId = ? ORDER BY GREATEST(ac.capturedAt, COALESCE(ac.unpaidAt, ac.capturedAt)) DESC`,
      [ctx.shopId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      customerName: r.customerName as string,
      customerPhone: r.customerPhone as string,
      customerEmail: r.customerEmail as string | null,
      items: (r.cartItems as CartItemSnapshot[]).map((i) => ({
        name: i.name,
        variantLabel: i.variantLabel ?? null,
        quantity: i.quantity,
      })),
      cartValue: trimDecimal(r.cartValue as string),
      currency: r.currency as string,
      capturedAt: r.capturedAt as Date,
      recoveryEmailSentAt: r.recoveryEmailSentAt as Date | null,
      whatsappOpenedAt: r.whatsappOpenedAt as Date | null,
      recoveredOrderId: r.recoveredOrderId as number | null,
      // What the merchant sees as the order's number.
      recoveredOrderNumber: (r.recoveredOrderNumber as number | null) ?? null,
      // Went to pay online and did not finish. `open`: the payment page may still be
      // open, so nobody should write to them yet.
      unpaid: r.unpaidMethod
        ? {
            method: r.unpaidMethod as string,
            total: trimDecimal(r.unpaidTotal as string),
            currency: r.unpaidCurrency as string,
            at: r.unpaidAt as Date,
            open:
              r.recoveredOrderId === null && r.unpaidStatus === 'pending',
          }
        : null,
    }));
  }

  // "Send on WhatsApp": staff send it themselves from their own WhatsApp. Everything is
  // checked now, not when the page was opened.
  async whatsappMessage(ctx: TenantContext, id: number) {
    const read = async () =>
      (
        await this.db.query<(AbandonedcartRow & RowDataPacket)[]>(
          `SELECT * FROM abandonedcart WHERE id = ? AND shopId = ?`,
          [id, ctx.shopId],
        )
      )[0];
    let cart = await read();
    if (!cart) throw new NotFoundException('Cart not found');
    if (cart.recoveredOrderId === null && cart.unpaidOrderId) {
      if (await this.payingNow(cart.unpaidOrderId))
        throw new ConflictException(
          'They may still be paying. Try again in half an hour.',
        );
      await this.settleBeforeReminder(cart.unpaidOrderId);
      cart = (await read()) ?? cart;
    }
    if (cart.recoveredOrderId !== null || (await this.orderedSince(cart)))
      throw new ConflictException('This customer has already ordered.');
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT name, countryCode, subdomain, customDomain, customDomainStatus, domainType, arabicEnabled, arabicFirst
         FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const { t, shopName, link } = await this.wording(cart, shop);
    const message = `${t('Hi {name}, you left these in your cart at {shop}:', {
      name: cart.customerName,
      shop: shopName,
    })}
${(cart.cartItems as unknown as CartItemSnapshot[])
  .map(
    (i) =>
      `- ${i.quantity}x ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}`,
  )
  .join('\n')}

${t('Pick up where you left off')}: ${link}`;
    await this.db.execute(
      `UPDATE abandonedcart SET whatsappOpenedAt = NOW(3) WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    return {
      phone:
        normalizePhoneToE164(
          cart.customerPhone,
          shop.countryCode as string | null,
        ) ?? cart.customerPhone,
      message,
    };
  }

  private async payingNow(orderId: number): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE id = ? AND awaitingPayment = 1 AND status = 'pending'`,
      [orderId],
    );
    return rows.length > 0;
  }

  // A real order of the same person since this cart, on any device and paid any way: the
  // cart is done, and is marked so. The ten minutes cover a page that still saved the
  // cart just after its own order.
  private async orderedSince(cart: AbandonedcartRow): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.customerPhone, s.countryCode,
              (o.customerPhone = ? OR (? <> '' AND o.customerEmail = ?)
               OR o.customerId = (SELECT u.customerId FROM \`order\` u WHERE u.id = ? AND u.shopId = o.shopId)) AS sure
         FROM \`order\` o JOIN shop s ON s.id = o.shopId
        WHERE o.shopId = ? AND o.awaitingPayment = 0 AND o.status <> 'cancelled'
          AND o.createdAt > ? - INTERVAL 10 MINUTE`,
      [
        cart.customerPhone,
        cart.customerEmail ?? '',
        cart.customerEmail ?? '',
        cart.unpaidOrderId ?? null,
        cart.shopId,
        cart.capturedAt,
      ],
    );
    const same = rows.find((o) => {
      if (Number(o.sure) === 1) return true;
      const country = o.countryCode as string | null;
      const phone = normalizePhoneToE164(cart.customerPhone, country);
      return (
        phone !== null &&
        normalizePhoneToE164((o.customerPhone as string) ?? '', country) ===
          phone
      );
    });
    if (!same) return false;
    await this.db.execute(
      `UPDATE abandonedcart SET recoveredOrderId = ?, updatedAt = ? WHERE id = ? AND recoveredOrderId IS NULL`,
      [same.id as number, new Date(), cart.id],
    );
    return true;
  }

  // The customer's language, the shop's name in it and the link that brings the cart back.
  private async wording(cart: AbandonedcartRow, shop: RowDataPacket) {
    const lang = languageFor(shop, cart.language);
    return {
      lang,
      t: say(lang),
      shopName: await shopNameIn(
        (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
        cart.shopId,
        shop.name as string,
        lang,
      ),
      link: storefrontUrl(
        {
          subdomain: shop.subdomain as string,
          domainType: shop.domainType as string | null,
          customDomain: shop.customDomain as string | null,
          customDomainStatus: shop.customDomainStatus as string | null,
        },
        `/cart/recover?token=${cart.recoverToken}`,
        lang,
      ),
    };
  }

  // Wrapped in the cross-instance advisory lock (see SchedulerService) so
  // only one app instance runs the sweep per tick — sendDueForShop's own
  // per-cart CAS claim already made double-*sending* impossible, but
  // without this lock every instance would still redundantly query every
  // opted-in shop's abandoned carts on every tick.
  @Cron(CronExpression.EVERY_10_MINUTES)
  async sendDueRecoveryEmails() {
    await this.schedulerService.runLocked(
      'abandoned-cart-recovery-sweep',
      300,
      () => this.runSweep(),
    );
  }

  private async runSweep() {
    const ids = await this.features.enabledShopIds('abandoned_cart_recovery');
    if (ids.length === 0) return;
    const shops = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, subdomain, abandonedCartWindowMinutes FROM shop WHERE suspendedAt IS NULL AND id IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    for (const shop of shops) {
      await this.sendDueForShop(
        shop.id as number,
        shop.name as string,
        shop.subdomain as string,
        shop.abandonedCartWindowMinutes as number,
      );
    }
  }

  // Split out from the cron sweep so a test (or a future "send now" admin
  // action) can trigger one shop's pass directly — checks the opt-in toggle
  // itself (not just relying on the cron's pre-filter) so it's correct no
  // matter how it's called.
  async sendDueForShop(
    shopId: number,
    shopName: string,
    shopSlug: string,
    windowMinutes: number,
  ) {
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT name, subdomain, customDomain, customDomainStatus,
              domainType, currency, arabicEnabled, arabicFirst
         FROM shop WHERE id = ?`,
      [shopId],
    );
    if (
      !shopRows[0] ||
      !(await this.features.isEnabled(shopId, 'abandoned_cart_recovery'))
    )
      return 0;
    // Cart line prices are numbers from the storefront cart (an auto-discount
    // can leave 449.09999999999997); print them as money, not raw.
    const shopCurrency = shopRows[0].currency as string | null;

    const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
    const candidates = await this.db.query<(AbandonedcartRow & RowDataPacket)[]>(
      `SELECT ac.* FROM abandonedcart ac
        WHERE ac.shopId = ? AND ac.capturedAt <= ? AND ac.recoveryEmailSentAt IS NULL AND ac.recoveredOrderId IS NULL
          AND (ac.unpaidAt IS NULL OR ac.unpaidAt <= ?)
          AND NOT EXISTS (SELECT 1 FROM \`order\` o WHERE o.id = ac.unpaidOrderId AND o.awaitingPayment = 1 AND o.status = 'pending')`,
      // The waiting time runs from the last time they went to pay, and nobody is written
      // to while the payment page can still be open.
      [shopId, cutoff, cutoff],
    );

    let sent = 0;
    for (const cart of candidates) {
      if (!cart.customerEmail) continue; // nothing to send to — phone-only carts stay silently unrecovered by email
      if (cart.unpaidOrderId) await this.settleBeforeReminder(cart.unpaidOrderId);
      if (await this.orderedSince(cart)) continue;

      // Claim THIS row right before sending — the candidates list above was
      // read a moment ago and could already be stale (an order may have
      // completed, or another overlapping run may have claimed it, in the
      // interim). Only a successful claim (affectedRows 1) is allowed to send.
      const claimed = await this.db.execute(
        `UPDATE abandonedcart SET recoveryEmailSentAt = ?, updatedAt = ?
         WHERE id = ? AND recoveryEmailSentAt IS NULL AND recoveredOrderId IS NULL`,
        [new Date(), new Date(), cart.id],
      );
      if (claimed.affectedRows === 0) continue;

      const items = cart.cartItems as unknown as CartItemSnapshot[];
      const {
        lang,
        t,
        shopName: shop,
        link: recoverLink,
      } = await this.wording(cart, shopRows[0]);
      const bodyLines = [
        t('Hi {name}, you left these in your cart at {shop}:', {
          name: cart.customerName,
          shop,
        }),
        '',
        ...items.map(
          (i) =>
            `- ${i.quantity}x ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}: ${formatMoney(i.price, shopCurrency)}`,
        ),
        '',
        `${t('Pick up where you left off')}: ${recoverLink}`,
      ];
      const itemRows = items
        .map(
          (i) =>
            `<tr><td style="padding:6px 0;font-size:14px;color:#111111;">${i.quantity}&times; ${escapeHtml(i.name)}${i.variantLabel ? ` (${escapeHtml(i.variantLabel)})` : ''}</td><td style="padding:6px 0;font-size:14px;color:#111111;text-align:right;">${escapeHtml(formatMoney(i.price, shopCurrency))}</td></tr>`,
        )
        .join('');
      const cartHtml = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(cart.customerName) })}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">${t('You left these in your cart at {shop}:', { shop: escapeHtml(shop) })}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-top:1px solid #e5e5e5;border-bottom:1px solid #e5e5e5;">${itemRows}</table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${recoverLink}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${t('Resume checkout')}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">${t('Or copy this link into your browser:')}</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${recoverLink}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">${t('This email was sent by {shop} via Requital.', { shop: escapeHtml(shop) })}</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`);
      await this.jobsService.enqueue(
        shopId,
        'send_email',
        {
          to: cart.customerEmail,
          subject: withoutMarks(t('You left something at {shop}', { shop })),
          bodyText: bodyLines.join('\n'),
          html: cartHtml,
          fromName: shop,
        },
        `abandoned-cart-recovery-email:${cart.id}:${hashToken(cart.recoverToken)}`,
      );
      sent += 1;
    }
    return sent;
  }
}
