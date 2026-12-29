import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { shopDay } from '../buying/buying-rules';
import { createLogger } from '../common/logging/logger';
import { FeaturesService } from '../features/features.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { CompanyChargesService } from './company-charges.service';
import { CompanyCoreService } from './company-core.service';
import { CompanyPapersService } from './company-papers.service';
import { addDays } from './company-rules';
import { QuotesService } from './quotes.service';
import { StandingOrdersService } from './standing-orders.service';

const logger = createLogger('CompanyJobs');
const FROM_HOUR = 9;
const TO_HOUR = 18;
// A step is for its own day. After a day without a server it still goes; later it does not.
const LATE_DAYS = 2;

const hourIn = (timezone: string, now: Date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );

// What company sales does by itself: quotes run out, the next repeating orders are put on
// the list, card pages that never came back are asked about, and the reminders a shop
// switched on are sent, in the daytime.
@Injectable()
export class CompanyJobsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly features: FeaturesService,
    private readonly core: CompanyCoreService,
    private readonly quotes: QuotesService,
    private readonly standing: StandingOrdersService,
    private readonly charges: CompanyChargesService,
    private readonly papers: CompanyPapersService,
  ) {}

  @Cron('7 * * * *')
  async hourly() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('company-sales-hourly', 1800, async () => {
      await this.run();
    });
  }

  @Cron('*/10 * * * *')
  async payments() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('company-charge-sweep', 600, async () => {
      await this.charges.sweep();
    });
  }

  async run(now = new Date(), onlyShopId?: number) {
    await this.standing.prepare(onlyShopId, now);
    const shops = await this.core.pool(
      `SELECT s.id, s.timezone FROM shop s WHERE s.suspendedAt IS NULL AND s.practiceOfShopId IS NULL
          AND EXISTS (SELECT 1 FROM company c WHERE c.shopId = s.id)${onlyShopId === undefined ? '' : ' AND s.id = ?'}`,
      onlyShopId === undefined ? [] : [onlyShopId],
    );
    for (const s of shops) {
      const shopId = s.id as number;
      if (!(await this.features.isEnabled(shopId, 'company_sales'))) continue;
      const today = shopDay(s.timezone as string, now);
      try {
        await this.quotes.expire([{ id: shopId, today }]);
        const hour = hourIn(s.timezone as string, now);
        if (hour < FROM_HOUR || hour >= TO_HOUR) continue;
        await this.quoteReminders(shopId, today);
        await this.dueReminders(shopId, today, s.timezone as string);
      } catch (err) {
        logger.error('company sales jobs failed for a shop', {
          shopId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // Once for each version, some days before it runs out.
  private async quoteReminders(shopId: number, today: string) {
    const { quoteReminderDays: days } = await this.core.settings(shopId);
    if (days === null) return;
    const rows = await this.core.pool(
      `SELECT q.id, q.version, COALESCE(p.email, c.email) AS email FROM quote q JOIN company c ON c.id = q.companyId
         JOIN quoteversion v ON v.quoteId = q.id AND v.version = q.version
         LEFT JOIN companyperson p ON p.id = q.personId
        WHERE q.shopId = ? AND q.state IN ('sent', 'seen') AND q.validUntil BETWEEN ? AND ?
          AND (q.remindedVersion IS NULL OR q.remindedVersion <> q.version) AND c.noReminders = 0
          AND v.sentTo IS NOT NULL AND q.sentAt < NOW(3) - INTERVAL 20 HOUR
          AND COALESCE(p.email, c.email) IS NOT NULL LIMIT 200`,
      [shopId, today, addDays(today, days)],
    );
    for (const q of rows) {
      const mine = await this.db.transaction(async (conn) => {
        const [res] = await conn.query(
          `UPDATE quote SET remindedVersion = version, updatedAt = updatedAt WHERE id = ? AND shopId = ? AND version = ? AND (remindedVersion IS NULL OR remindedVersion <> version)`,
          [q.id, shopId, q.version],
        );
        if ((res as { affectedRows: number }).affectedRows !== 1) return false;
        await this.quotes.event(
          conn,
          { id: q.id as number, shopId, version: q.version as number },
          'reminded',
          { text: q.email as string },
        );
        return true;
      });
      if (!mine) continue;
      await this.papers.queue(shopId, {
        paper: 'quote',
        id: q.id as number,
        email: q.email as string,
        message: null,
        why: 'reminder',
      });
    }
  }

  // Each step once for each invoice, and never for a day before the step was turned on.
  private async dueReminders(shopId: number, today: string, timezone: string) {
    const steps = await this.core.pool(
      `SELECT days, subject, body, turnedOnAt FROM duereminderstep WHERE shopId = ? AND isOn = 1 AND turnedOnAt IS NOT NULL`,
      [shopId],
    );
    for (const step of steps) {
      const days = step.days as number;
      const since = shopDay(timezone, step.turnedOnAt as Date);
      // The day of the step for an invoice is dueOn + days.
      const first = [addDays(today, -LATE_DAYS), since].sort().pop()!;
      const rows = await this.core.pool(
        `SELECT i.id, COALESCE((SELECT p.email FROM companyperson p WHERE p.companyId = c.id AND p.getsInvoices = 1 AND p.email IS NOT NULL ORDER BY p.id LIMIT 1),
                               i.sentTo, c.email) AS email
           FROM companyinvoice i JOIN company c ON c.id = i.companyId
          WHERE i.shopId = ? AND i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0
            AND i.dueOn BETWEEN ? AND ? AND c.noReminders = 0
            AND NOT EXISTS (SELECT 1 FROM duereminder d WHERE d.invoiceId = i.id AND d.days = ?) LIMIT 500`,
        [shopId, addDays(first, -days), addDays(today, -days), days],
      );
      for (const i of rows) {
        if (!i.email) continue;
        const claim = await this.db.execute(
          `INSERT IGNORE INTO duereminder (shopId, invoiceId, days, sentTo) VALUES (?, ?, ?, ?)`,
          [shopId, i.id, days, i.email],
        );
        if (claim.affectedRows !== 1) continue;
        await this.papers.queue(shopId, {
          paper: 'invoice',
          id: i.id as number,
          email: i.email as string,
          subject: step.subject as string,
          message: step.body as string,
          why: 'reminder',
        });
      }
    }
  }
}
