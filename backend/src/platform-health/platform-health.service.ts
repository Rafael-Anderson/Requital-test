import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { SchedulerService } from '../jobs/scheduler.service';
import { sendEmailOrThrow } from '../common/email';
import { storefrontUrl, type ShopUrlFields } from '../common/storefront-url';
import { createLogger } from '../common/logging/logger';
import { platformEnv } from '../platform-config/platform-config.store';
import { alertRecipients } from './alert-recipients';
import { asPart, shopTroubles } from './shop-checks';
import {
  certificateEnd,
  checkBackup,
  checkCertificates,
  checkDatabase,
  checkDisk,
  checkMaps,
  checkMessages,
  checkOffsite,
  checkOutcomes,
  checkOutside,
  checkPage,
  checkRestore,
  type PartCheck,
} from './health-checks';

const logger = createLogger('PlatformHealth');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DEFAULT_CONFIRMATIONS = 2;
// Good checks in a row before a problem is called over (about fifteen minutes).
export const OVER_AFTER = 3;
// The same part going wrong again and again writes this many times a day, then only
// the Health page keeps count.
export const PROBLEM_EMAILS_A_DAY = 3;
// How long an email about an open problem may stay unsent before the outside check is
// told to speak up instead (GET /health/attention).
export const UNSENT_MINUTES = 20;
const OUTCOME_DAYS = 7;
const CERTIFICATE_EVERY_MS = 6 * HOUR;
const FRESH_MS = 6 * MINUTE;

const BACKUP_DIR = () => process.env.BACKUP_DIR ?? '/home/deploy/backups';
const OUTSIDE_RUNS_URL =
  'https://api.github.com/repos/Rafael-Anderson/Requital-test/actions/workflows/outside-check.yml/runs?per_page=1&status=completed';

export interface HealthIncident {
  id: number;
  part: string;
  title: string;
  detail: string;
  startedAt: Date;
  endedAt: Date | null;
  emailed: boolean;
}

export interface HealthReport {
  checkedAt: Date;
  parts: (PartCheck & { since: Date | null })[];
  incidents: HealthIncident[];
  emailsTo: string[];
}

