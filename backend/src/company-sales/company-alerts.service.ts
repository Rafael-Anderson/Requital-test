import { Injectable } from '@nestjs/common';
import { formatMoney } from '../common/money-format';
import { JobsService } from '../jobs/jobs.service';
import { PushService } from '../push/push.service';
import { CompanyCoreService, type ShopFacts } from './company-core.service';
import type { QuoteRow } from './quotes.service';

const ADMIN_URL = (process.env.ADMIN_URL ?? 'http://localhost:3001').replace(
  /\/+$/,
  '',
);

// Tells the shop when a customer did something on their page: a message on the phones of
// the people who may see it, and an email to the shop.
@Injectable()
export class CompanyAlertsService {
  constructor(
    private readonly core: CompanyCoreService,
    private readonly push: PushService,
    private readonly jobs: JobsService,
  ) {}

  private async staff(shopId: number, outletId: number | null) {
    const rows = await this.core.pool(
      `SELECT id FROM user WHERE shopId = ? AND disabledAt IS NULL
          AND (role IN ('admin', 'manager') OR (? IS NOT NULL AND (role = 'order_manager' OR (role = 'branch' AND outletId = ?))))`,
      [shopId, outletId, outletId],
    );
    return rows.map((r) => r.id as number);
  }

  private async tell(
    shop: ShopFacts,
    outletId: number | null,
    m: { title: string; lines: string[]; path: string; key: string },
  ) {
    this.push.notify(shop.id, await this.staff(shop.id, outletId), {
      topic: 'orders',
      title: m.title,
      // Never who or how much: this shows on a locked screen.
      body: 'Open Company sales to see it',
      url: m.path,
      tag: m.key,
      ttlSeconds: 86_400,
      quiet: true,
    });
    if (shop.email)
      await this.jobs.enqueue(
        shop.id,
        'send_email',
        {
          to: shop.email,
          subject: m.title,
          bodyText: [...m.lines, `${ADMIN_URL}${m.path}`].join('\n\n'),
        },
        `company-alert-${shop.id}-${m.key}`,
      );
  }

  async quote(
    shop: ShopFacts,
    q: QuoteRow,
    what: 'accepted' | 'declined' | 'question',
    eventId: number,
    text: string | null,
    problem: string | null = null,
  ) {
    const title = {
      accepted: `Quote ${q.number} was accepted`,
      declined: `Quote ${q.number} was declined`,
      question: `A question about quote ${q.number}`,
    }[what];
    await this.tell(shop, q.outletId, {
      title,
      lines: [
        ...(text ? [text] : []),
        ...(problem
          ? [
              `The order could not be made yet: ${problem} Open the quote to finish it.`,
            ]
          : []),
      ],
      path: `/orders/company/quotes/${q.id}`,
      key: `quote-${q.id}-${eventId}`,
    });
  }

  async paid(
    shop: ShopFacts,
    companyId: number,
    amount: number,
    currency: string,
    unused: boolean,
  ) {
    const company = await this.core.company(shop.id, companyId);
    await this.tell(shop, null, {
      title: 'A company paid by card',
      lines: [
        `${company.name as string} paid ${formatMoney(amount, currency)}.`,
        ...(unused
          ? [
              'Part of it is not on an invoice yet. You find it at the company as unused money.',
            ]
          : []),
      ],
      path: `/orders/company/companies/${companyId}`,
      key: `company-paid-${companyId}-${Date.now()}`,
    });
  }
}
