import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { createLogger } from '../common/logging/logger';
import { sendEmailOrThrow } from '../common/email';

const logger = createLogger('MapsAlert');
const ALERT = 'maps_refused';
const DAY_MS = 24 * 60 * 60 * 1000;
// A little under a day, so an hourly run does not slip an hour later every day.
const QUIET_MS = 23 * 60 * 60 * 1000;
// The report is not signed in to, so one stray request is not a warning.
const MIN_REPORTS = 3;
const SHOPS_NAMED = 20;

const FIX: Record<string, string> = {
  BillingNotEnabledMapError:
    'Billing is off for the Google Cloud project. It stops the map on every shop.',
  OverQuotaMapError: 'The daily limit of the Google Maps key is used up.',
  InvalidKeyMapError: 'The Google Maps key is wrong or was deleted.',
  ExpiredKeyMapError: 'The Google Maps key has expired.',
  DeletedApiProjectMapError: 'The Google Cloud project was deleted.',
  ApiNotActivatedMapError: 'The Maps JavaScript API is off for the key.',
  ApiTargetBlockedMapError: 'The key is not allowed to use the Maps API.',
  RefererNotAllowedMapError:
    'The shop address below is missing from the websites the key allows.',
};

// Google refusing the map is Requital's to fix, not the shop's: Requital's own staff
// get one email a day for as long as shops keep reporting it. The shopper's page only
// ever sends the error's name and the shop's address, and waits for nothing.
@Injectable()
export class MapsAlertService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
  ) {}

  @Cron('37 * * * *')
  async hourly() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('maps-refused-alert', 600, async () => {
      await this.warnStaff();
    });
  }

  // How many people were written to.
  async warnStaff(now = new Date()): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT code, host, hitCount FROM mapserrorlog
        WHERE hitCount > 0 AND lastSeenAt >= ?
        ORDER BY code ASC, lastSeenAt DESC, host ASC`,
      [new Date(now.getTime() - DAY_MS)],
    );
    const reports = rows.reduce((n, r) => n + Number(r.hitCount), 0);
    if (reports < MIN_REPORTS) return 0;
    const staff = await this.db.query<RowDataPacket[]>(
      `SELECT email FROM platformadmin ORDER BY id ASC`,
    );
    if (staff.length === 0) return 0;

    const before = await this.claim(now);
    if (before === false) return 0;

    const byCode = new Map<string, string[]>();
    for (const r of rows)
      byCode.set(r.code as string, [
        ...(byCode.get(r.code as string) ?? []),
        r.host as string,
      ]);
    const text = [
      'Google is refusing to show the map. Shoppers can still type their address, but cannot use the map at checkout.',
      ...[...byCode].map(([code, hosts]) =>
        [
          `${code}: ${FIX[code] ?? 'Google did not accept the key.'}`,
          `Shops that reported it in the last day (${hosts.length}): ${hosts.slice(0, SHOPS_NAMED).join(', ')}${hosts.length > SHOPS_NAMED ? ', and more' : ''}`,
        ].join('\n'),
      ),
      'You get this once a day until shops stop reporting it.',
    ].join('\n\n');

    let sent = 0;
    for (const { email } of staff) {
      try {
        await sendEmailOrThrow(
          email as string,
          `Google Maps is not working on ${rows.length === 1 ? 'a shop' : 'shops'}`,
          text,
        );
        sent += 1;
      } catch (err) {
        logger.warn('maps warning not sent', {
          error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
        });
      }
    }
    logger.warn('Google refuses the map', {
      codes: [...byCode.keys()],
      hosts: rows.length,
      sent,
    });
    // Nobody got it: the next hour tries again.
    if (sent === 0) {
      await this.db.execute(
        `UPDATE platformalert SET sentAt = ? WHERE name = ? AND sentAt = ?`,
        [before, ALERT, now],
      );
    }
    return sent;
  }

  // One UPDATE decides who sends it. Returns the time before, or false when it went out
  // less than a day ago.
  private async claim(now: Date): Promise<Date | false> {
    await this.db.execute(
      `INSERT INTO platformalert (name, sentAt) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE name = name`,
      [ALERT, new Date(0)],
    );
    const [row] = await this.db.query<RowDataPacket[]>(
      `SELECT sentAt FROM platformalert WHERE name = ?`,
      [ALERT],
    );
    const claimed = await this.db.execute(
      `UPDATE platformalert SET sentAt = ? WHERE name = ? AND sentAt <= ?`,
      [now, ALERT, new Date(now.getTime() - QUIET_MS)],
    );
    return claimed.affectedRows === 1 ? (row.sentAt as Date) : false;
  }
}
