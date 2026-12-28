import { languageFor, layOut, say, withoutMarks } from '../common/shopper-text';
import { shopNameIn } from '../translations/shop-name';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { createLogger } from '../common/logging/logger';
import { escapeHtml, sendEmailOrThrow } from '../common/email';
import {
  storefrontApiUrl,
  storefrontUrl,
  type ShopUrlFields,
} from '../common/storefront-url';
import { unsubscribeHeaders } from '../campaigns/campaign-email';
import { todayIn } from '../fulfilment-limits/day-plan';
import { clearRecipientsOnOrders } from './recipient-privacy';
import { dayName, reminderDue } from './occasion-date';

const logger = createLogger('OccasionReminders');
const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
// Written in the shop's daytime only.
const FROM_HOUR = 9;
const TO_HOUR = 20;

const hourIn = (timezone: string, now: Date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );

// One email before a date a customer saved, and only when they asked for it. It
// goes to the customer, never to the person the date belongs to.
@Injectable()
export class OccasionRemindersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
  ) {}

  @Cron('23 * * * *')
  async hourly() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('occasion-reminders', 1800, async () => {
      await this.sendDue();
    });
  }

  @Cron('41 3 * * *')
  async nightly() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('gift-recipient-sweep', 600, async () => {
      await clearRecipientsOnOrders(this.db, null);
    });
  }

  async sendDue(now = new Date(), onlyShopId?: number): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT oc.id, oc.name AS occasion, oc.month, oc.day, oc.remindDaysBefore, oc.remindedYear,
              r.id AS recipientId, r.name AS recipient,
              (SELECT lo.id FROM \`order\` lo WHERE lo.id = r.lastOrderId AND lo.shopId = r.shopId AND lo.awaitingPayment = 0) AS lastOrderId,
              c.name AS customer, c.email, c.language, k.token,
              s.arabicEnabled, s.arabicFirst,
              s.id AS shopId, s.name AS shopName, s.displayName, s.timezone, s.email AS shopEmail,
              s.subdomain, s.domainType, s.customDomain, s.customDomainStatus
         FROM giftoccasion oc
         JOIN giftrecipient r ON r.id = oc.recipientId AND r.shopId = oc.shopId
         JOIN customer c ON c.id = r.customerId AND c.shopId = r.shopId
         JOIN giftreminderconsent k ON k.customerId = c.id AND k.withdrawnAt IS NULL
         JOIN shop s ON s.id = oc.shopId
        WHERE oc.remind = 1 AND s.suspendedAt IS NULL AND s.giftOptionsEnabled = 1 AND s.occasionRemindersEnabled = 1
          AND c.email IS NOT NULL AND c.verifiedEmail = c.email
          AND NOT EXISTS (SELECT 1 FROM emailsuppression x
                           WHERE x.shopId = s.id AND x.email = c.email AND x.reason <> 'unsubscribe')
          ${onlyShopId === undefined ? '' : 'AND s.id = ?'}`,
      onlyShopId === undefined ? [] : [onlyShopId],
    );
    let sent = 0;
    for (const o of rows) {
      const timezone = o.timezone as string;
      const hour = hourIn(timezone, now);
      if (hour < FROM_HOUR || hour >= TO_HOUR) continue;
      const due = reminderDue(todayIn(timezone, now), {
        month: o.month as number,
        day: o.day as number,
        remindDaysBefore: o.remindDaysBefore as number,
      });
      if (!due || o.remindedYear === due.year) continue;
      // Claimed before the mail goes out: a second run, or a customer who said
      // stop a moment ago, matches nothing here.
      const claimed = await this.db.execute(
        `UPDATE giftoccasion oc JOIN giftreminderconsent k ON k.token = ? AND k.withdrawnAt IS NULL
            SET oc.remindedYear = ?
          WHERE oc.id = ? AND oc.remind = 1 AND (oc.remindedYear IS NULL OR oc.remindedYear <> ?)`,
        [o.token, due.year, o.id, due.year],
      );
      if (claimed.affectedRows === 0) continue;
      try {
        await this.send(o);
        sent += 1;
      } catch (err) {
        await this.db.execute(
          `UPDATE giftoccasion SET remindedYear = ? WHERE id = ? AND remindedYear = ?`,
          [o.remindedYear as number | null, o.id, due.year],
        );
        logger.warn('occasion reminder not sent, tried again next hour', {
          shopId: o.shopId as number,
          occasionId: o.id as number,
          error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
        });
      }
    }
    return sent;
  }

  private async send(o: RowDataPacket) {
    const shop = o as unknown as ShopUrlFields;
    const lang = languageFor(o, o.language as string | null);
    const t = say(lang);
    const shopName = await shopNameIn(
      (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
      o.shopId as number,
      (o.displayName as string | null) || (o.shopName as string),
      lang,
    );
    const when = dayName(o.month as number, o.day as number, lang);
    const what = t('{person}: {occasion} on {date}', {
      person: o.recipient as string,
      occasion: o.occasion as string,
      date: when,
    });
    const link = storefrontUrl(
      shop,
      `/account/recipients?gift=${o.recipientId as number}`,
      lang,
    );
    const stop = storefrontUrl(
      shop,
      `/reminders/stop?token=${o.token as string}`,
      lang,
    );
    const again = o.lastOrderId
      ? t('Order the same again, or choose something new:')
      : t('Choose a gift:');
    const why = t(
      'You asked {shop} to remind you of this date. We have not written to anyone else.',
      { shop: shopName },
    );
    const text = [
      t('Hi {name},', { name: o.customer as string }),
      `${t('A date you saved is coming up.')} ${what}.`,
      `${again} ${link}`,
      why,
      `${t('Stop these reminders')}: ${stop}`,
    ].join('\n\n');
    const p = (inner: string, small = false) =>
      `<p style="margin:0 0 16px;font-size:${small ? 12 : 15}px;line-height:1.5;color:${small ? '#555555' : '#111111'};">${inner}</p>`;
    const html =
      `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;">` +
      p(t('Hi {name},', { name: escapeHtml(o.customer as string) })) +
      p(t('A date you saved is coming up.')) +
      `<p style="margin:0 0 20px;font-size:20px;line-height:1.35;font-weight:600;color:#111111;">${escapeHtml(o.recipient as string)}<br>${escapeHtml(`${o.occasion as string}${lang === 'ar' ? '،' : ','} ${when}`)}</p>` +
      `<p style="margin:0 0 24px;"><a href="${link}" style="display:inline-block;padding:14px 28px;border-radius:8px;background:#111111;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${o.lastOrderId ? t('Order again') : t('Choose a gift')}</a></p>` +
      `<hr style="border:0;border-top:1px solid #dddddd;margin:24px 0;">` +
      p(escapeHtml(why), true) +
      p(
        `<a href="${stop}" style="color:#555555;">${t('Stop these reminders')}</a>`,
        true,
      ) +
      `</div>`;
    await sendEmailOrThrow(o.email as string, withoutMarks(what), text, {
      html: layOut(lang, html),
      fromName: shopName,
      shopId: o.shopId as number,
      // The link can only stop reminders, but it is a token all the same.
      sensitive: true,
      headers: unsubscribeHeaders(
        storefrontApiUrl(
          shop,
          `/public/reminders/stop?token=${o.token as string}`,
        ),
      ),
    });
  }

  private async byToken(token: string | undefined) {
    if (typeof token !== 'string' || !TOKEN_SHAPE.test(token)) {
      throw new NotFoundException('This link is not valid');
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT k.customerId, k.shopId, s.name, s.displayName
         FROM giftreminderconsent k JOIN shop s ON s.id = k.shopId WHERE k.token = ?`,
      [token],
    );
    if (!rows[0]) throw new NotFoundException('This link is not valid');
    return rows[0];
  }

  async lookup(token: string | undefined) {
    const k = await this.byToken(token);
    return { shopName: (k.displayName as string | null) || (k.name as string) };
  }

  // Stops every reminder of this customer at this shop. Saying it twice is fine.
  async stop(token: string | undefined) {
    const k = await this.byToken(token);
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE giftreminderconsent SET withdrawnAt = NOW(3) WHERE customerId = ? AND shopId = ? AND withdrawnAt IS NULL`,
        [k.customerId, k.shopId],
      );
      await conn.query(
        `UPDATE giftoccasion oc JOIN giftrecipient r ON r.id = oc.recipientId
            SET oc.remind = 0 WHERE r.customerId = ? AND r.shopId = ?`,
        [k.customerId, k.shopId],
      );
    });
    return { unsubscribed: true as const };
  }
}
