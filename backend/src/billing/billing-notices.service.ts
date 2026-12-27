import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { JobsService } from '../jobs/jobs.service';
import { requitalEmailHeaderRow } from '../common/brand-email';
import { escapeHtml } from '../common/email';
import { formatMoney } from '../common/money-format';
import { createLogger } from '../common/logging/logger';
import type { ShopsubscriptionRow } from '../db/types';
import { BillingStripeService } from './billing-stripe.service';
import { BillingSettingsService } from './billing-settings.service';
import {
  KEEP_DATA_DAYS,
  addDays,
  noticeDue,
  type BillingMode,
} from './billing-rules';

const logger = createLogger('BillingNotices');

export const planPageUrl = (query = '') =>
  `${(process.env.ADMIN_URL ?? 'http://localhost:3001').replace(/\/+$/, '')}/settings/business/plan-billing${query}`;

interface Mail {
  subject: string;
  lines: string[];
  button: { label: string; url: string };
  // The link opens an unpaid invoice without signing in.
  sensitive?: boolean;
}

@Injectable()
export class BillingNoticesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobs: JobsService,
    private readonly stripe: BillingStripeService,
    private readonly settings: BillingSettingsService,
  ) {}

  // Sends the one message that is due now. The unique job key makes it once per stage,
  // however often this runs.
  async sendDue(
    mode: BillingMode,
    row: ShopsubscriptionRow,
    now = new Date(),
  ): Promise<string | null> {
    const due = noticeDue(row, now);
    if (!due) return null;
    const key = `billing:notice:${row.shopId}:${due.spell.getTime()}:${due.stage}`;
    const sent = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM job WHERE idempotencyKey = ? OR idempotencyKey = ?`,
      [key, `${key}:2`],
    );
    if (sent.length) return null;
    const shop = await this.shop(row.shopId);
    if (!shop?.to.length) return null;
    const mail = await this.mail(mode, row, due.kind, shop, now);
    await this.queue(row.shopId, shop.to, mail, key);
    return due.stage;
  }

  async sendUsage(
    shopId: number,
    planName: string,
    period: string,
    level: number,
    used: number,
    guide: number,
  ) {
    const shop = await this.shop(shopId);
    if (!shop?.to.length) return;
    const key = `billing:usage:${shopId}:${period}:${level}`;
    await this.queue(
      shopId,
      shop.to,
      {
        subject:
          level >= 100
            ? 'You are over the order guide of your Requital plan'
            : 'You are close to the order guide of your Requital plan',
        lines: [
          `${shop.name} has ${used} orders this month. The ${planName} plan is meant for about ${guide} orders a month.`,
          'Nothing is blocked. Your store keeps taking orders as usual.',
          'If you expect to stay at this level, a bigger plan may suit you better.',
        ],
        button: { label: 'See plans', url: planPageUrl() },
      },
      key,
    );
  }

  private async queue(shopId: number, to: string[], mail: Mail, key: string) {
    for (const [i, address] of to.entries()) {
      await this.jobs.enqueue(
        shopId,
        'send_email',
        {
          to: address,
          subject: mail.subject,
          bodyText: `${mail.lines.join('\n\n')}\n\n${mail.button.label}: ${mail.button.url}\n\nRequital`,
          html: html(mail),
        },
        i === 0 ? key : `${key}:${i + 1}`,
        mail.sensitive ? { sensitive: true } : {},
      );
    }
  }

  private async shop(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.name, s.timezone, d.email, d.extraEmail,
              (SELECT u.email FROM user u WHERE u.shopId = s.id AND u.role = 'admin' AND u.email IS NOT NULL
                ORDER BY u.isOwner DESC, u.id ASC LIMIT 1) AS ownerEmail
         FROM shop s LEFT JOIN billingdetails d ON d.shopId = s.id WHERE s.id = ?`,
      [shopId],
    );
    const r = rows[0];
    if (!r) return null;
    const to = [
      (r.email ?? r.ownerEmail) as string | null,
      r.extraEmail as string | null,
    ].filter((x): x is string => !!x && x.includes('@'));
    return {
      name: r.name as string,
      timezone: r.timezone as string,
      to: [...new Set(to)],
    };
  }

  private async mail(
    mode: BillingMode,
    row: ShopsubscriptionRow,
    kind: 'trial_ending' | 'past_due' | 'suspended' | 'cancelled',
    shop: { name: string; timezone: string },
    now: Date,
  ): Promise<Mail> {
    const day = (d: Date) => longDate(d, shop.timezone);
    const plans = { label: 'Choose a plan', url: planPageUrl() };
    if (kind === 'trial_ending') {
      const offline = addDays(
        row.trialEndsAt!,
        (await this.settings.get()).trialGraceDays,
      );
      return {
        subject: `Your free Requital time ends on ${day(row.trialEndsAt!)}`,
        lines: [
          `The free time of ${shop.name} ends on ${day(row.trialEndsAt!)}.`,
          `Choose a plan to carry on. If you do nothing, no money is taken, and your store goes offline on ${day(offline)}.`,
        ],
        button: plans,
      };
    }
    const debt = await this.openInvoice(mode, row);
    const trial = row.source === 'trial';
    if (kind === 'past_due') {
      const offline = day(row.graceEndsAt!);
      return trial
        ? {
            subject: `Choose a plan before ${offline} to keep your store online`,
            lines: [
              `The free time of ${shop.name} is over. Your store is still online.`,
              `Choose a plan before ${offline}. After that date your store goes offline until you do. Nothing is deleted.`,
            ],
            button: plans,
          }
        : {
            subject: `We could not take your Requital payment`,
            lines: [
              `The payment${debt ? ` of ${debt.amount}` : ''} for ${shop.name} did not go through. Your store is still online.`,
              `Pay now, or change your card. We will also try your card again. If it is still unpaid on ${offline}, your store goes offline until you pay.`,
            ],
            ...payButton(debt),
          };
    }
    if (kind === 'suspended') {
      return {
        subject: `${shop.name} is offline`,
        lines: [
          trial
            ? 'Your free time is over and no plan was chosen, so your store is offline.'
            : `Your Requital payment${debt ? ` of ${debt.amount}` : ''} is still open, so your store is offline.`,
          `${trial ? 'Choose a plan' : 'Pay'} and your store is back at once. Nothing is deleted, and you can still sign in and download your data.`,
        ],
        ...(trial ? { button: plans } : payButton(debt)),
      };
    }
    return {
      subject: 'Your Requital plan has ended',
      lines: [
        `The plan of ${shop.name} has ended and your store is offline.`,
        `We keep your data until at least ${day(addDays(row.cancelledAt ?? now, KEEP_DATA_DAYS))}. You can sign in to download it, or choose a plan to come back.`,
      ],
      button: { label: 'Open Plan and billing', url: planPageUrl() },
    };
  }

  // The unpaid invoice, straight from Stripe so its link is fresh. Without it the email
  // still goes out, with a link to sign in.
  private async openInvoice(mode: BillingMode, row: ShopsubscriptionRow) {
    if (row.source !== 'stripe' || !row.stripeSubscriptionId) return null;
    try {
      const list = await this.stripe.api(mode).invoices.list({
        subscription: row.stripeSubscriptionId,
        status: 'open',
        limit: 1,
      });
      const inv = list.data[0];
      const local = await this.db.query<RowDataPacket[]>(
        `SELECT amountDue, currency FROM platforminvoice WHERE stripeInvoiceId = ?`,
        [inv?.id ?? ''],
      );
      return inv?.hosted_invoice_url && local[0]
        ? {
            url: inv.hosted_invoice_url,
            amount: formatMoney(
              local[0].amountDue as string,
              local[0].currency as string,
            ),
          }
        : null;
    } catch (err) {
      logger.warn('could not read the open invoice for a reminder', {
        shopId: row.shopId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }
}

const payButton = (debt: { url: string } | null) =>
  debt
    ? { button: { label: 'Pay now', url: debt.url }, sensitive: true }
    : { button: { label: 'Pay now', url: planPageUrl() } };

export function longDate(d: Date, timezone: string): string {
  const opts = { day: 'numeric', month: 'long', year: 'numeric' } as const;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      ...opts,
      timeZone: timezone,
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      ...opts,
      timeZone: 'Asia/Dubai',
    }).format(d);
  }
}

function html(mail: Mail): string {
  const p = (t: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">${escapeHtml(t)}</p>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
${requitalEmailHeaderRow()}
<tr><td style="padding:32px 24px;">
${mail.lines.map(p).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 0;"><tr><td style="border-radius:8px;background-color:#008080;"><a href="${escapeHtml(mail.button.url)}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(mail.button.label)}</a></td></tr></table>
</td></tr>
</table>
</td></tr></table>`;
}
