import { Injectable } from '@nestjs/common';
import { trimDecimal } from '../database/decimal.util';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import type { RowDataPacket } from 'mysql2/promise';
import { sendWhatsAppStub } from '../common/whatsapp';
import { isImportedOrderChannel } from '../channels/marketplace-channels';
import { normalizePhoneToE164 } from '../common/phone';
import { generateSurveyToken } from '../common/token-hash';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { escapeHtml } from '../common/email';
import { WhatsAppSettingsService } from '../whatsapp/whatsapp-settings.service';
import { WhatsAppOrderConfirmationService } from './whatsapp-order-confirmation.service';
import { MetaWhatsAppProvider } from '../whatsapp/providers/meta-whatsapp.provider';
import { buyerMaySeeDeliveryPhoto } from '../drivers/buyer-delivery-photo';
import { createLogger } from '../common/logging/logger';
import { JobsService } from '../jobs/jobs.service';
import { formatMoney } from '../common/money-format';
import { storefrontUrl } from '../common/storefront-url';
import type { ShopperLanguage } from '../common/request-language';
import { layOut, say, withoutMarks } from '../common/shopper-text';
import {
  orderMovedSubject,
  renderOrderConfirmationHtml,
  renderOrderConfirmationText,
  renderOrderMovedHtml,
  renderOrderMovedText,
  renderPeopleBlockHtml,
  renderPeopleBlockText,
  renderTrackBlockHtml,
  renderTrackBlockText,
} from './order-email';
import {
  formatDateKey,
  loadDeliveryPhotoLinks,
  loadOrderEmailData,
  loadOrderLanguage,
  loadOrderReceiver,
  loadTrackUrl,
} from './order-email-data';

const logger = createLogger('OrderNotifications');

// Same env-driven storefront base URL every other customer-facing email
// link uses — see e.g. customer-auth.service.ts's reset-password link.

interface NotifiableOrder {
  id: number;
  // What the customer sees. `id` is still used for the job idempotency keys and
  // every lookup in this file - only the rendered "#N" changes.
  shopOrderNumber: number;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string;
  orderType: string | null;
  total: string;
  // The order's own captured currency (A1), not the shop's current setting:
  // a notification about a past order has to state what that order was
  // actually priced in.
  currency: string;
  outletId: number;
}