@Injectable()
export class PlatformHealthService {
  private last: { at: Date; parts: PartCheck[] } | null = null;
  private certificates: { at: number; check: PartCheck } | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
  ) {}

  @Cron('*/5 * * * *')
  async everyFiveMinutes(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.scheduler.runLocked('platform-health', 280, async () => {
        const parts = await this.look();
        await this.digest(parts);
        await this.notify();
      });
    } catch (err) {
      // The database is down: nothing here can be kept or sent, and the check from
      // outside is the one that says so.
      logger.error('health check did not finish', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  @Cron('19 3 * * *')
  async forgetOldOutcomes(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.db.execute(
      `DELETE FROM healthoutcome WHERE createdAt < NOW() - INTERVAL ? DAY`,
      [OUTCOME_DAYS],
    );
  }

  // Looks at every part once. Nothing is stored or sent.
  async look(now = new Date()): Promise<PartCheck[]> {
    const backups = BACKUP_DIR();
    const [
      database,
      pages,
      outcomes,
      messages,
      disk,
      certs,
      backup,
      restore,
      offsite,
      outside,
      maps,
      shops,
    ] = await Promise.all([
      checkDatabase(this.db),
      this.checkPages(),
      checkOutcomes(this.db, now),
      checkMessages(this.db, now),
      checkDisk(process.cwd()),
      this.checkCertificates(now),
      checkBackup(backups, now),
      checkRestore(backups, now),
      checkOffsite(backups, now),
      checkOutside(
        OUTSIDE_RUNS_URL,
        now,
        fetch,
        platformEnv('OUTSIDE_CHECK_URL'),
      ),
      checkMaps(this.db, now),
      shopTroubles(this.db, now),
    ]);
    const parts = [
      ...pages,
      database,
      ...outcomes,
      messages,
      disk,
      maps,
      ...shops.map(asPart),
      certs,
      backup,
      restore,
      offsite,
      outside,
    ];
    this.last = { at: now, parts };
    return parts;
  }

  private async checkPages(): Promise<PartCheck[]> {
    const live = process.env.NODE_ENV === 'production';
    const root = process.env.STOREFRONT_ROOT_DOMAIN ?? 'requital.io';
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT subdomain, domainType, customDomain, customDomainStatus FROM shop
        WHERE published = 1 ORDER BY id ASC LIMIT 1`,
    );
    return Promise.all([
      ...(shop
        ? [
            checkPage(
              'storefront',
              'Shop fronts',
              storefrontUrl(shop as ShopUrlFields, '/'),
              fetch,
            ),
          ]
        : []),
      checkPage(
        'admin',
        'Admin',
        `${process.env.ADMIN_URL ?? 'http://localhost:3001'}/login`,
        fetch,
      ),
      // Only the live server has these addresses.
      ...(live
        ? [
            checkPage('site', root, `https://${root}`, fetch),
            checkPage('api', 'API', `https://api.${root}/health/ready`, fetch),
          ]
        : []),
    ]);
  }

  // Certificates last for weeks, so every site is looked at a few times a day.
  private async checkCertificates(now: Date): Promise<PartCheck> {
    if (process.env.NODE_ENV !== 'production') {
      return checkCertificates([], now, certificateEnd);
    }
    if (
      this.certificates?.check.ok &&
      now.getTime() - this.certificates.at < CERTIFICATE_EVERY_MS
    ) {
      return this.certificates.check;
    }
    const root = process.env.STOREFRONT_ROOT_DOMAIN ?? 'requital.io';
    const shops = await this.db.query<RowDataPacket[]>(
      `SELECT subdomain, customDomain, domainType, customDomainStatus FROM shop
        WHERE published = 1 ORDER BY id ASC`,
    );
    const own = shops
      .filter(
        (s) =>
          s.domainType === 'custom' &&
          s.customDomainStatus === 'verified' &&
          s.customDomain,
      )
      .map((s) => s.customDomain as string);
    const hosts = [
      root,
      `admin.${root}`,
      `api.${root}`,
      // One name stands for every shop: they share one certificate.
      ...(shops[0] ? [`${shops[0].subdomain as string}.${root}`] : []),
      ...own,
    ];
    const check = await checkCertificates(hosts, now, certificateEnd);
    this.certificates = { at: now.getTime(), check };
    return check;
  }

  // Turns what was seen into problems that start and end.
  async digest(parts: PartCheck[], now = new Date()): Promise<void> {
    const counted = parts.filter((p) => p.alert !== false && p.ok !== null);
    for (const p of counted) {
      await this.db.execute(
        `INSERT INTO platformhealthpart (part, badStreak, goodStreak, checkedAt)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           badStreak = IF(VALUES(badStreak) = 1, badStreak + 1, 0),
           goodStreak = IF(VALUES(goodStreak) = 1, goodStreak + 1, 0),
           checkedAt = VALUES(checkedAt)`,
        [p.part, p.ok ? 0 : 1, p.ok ? 1 : 0, now],
      );
    }
    const streaks = new Map(
      (
        await this.db.query<RowDataPacket[]>(
          `SELECT part, badStreak, goodStreak FROM platformhealthpart`,
        )
      ).map((r) => [r.part as string, r]),
    );
    for (const p of counted) {
      const streak = streaks.get(p.part);
      if (!streak) continue;
      if (
        !p.ok &&
        Number(streak.badStreak) >= (p.confirmations ?? DEFAULT_CONFIRMATIONS)
      ) {
        await this.start(p, now);
      } else if (p.ok && Number(streak.goodStreak) >= OVER_AFTER) {
        await this.end(p.part, now);
      }
    }
    // A provider nobody has asked for a day is no longer listed: nothing says it is
    // still broken, so its problem is over. A shop's own problem is listed only while
    // it is there.
    const seen = new Set(parts.map((p) => p.part));
    const open = await this.db.query<RowDataPacket[]>(
      `SELECT part FROM platformincident WHERE openPart LIKE 'payment:%' OR openPart LIKE 'shop:%'`,
    );
    for (const r of open) {
      if (!seen.has(r.part as string)) await this.end(r.part as string, now);
    }
  }

  private async start(p: PartCheck, now: Date): Promise<void> {
    const [today] = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM platformincident
        WHERE part = ? AND openPart IS NULL AND quiet = 0 AND startedAt >= ?`,
      [p.part, new Date(now.getTime() - 24 * HOUR)],
    );
    try {
      await this.db.execute(
        `INSERT INTO platformincident (part, openPart, title, detail, startedAt, quiet)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          p.part,
          p.part,
          p.label,
          p.text.slice(0, 1000),
          now,
          Number(today.n) >= PROBLEM_EMAILS_A_DAY ? 1 : 0,
        ],
      );
    } catch (err) {
      // Already open: one problem, one email.
      if (!isDuplicateKeyError(err)) throw err;
    }
  }

  private async end(part: string, now: Date): Promise<void> {
    await this.db.execute(
      `UPDATE platformincident SET openPart = NULL, endedAt = ? WHERE openPart = ?`,
      [now, part],
    );
  }

  // One email for the problems that began, one for the problems that ended. Problems
  // that began together arrive together. Returns how many emails left.
  async notify(now = new Date()): Promise<number> {
    // Over before anyone could be told: the "it's over" email says it all.
    await this.db.execute(
      `UPDATE platformincident SET startNotifiedAt = ?
        WHERE startNotifiedAt IS NULL AND endedAt IS NOT NULL AND quiet = 0`,
      [now],
    );
    const to = await this.recipients();
    if (to.length === 0) return 0;
    let sent = 0;
    for (const kind of ['start', 'end'] as const) {
      const claimed = await this.claim(kind, now);
      if (claimed.length === 0) continue;
      const ok = await this.send(to, ...this.compose(kind, claimed));
      if (ok) {
        sent += 1;
        continue;
      }
      // Nobody got it: the next check tries again.
      await this.db.execute(
        `UPDATE platformincident SET ${kind}NotifiedAt = NULL
          WHERE id IN (${claimed.map(() => '?').join(', ')}) AND ${kind}NotifiedAt = ?`,
        [...claimed.map((c) => c.id), now],
      );
    }
    return sent;
  }

  private async claim(
    kind: 'start' | 'end',
    now: Date,
  ): Promise<HealthIncident[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, part, title, detail, startedAt, endedAt FROM platformincident
        WHERE ${kind}NotifiedAt IS NULL AND quiet = 0
          ${kind === 'end' ? 'AND endedAt IS NOT NULL' : ''}
        ORDER BY id ASC`,
    );
    const mine: HealthIncident[] = [];
    for (const r of rows) {
      const res = await this.db.execute(
        `UPDATE platformincident SET ${kind}NotifiedAt = ?
          WHERE id = ? AND ${kind}NotifiedAt IS NULL`,
        [now, r.id as number],
      );
      if (res.affectedRows === 1) mine.push(r as unknown as HealthIncident);
    }
    return mine;
  }

  private compose(
    kind: 'start' | 'end',
    incidents: HealthIncident[],
  ): [string, string] {
    const names = incidents.map((i) => i.title).join(', ');
    const link = `${process.env.ADMIN_URL ?? 'https://admin.requital.io'}/platform/health`;
    if (kind === 'start') {
      return [
        `Problem: ${names}`,
        [
          ...incidents.map((i) => `${i.title}\n${i.detail}`),
          `See how everything is doing: ${link}`,
          'You get one email when a problem starts and one when it is over.',
        ].join('\n\n'),
      ];
    }
    return [
      `Over: ${names}`,
      [
        ...incidents.map((i) => {
          const minutes = Math.max(
            1,
            Math.round(
              ((i.endedAt as Date).getTime() - i.startedAt.getTime()) / MINUTE,
            ),
          );
          const long =
            minutes < 90
              ? `${minutes} minutes`
              : `${Math.round(minutes / 60)} hours`;
          // A shop's problem can also end because nobody tried any more.
          return i.part.startsWith('shop:')
            ? `${i.title}: no longer a problem. It lasted about ${long}.`
            : `${i.title} is working again. It lasted about ${long}.`;
        }),
        `See how everything is doing: ${link}`,
      ].join('\n\n'),
    ];
  }

  private async send(
    to: string[],
    subject: string,
    text: string,
  ): Promise<boolean> {
    let reached = false;
    for (const address of to) {
      try {
        // Sent at once, not through the message queue: a stuck queue is one of the
        // things this has to report.
        await sendEmailOrThrow(address, subject, text);
        reached = true;
      } catch (err) {
        logger.error('health email not sent', {
          error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
        });
      }
    }
    return reached;
  }

  recipients(): Promise<string[]> {
    return alertRecipients(this.db);
  }

  async sendTest(): Promise<{ sent: boolean }> {
    return {
      sent: await this.send(
        await this.recipients(),
        'Test: Requital can reach you',
        'This is a test. When something breaks you get an email like this one, and another when it is over.',
      ),
    };
  }

  // True while a problem is open that nobody could be told about.
  async needsAttention(now = new Date()): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM platformincident
        WHERE openPart IS NOT NULL AND startNotifiedAt IS NULL AND quiet = 0 AND startedAt < ?
        LIMIT 1`,
      [new Date(now.getTime() - UNSENT_MINUTES * MINUTE)],
    );
    return rows.length > 0;
  }

  async report(again: boolean, now = new Date()): Promise<HealthReport> {
    if (
      again ||
      !this.last ||
      now.getTime() - this.last.at.getTime() > FRESH_MS
    ) {
      await this.look(now);
    }
    const { at, parts } = this.last as { at: Date; parts: PartCheck[] };
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, part, title, detail, startedAt, endedAt, openPart, startNotifiedAt
         FROM platformincident ORDER BY openPart IS NULL, id DESC LIMIT 30`,
    );
    const open = new Map(
      rows
        .filter((r) => r.openPart !== null)
        .map((r) => [r.part as string, r.startedAt as Date]),
    );
    return {
      checkedAt: at,
      parts: parts.map((p) => ({ ...p, since: open.get(p.part) ?? null })),
      incidents: rows.map((r) => ({
        id: r.id as number,
        part: r.part as string,
        title: r.title as string,
        detail: r.detail as string,
        startedAt: r.startedAt as Date,
        endedAt: r.endedAt as Date | null,
        emailed: r.startNotifiedAt !== null,
      })),
      emailsTo: await this.recipients(),
    };
  }
}