// Customer-facing order notifications, email and WhatsApp — independent
// channels, gated by separate shop toggles, one failing must never block
// the other or the order operation these are called from.
//
// TOGGLE-SEMANTICS FINDING (WhatsApp extension): Business Settings has two
// WhatsApp toggles — "Allow WhatsApp Notifications" (shop.notifyWhatsapp)
// and "Notify Customers via WhatsApp" (shop.notifyCustomersWhatsapp). They
// are NOT duplicates. shop.notifyWhatsapp sits next to
// whatsappCountryCode/whatsappNumber — the shop's OWN WhatsApp contact
// number, confirmed elsewhere in the schema (see bio-link social-platform
// resolution) to be the merchant's own "chat with us" contact link, not a
// notification-sending concern at all. notifyCustomersWhatsapp is the only
// one whose name and label unambiguously say "notify customers" — that's
// the toggle gating everything below. notifyWhatsapp is left untouched by
// this feature; whatever it's meant to eventually control (most likely
// showing/enabling the shop's own WhatsApp contact channel) is out of scope
// here, and it was exactly as dead before this change as notifyEmail was
// before #12 — not a duplicate, just a second still-unwired setting.
//
// Email is queued via JobsService (Phase 5) — the send_email job handler
// resolves to the real Resend provider when RESEND_API_KEY is configured
// (platform-level, see the "Real email delivery" report), otherwise the
// stub, with real delivery failures retried by the queue instead of being
// swallowed inline. WhatsApp stays synchronous: calls the real Meta Cloud
// API provider when a shop has configured credentials
// (WhatsAppSettingsService), otherwise falls back to sendWhatsAppStub —
// never fails order creation/status updates either way.
@Injectable()
export class OrderNotificationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly whatsAppSettingsService: WhatsAppSettingsService,
    private readonly metaWhatsAppProvider: MetaWhatsAppProvider,
    private readonly jobsService: JobsService,
    private readonly features: FeaturesService,
    private readonly waConfirmation: WhatsAppOrderConfirmationService,
  ) {}

  // A marketplace (Deliveroo / Talabat) order is the marketplace's customer, not
  // ours (and a Shopify order's buyer already heard from Shopify): they were never asked to hear from this merchant, so nothing customer
  // facing is ever sent for one. Checked at the top of EVERY customer-facing
  // method here rather than trusted to its callers (the payment-provider
  // toggle-bypass lesson: an outer-only check is the one some path forgets).
  private async isMarketplaceOrder(
    shopId: number,
    orderId: number,
  ): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT channel FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    return isImportedOrderChannel(rows[0]?.channel as string | undefined);
  }

  // "We received your order" for an online order, the moment it is paid. Exactly once,
  // however often the payment is reported: a compare-and-swap on placedNotifiedAt,
  // reopened when nothing could be queued so the next report tries again. Never throws.
  async announcePlaced(shopId: number, orderId: number): Promise<void> {
    try {
      const mine = await this.db.execute(
        `UPDATE \`order\` SET placedNotifiedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND placedNotifiedAt IS NULL AND awaitingPayment = 0`,
        [orderId, shopId],
      );
      if (mine.affectedRows !== 1) return;
      const rows = await this.db.query<(NotifiableOrder & RowDataPacket)[]>(
        `SELECT id, shopOrderNumber, customerName, customerEmail, customerPhone, orderType, total, currency, outletId
           FROM \`order\` WHERE id = ? AND shopId = ?`,
        [orderId, shopId],
      );
      await this.notifyOrderConfirmed(shopId, {
        ...rows[0],
        total: trimDecimal(rows[0].total),
      });
    } catch (err) {
      logger.error(`order #${orderId}: notifyOrderConfirmed failed`, {
        orderId,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      await this.db
        .execute(
          `UPDATE \`order\` SET placedNotifiedAt = NULL WHERE id = ? AND shopId = ?`,
          [orderId, shopId],
        )
        .catch(() => undefined);
    }
  }

  async notifyOrderConfirmed(shopId: number, order: NotifiableOrder) {
    if (await this.isMarketplaceOrder(shopId, order.id)) return;
    const { lang } = await loadOrderLanguage(this.db, shopId, order.id);
    const t = say(lang);
    const bodyText = t(
      "Hi {name}, we've received your order #{number} (total {total}). We'll message you again once it's on its way.",
      {
        name: order.customerName,
        number: order.shopOrderNumber,
        total: formatMoney(order.total, order.currency),
      },
    );
    // The rich confirmation (items, bill, delivery details, Track button) is
    // rendered from the order's own captured columns. It must never be the reason
    // a customer gets no confirmation at all, so any failure to build it falls
    // back to the short message this method always sent.
    const email = order.customerEmail
      ? await this.buildConfirmationEmail(shopId, order, bodyText, lang)
      : { html: this.fallbackConfirmationHtml(order, lang), text: bodyText };
    await Promise.all([
      this.sendEmail(
        shopId,
        order,
        withoutMarks(
          t('Order confirmation #{number}', { number: order.shopOrderNumber }),
        ),
        email.text,
        email.html,
        `order:${order.id}:confirmed-email`,
      ),
      this.sendWhatsAppConfirmation(shopId, order, bodyText),
      this.sendMerchantAlert(shopId, order),
    ]);
  }

  // The customer's WhatsApp confirmation. Gated by "Notify customers via
  // WhatsApp" (notify_customers_whatsapp) like every customer WhatsApp message;
  // with "Send order confirmation on WhatsApp" on and credentials saved, the
  // approved template is queued once per order INSTEAD of the free-text line
  // (which WhatsApp only delivers inside a 24-hour customer service window).
  private async sendWhatsAppConfirmation(
    shopId: number,
    order: NotifiableOrder,
    bodyText: string,
  ) {
    try {
      if (!(await this.features.isEnabled(shopId, 'notify_customers_whatsapp')))
        return;
      if (await this.waConfirmation.enqueueIfEnabled(shopId, order.id)) return;
    } catch (err) {
      logger.error(`order #${order.id}: WhatsApp confirmation check failed`, {
        orderId: order.id,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    await this.sendWhatsApp(shopId, order, bodyText);
  }

  private async buildConfirmationEmail(
    shopId: number,
    order: NotifiableOrder,
    fallbackText: string,
    lang: ShopperLanguage,
  ): Promise<{ html: string; text: string }> {
    try {
      const data = await loadOrderEmailData(this.db, shopId, order.id);
      if (data) {
        return {
          html: renderOrderConfirmationHtml(data),
          text: renderOrderConfirmationText(data),
        };
      }
    } catch (err) {
      logger.error(
        `order #${order.id}: rich confirmation email failed, sending the short one`,
        {
          orderId: order.id,
          shopId,
          error: err instanceof Error ? err.message : String(err),
        },
      );
    }
    return { html: this.fallbackConfirmationHtml(order, lang), text: fallbackText };
  }

  // The short confirmation, kept as the fallback for the rich one.
  private fallbackConfirmationHtml(
    order: NotifiableOrder,
    lang: ShopperLanguage,
  ): string {
    const t = say(lang);
    return layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(order.customerName) })}</p>
<p style="margin:0;font-size:15px;line-height:1.5;color:#111111;">${t("We've received your order {number} (total {total}). We'll message you again once it's on its way.", { number: `<strong>#${order.shopOrderNumber}</strong>`, total: escapeHtml(formatMoney(order.total, order.currency)) })}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`);
  }

  // Staff moved the order to another date or time and asked for the customer to be
  // told. Always the BUYER's own address, never the receiver of a gift. Staff ticked
  // the box for this one order, so the shop's "automatic emails" switch does not
  // apply (the same as emailing a custom order). Never throws: the order has moved.
  async notifyOrderMoved(
    shopId: number,
    orderId: number,
    was: { day: string | null; slot: string | null },
  ): Promise<'sent' | 'no_email' | 'not_ours' | 'failed'> {
    try {
      if (await this.isMarketplaceOrder(shopId, orderId)) return 'not_ours';
      const data = await loadOrderEmailData(this.db, shopId, orderId);
      if (!data) return 'failed';
      if (!data.customerEmail) return 'no_email';
      const before = {
        dateText: was.day
          ? formatDateKey(was.day, data.rtl ? 'ar-AE-u-nu-latn' : 'en-GB')
          : null,
        slot: was.slot,
      };
      await this.jobsService.enqueue(
        shopId,
        'send_email',
        {
          to: data.customerEmail,
          subject: orderMovedSubject(data),
          bodyText: renderOrderMovedText(data, before),
          html: renderOrderMovedHtml(data, before),
          fromName: data.shopName,
        },
        // Moving it back and forth is a new message each time.
        `order:${orderId}:moved-email:${Date.now()}`,
      );
      return 'sent';
    } catch (err) {
      logger.error(`order #${orderId}: moved email failed`, {
        orderId,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      return 'failed';
    }
  }

  // SHP-5: the one-time code a customer reads to their driver. Returns which
  // channels actually took it, so the driver's app can say "ask the customer to
  // check their messages" or "no channel, use a photo". Never throws.
  // Deliberately NOT the stub fallback of sendWhatsApp(): the stub prints the
  // message to the server log, and a delivery code does not belong in a log.
  async sendDeliveryCode(
    shopId: number,
    order: NotifiableOrder,
    code: string,
    idempotencyKey: string,
  ): Promise<{ email: boolean; whatsapp: boolean }> {
    const sent = { email: false, whatsapp: false };
    if (await this.isMarketplaceOrder(shopId, order.id)) return sent;
    const { lang, shopName } = await loadOrderLanguage(
      this.db,
      shopId,
      order.id,
    );
    const t = say(lang);
    const bodyText = t(
      'Your order #{number} is at your door. Give this code to the driver to confirm delivery: {code}. Do not share it with anyone else.',
      { number: order.shopOrderNumber, code },
    );
    try {
      if (
        order.customerEmail &&
        (await this.features.isEnabled(shopId, 'notify_email'))
      ) {
        if (shopName) {
          await this.jobsService.enqueue(
            shopId,
            'send_email',
            {
              to: order.customerEmail,
              subject: withoutMarks(
                t('Your delivery code for order #{number}', {
                  number: order.shopOrderNumber,
                }),
              ),
              bodyText,
              html: layOut(
                lang,
                `<p style="font-size:15px;line-height:1.5;color:#111111;">${t('Your order {number} is at your door. Give this code to the driver to confirm delivery:', { number: `<strong>#${order.shopOrderNumber}</strong>` })}</p><p style="font-size:28px;letter-spacing:6px;font-weight:700;color:#111111;">${escapeHtml(code)}</p><p style="font-size:12px;color:#666666;">${t('Do not share it with anyone else.')}</p>`,
              ),
              fromName: shopName,
            },
            idempotencyKey,
            // The code is scrubbed from the job row once it is sent or dead.
            { sensitive: true },
          );
          sent.email = true;
        }
      }
    } catch (err) {
      logger.error(`order #${order.id}: delivery code email failed`, {
        orderId: order.id,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      if (await this.features.isEnabled(shopId, 'notify_customers_whatsapp')) {
        const shopRows = await this.db.query<RowDataPacket[]>(
          `SELECT countryCode FROM shop WHERE id = ?`,
          [shopId],
        );
        const to = normalizePhoneToE164(
          order.customerPhone,
          (shopRows[0]?.countryCode as string | null) ?? null,
        );
        const credentials =
          await this.whatsAppSettingsService.resolveCredentials(shopId);
        if (to && credentials) {
          await this.metaWhatsAppProvider.sendMessage({
            to,
            body: bodyText,
            credentials,
          });
          sent.whatsapp = true;
        }
      }
    } catch (err) {
      logger.error(`order #${order.id}: delivery code WhatsApp failed`, {
        orderId: order.id,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return sent;
  }

  async notifyOutForDelivery(shopId: number, order: NotifiableOrder) {
    if (await this.isMarketplaceOrder(shopId, order.id)) return;
    const isPickup = order.orderType === 'pickup';
    const { lang } = await loadOrderLanguage(this.db, shopId, order.id);
    const t = say(lang);
    const number = order.shopOrderNumber;
    const name = order.customerName;
    const strong = `<strong>#${number}</strong>`;
    const subject = withoutMarks(
      isPickup
        ? t('Your order #{number} is ready for pickup', { number })
        : t('Your order #{number} is out for delivery', { number }),
    );
    const bodyText = isPickup
      ? t(
          'Hi {name}, order #{number} is ready for pickup at your selected outlet.',
          { name, number },
        )
      : t('Hi {name}, order #{number} is on its way to you now.', {
          name,
          number,
        });
    const messageHtml = isPickup
      ? t('Order {number} is ready for pickup at your selected outlet.', {
          number: strong,
        })
      : t('Order {number} is on its way to you now.', { number: strong });
    // The same Track your order block the confirmation carries (one shared partial,
    // so the two cannot drift). Null when the order has no tracking token.
    const trackUrl = order.customerEmail
      ? await loadTrackUrl(this.db, shopId, order.id).catch(() => null)
      : null;
    // Customer (name, email) and Receiver (name, phone) when the order has a
    // separate receiver; nothing extra otherwise.
    const people = {
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      ...(await loadOrderReceiver(this.db, shopId, order.id).catch(() => ({
        receiverName: null,
        receiverPhone: null,
      }))),
    };
    const peopleText = renderPeopleBlockText(people, t);
    const emailText = [
      bodyText,
      ...(trackUrl ? ['', renderTrackBlockText(trackUrl, t)] : []),
      ...(peopleText.length ? ['', ...peopleText] : []),
    ].join('\n');
    // Standalone literal (see notifyOrderConfirmed's own comment above) —
    // the pickup/delivery wording branch lives inside this one email type's
    // own template, not shared across types.
    const html = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(order.customerName) })}</p>
<p style="margin:0;font-size:15px;line-height:1.5;color:#111111;">${messageHtml}</p>
${trackUrl ? `<div style="margin:20px 0 0;">${renderTrackBlockHtml(trackUrl, t)}</div>` : ''}
${renderPeopleBlockHtml(
  people,
  lang === 'ar' ? 'right' : 'left',
  t,
)}
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`, false);
    await Promise.all([
      this.sendEmail(
        shopId,
        order,
        subject,
        emailText,
        html,
        `order:${order.id}:out-for-delivery-email`,
      ),
      this.sendWhatsApp(shopId, order, bodyText),
    ]);
  }

  // The delivery photo, to the BUYER only (never the receiver: it is often a
  // gift, and the buyer decides whether to share it). Sent when an order is
  // delivered and the shop turned "Send the delivery photo to the customer" on.
  // Without a photo the buyer may see, nothing at all is sent, so such a delivery
  // is exactly what it was before this existed.
  // The email shows the photo by address, never as an attachment: hiding or
  // deleting it afterwards empties an email already sent.
  async notifyDeliveryPhoto(shopId: number, order: NotifiableOrder) {
    if (await this.isMarketplaceOrder(shopId, order.id)) return;
    if (!(await buyerMaySeeDeliveryPhoto(this.db, shopId, order.id))) return;
    const links = await loadDeliveryPhotoLinks(this.db, shopId, order.id);
    if (!links) return;
    const { lang } = await loadOrderLanguage(this.db, shopId, order.id);
    const t = say(lang);
    const people = {
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      ...(await loadOrderReceiver(this.db, shopId, order.id)),
    };
    const peopleText = renderPeopleBlockText(people, t);
    const number = order.shopOrderNumber;
    const text = [
      t(
        'Hi {name}, order #{number} has been delivered. You can see the delivery photo on your order page.',
        { name: order.customerName, number },
      ),
      '',
      renderTrackBlockText(links.trackUrl, t),
      ...(peopleText.length ? ['', ...peopleText] : []),
    ].join('\n');
    const html = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:32px 24px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(order.customerName) })}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#111111;">${t('Order {number} has been delivered. Here is the photo taken at delivery.', { number: `<strong>#${number}</strong>` })}</p>
<img src="${escapeHtml(links.photoUrl)}" alt="${withoutMarks(t('Delivery photo for order #{number}', { number }))}" width="552" style="display:block;width:100%;max-width:552px;height:auto;border:0;border-radius:6px;font-size:13px;color:#666666;" />
<div style="margin:24px 0 0;">${renderTrackBlockHtml(links.trackUrl, t)}</div>
${renderPeopleBlockHtml(
  people,
  lang === 'ar' ? 'right' : 'left',
  t,
)}
</td></tr>
<tr><td style="padding:0 24px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 24px 32px;text-align:center;">
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`, false);
    await Promise.all([
      this.sendEmail(
        shopId,
        order,
        withoutMarks(t('Your order #{number} has been delivered', { number })),
        text,
        html,
        `order:${order.id}:delivery-photo-email`,
        // Both links open a private photo: scrubbed from the job row once sent.
        { sensitive: true },
      ),
      // Only the shop's own WhatsApp. Never the stub: it prints the message, and
      // this one carries a private link.
      this.sendWhatsApp(
        shopId,
        order,
        t(
          'Hi {name}, order #{number} has been delivered. See the delivery photo here: {link}',
          { name: order.customerName, number, link: links.trackUrl },
        ),
        { stub: false },
      ),
    ]);
  }

  // Fired once when an order reaches 'delivered' (see OrdersService.updateStatus),
  // gated on shop.customerSurveyEnabled. Idempotent via surveyresponse's
  // @unique orderId — a bulkUpdateStatus retry or any repeated call for the
  // same order is a no-op, so this can never create two rows or send two
  // emails for one order. The row is created (and never retried later) even
  // if notifyEmail is off or the order has no customerEmail at that exact
  // moment — same "gated at the moment it happened, never retroactively
  // re-evaluated" discipline as ingredientsConsumedAt (see schema.prisma).
  async notifySurveyRequest(shopId: number, order: NotifiableOrder) {
    if (await this.isMarketplaceOrder(shopId, order.id)) return;
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT subdomain, name, displayName,
              customDomain, customDomainStatus, domainType
         FROM shop WHERE id = ?`,
      [shopId],
    );
    const shop = shopRows[0];
    const flags = await this.features.getFlags(shopId);
    if (!shop || !flags.customer_survey) return;

    const existingRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM surveyresponse WHERE orderId = ?`,
      [order.id],
    );
    if (existingRows.length > 0) return;

    // A token collision on the unique index is retried with a fresh token (it
    // cannot realistically happen at 128 bits; this keeps it from ever being a
    // lost survey). A duplicate ORDER means a concurrent call already created it.
    let token = generateSurveyToken();
    for (let attempt = 1; ; attempt++) {
      try {
        await this.db.execute(
          `INSERT INTO surveyresponse (shopId, orderId, token) VALUES (?, ?, ?)`,
          [shopId, order.id, token],
        );
        break;
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        if (String((err as Error).message).includes('orderId_key')) return;
        if (attempt >= 3) throw err;
        token = generateSurveyToken();
      }
    }

    if (!flags.notify_email || !order.customerEmail) return;
    const { lang, linkLang, shopName: shopDisplayName } = await loadOrderLanguage(
      this.db,
      shopId,
      order.id,
    );
    const link = storefrontUrl(
      {
        subdomain: shop.subdomain as string,
        domainType: shop.domainType as string | null,
        customDomain: shop.customDomain as string | null,
        customDomainStatus: shop.customDomainStatus as string | null,
      },
      `/survey?token=${token}`,
      linkLang,
    );
    const t = say(lang);
    const number = order.shopOrderNumber;
    const surveyHtml = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(order.customerName) })}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">${t("We'd love your feedback on order {number} from {shop}.", { number: `<strong>#${number}</strong>`, shop: escapeHtml(shopDisplayName) })}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${link}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${t('Leave feedback')}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">${t('Or copy this link into your browser:')}</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${link}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">${t('This email was sent by {shop} via Requital.', { shop: escapeHtml(shopDisplayName) })}</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`);
    await this.jobsService.enqueue(
      shopId,
      'send_email',
      {
        to: order.customerEmail,
        subject: withoutMarks(
          t('How was your order #{number}?', { number }),
        ),
        bodyText: t(
          "Hi {name}, we'd love your feedback on order #{number}: {link}",
          { name: order.customerName, number, link },
        ),
        html: surveyHtml,
        fromName: shopDisplayName,
      },
      `order:${order.id}:survey-email`,
    );
  }

  // Sent once, right after a customer submits a survey with the "you may show
  // my feedback" box ticked (never when they did not tick it). It restates
  // what they agreed to and carries the link back to the survey page, where
  // the Withdraw button lives (a GET link never withdraws by itself, so a mail
  // scanner that prefetches links cannot do it either). Same gating as the
  // survey request itself: notify_email on and an email address on the order.
  // Idempotent per survey response.
  async notifySurveyConsentGiven(
    shopId: number,
    surveyId: number,
    orderId: number,
  ) {
    if (await this.isMarketplaceOrder(shopId, orderId)) return;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.token, o.customerEmail, o.customerName, o.shopOrderNumber,
              sh.subdomain, sh.name, sh.displayName,
              sh.customDomain, sh.customDomainStatus, sh.domainType
         FROM surveyresponse s
         JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId
         JOIN shop sh ON sh.id = s.shopId
        WHERE s.id = ? AND s.shopId = ? AND s.orderId = ?`,
      [surveyId, shopId, orderId],
    );
    const row = rows[0];
    if (!row || !row.customerEmail) return;
    if (!(await this.features.isEnabled(shopId, 'notify_email'))) return;

    const { lang, linkLang, shopName: shopDisplayName } = await loadOrderLanguage(
      this.db,
      shopId,
      orderId,
    );
    const link = storefrontUrl(
      {
        subdomain: row.subdomain as string,
        domainType: row.domainType as string | null,
        customDomain: row.customDomain as string | null,
        customDomainStatus: row.customDomainStatus as string | null,
      },
      `/survey?token=${row.token as string}`,
      linkLang,
    );
    const t = say(lang);
    const number = row.shopOrderNumber as number;
    const customerName = row.customerName as string;
    const html = layOut(lang, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<tr><td style="background-color:#0d9488;height:60px;text-align:center;vertical-align:middle;"><span style="color:#ffffff;font-size:22px;font-weight:600;">Requital</span></td></tr>
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Hi {name},', { name: escapeHtml(customerName) })}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${t('Thank you for your feedback on order {number} from {shop}.', { number: `<strong>#${number}</strong>`, shop: escapeHtml(shopDisplayName) })}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">${t('You agreed that {shop} may show your feedback on its website, with your first name and last initial. You can withdraw that agreement at any time; it will stop being shown straight away.', { shop: escapeHtml(shopDisplayName) })}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${link}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${t('Manage my feedback')}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">${t('Or copy this link into your browser:')}</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${link}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">${t('This email was sent by {shop} via Requital.', { shop: escapeHtml(shopDisplayName) })}</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`, false);
    await this.jobsService.enqueue(
      shopId,
      'send_email',
      {
        to: row.customerEmail as string,
        subject: withoutMarks(
          t('Your feedback on order #{number}', { number }),
        ),
        bodyText: t(
          'Hi {name}, thank you for your feedback. You agreed that {shop} may show it on its website, with your first name and last initial. You can withdraw that agreement at any time: {link}',
          { name: customerName, shop: shopDisplayName, link },
        ),
        html,
        fromName: shopDisplayName,
      },
      `survey:${surveyId}:consent-email`,
    );
  }

  private async sendEmail(
    shopId: number,
    order: NotifiableOrder,
    subject: string,
    bodyText: string,
    html: string,
    idempotencyKey: string,
    options?: { sensitive: boolean },
  ) {
    if (!order.customerEmail) return;
    const { shopName } = await loadOrderLanguage(this.db, shopId, order.id);
    if (!shopName || !(await this.features.isEnabled(shopId, 'notify_email')))
      return;
    await this.jobsService.enqueue(
      shopId,
      'send_email',
      {
        to: order.customerEmail,
        subject,
        bodyText,
        html,
        fromName: shopName,
      },
      idempotencyKey,
      ...(options ? [options] : []),
    );
  }

  // Never throws — a WhatsApp send failure (network error, bad credentials,
  // Meta API error) must not block the email channel above or the order
  // operation this was called from, same discipline as AuditLogService.log.
  private async sendWhatsApp(
    shopId: number,
    order: NotifiableOrder,
    bodyText: string,
    { stub }: { stub: boolean } = { stub: true },
  ) {
    try {
      if (!(await this.features.isEnabled(shopId, 'notify_customers_whatsapp')))
        return;
      const shopRows = await this.db.query<RowDataPacket[]>(
        `SELECT countryCode FROM shop WHERE id = ?`,
        [shopId],
      );

      // The customer's number is a local number of the shop's own country
      // (NULL country keeps the legacy +971 assumption, see common/phone.ts).
      const to = normalizePhoneToE164(
        order.customerPhone,
        shopRows[0].countryCode as string | null,
      );
      if (!to) {
        logger.warn(
          `order #${order.id}: customer phone could not be normalized to E.164, skipping`,
          { orderId: order.id, shopId },
        );
        return;
      }

      const credentials =
        await this.whatsAppSettingsService.resolveCredentials(shopId);
      if (!credentials) {
        if (stub) sendWhatsAppStub(to, bodyText);
        return;
      }
      await this.metaWhatsAppProvider.sendMessage({
        to,
        body: bodyText,
        credentials,
      });
    } catch (err) {
      logger.error(`order #${order.id}: WhatsApp notification failed`, {
        orderId: order.id,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Platform-owned WhatsApp new-order alert to the merchant's own outlet —
  // Requital's own WhatsApp Business account, not merchant-configured (see
  // common/whatsapp.ts's sendPlatformWhatsAppAlertOrThrow and
  // docs/reference/backend-modules.md, "WhatsApp order alerts"). Always on, no per-shop
  // toggle (the feature is "zero setup, it's just on") — never throws, same
  // discipline as sendWhatsApp above, so a bad outlet phone or a down
  // platform WhatsApp account can never block order creation or the other
  // two notification channels.
  private async sendMerchantAlert(shopId: number, order: NotifiableOrder) {
    try {
      const to = await this.resolveMerchantAlertRecipient(
        shopId,
        order.outletId,
        order.id,
      );
      // No outlet number: the alert still goes, by email to the owner.
      const body = `New order #${order.shopOrderNumber} from ${order.customerName}. Total: ${formatMoney(order.total, order.currency)}.`;
      await this.jobsService.enqueue(
        shopId,
        'send_merchant_whatsapp_alert',
        { to, body, orderId: order.id },
        `order:${order.id}:merchant-whatsapp-alert`,
      );
    } catch (err) {
      logger.error(
        `order #${order.id}: merchant WhatsApp alert enqueue failed`,
        {
          orderId: order.id,
          shopId,
          error: err instanceof Error ? err.message : String(err),
        },
      );
    }
  }

  // F8: a payment arrived for an order that is already cancelled. The merchant must
  // refund it by hand, so tell them, once per order (the job key). Never throws.
  async alertLatePayment(shopId: number, orderId: number): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      `order:${orderId}:late-payment`,
      (n) =>
        `Payment received for cancelled order #${n}. Fulfil it or refund it in the payment provider.`,
    );
  }

  // An online checkout that had run out was paid after all. The order is kept; what it
  // held may be gone. `missing`: gift card or store credit that already went back.
  async alertPaidAfterRelease(
    shopId: number,
    orderId: number,
    missing: string | null,
    alsoOrdered: number | null,
  ): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      `order:${orderId}:paid-after-release`,
      (n) =>
        [
          `Order #${n} was paid late, after its items were given back to your stock. Check the stock and the delivery time before you prepare it.`,
          missing &&
            `${missing} of gift card or store credit had already gone back to the customer and is not paid.`,
          alsoOrdered &&
            `The same customer also has order #${alsoOrdered}. Check that they did not order twice.`,
        ]
          .filter(Boolean)
          .join(' '),
    );
  }

  // F8: a SECOND payment arrived for an order that is already paid. Once per charge
  // (the job key carries the charge reference). Never throws.
  async alertDuplicatePayment(
    shopId: number,
    orderId: number,
    chargeRef: string,
  ): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      `order:${orderId}:duplicate-payment:${chargeRef.slice(0, 80)}`,
      (n) =>
        `A second payment was received for order #${n}. Refund the duplicate in the payment provider.`,
    );
  }

  // Slider could not deliver the order (return trip started, or the delivery
  // was cancelled on Slider's side). Once per Slider delivery (the job key).
  // Never throws.
  async alertCourierDeliveryFailed(
    shopId: number,
    orderId: number,
    jobKey: string,
    reason: string,
  ): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      jobKey,
      (n) =>
        `Delivery of order #${n} did not go through. ${reason}. The order is back in preparation, ready to send again.`,
    );
  }

  // Nomod: a payment was reported for this order but did not match what was asked of
  // the gateway (amount or currency), so it was NOT marked paid. Once per order and
  // reason (the job key). Never throws.
  async alertPaymentNeedsReview(
    shopId: number,
    orderId: number,
    reason: string,
  ): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      `order:${orderId}:payment-review:${reason.slice(0, 40)}`,
      (n) =>
        `A Nomod payment for order #${n} did not match the order and was not marked paid. Check it in the Nomod dashboard.`,
    );
  }

  // Nomod: the customer's bank opened a dispute (chargeback) on a paid order. Once
  // per order. Never throws.
  async alertPaymentDispute(shopId: number, orderId: number): Promise<boolean> {
    return this.alertMerchantAboutOrder(
      shopId,
      orderId,
      `order:${orderId}:payment-dispute`,
      (n) =>
        `A payment dispute was opened on order #${n}. Respond to it in the Nomod dashboard.`,
    );
  }

  private async alertMerchantAboutOrder(
    shopId: number,
    orderId: number,
    jobKey: string,
    text: (shopOrderNumber: number) => string,
  ): Promise<boolean> {
    try {
      // The order is read here, scoped by shop, so the outlet that receives the
      // alert is always this shop's own.
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT shopOrderNumber, outletId FROM \`order\` WHERE id = ? AND shopId = ?`,
        [orderId, shopId],
      );
      if (!rows[0]) return false;
      const to = await this.resolveMerchantAlertRecipient(
        shopId,
        rows[0].outletId as number,
        orderId,
      );
      // No outlet number: the alert still goes, by email to the owner.
      await this.jobsService.enqueue(
        shopId,
        'send_merchant_whatsapp_alert',
        { to, body: text(rows[0].shopOrderNumber as number), orderId },
        jobKey,
      );
      return true;
    } catch (err) {
      logger.error(`order #${orderId}: merchant payment alert enqueue failed`, {
        orderId,
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  // The E.164 number that receives merchant alerts for an outlet (its WhatsApp,
  // else its phone), or null. Shared with the marketplace channels, which alert
  // the merchant about an order waiting for acceptance. A pool read: call it
  // BEFORE opening a transaction, never inside one.
  async resolveMerchantAlertRecipient(
    shopId: number,
    outletId: number,
    logOrderId?: number,
  ): Promise<string | null> {
    const outletRows = await this.db.query<RowDataPacket[]>(
      `SELECT o.phone, o.whatsapp, s.countryCode
       FROM outlet o JOIN shop s ON s.id = o.shopId
       WHERE o.id = ? AND o.shopId = ?`,
      [outletId, shopId],
    );
    const outlet = outletRows[0];
    const rawPhone = outlet?.whatsapp || outlet?.phone;
    if (!rawPhone) return null;
    const to = normalizePhoneToE164(
      rawPhone as string,
      outlet.countryCode as string | null,
    );
    if (!to) {
      logger.warn(
        `outlet phone could not be normalized to E.164, skipping merchant alert`,
        { orderId: logOrderId, outletId, shopId },
      );
      return null;
    }
    return to;
  }
}
