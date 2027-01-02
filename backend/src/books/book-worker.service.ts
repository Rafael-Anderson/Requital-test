import { Injectable } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { createLogger } from '../common/logging/logger';
import { DatabaseService } from '../database/database.service';
import { isLockConflict } from '../database/mysql-errors';
import { SchedulerService } from '../jobs/scheduler.service';
import { BookCheckService } from './book-check.service';
import { BookCoreService } from './book-core.service';
import { addMonths, BookProblem, lastDayOfMonth } from './book-lines';
import { BookPostingService, type BookEvent } from './book-posting.service';
import { MOVEMENTS, SCANS, scanSql } from './book-scan';
import { CostsService } from './costs.service';
import type { Source } from './paper-docs';

const logger = createLogger('Books');
const EVERY_MS = 20_000;
// How long one worker may keep a shop. It is renewed while it works.
const LEASE_MS = 120_000;
const BATCH = 200;
const TRIES = 5;
const WAIT_S = [30, 120, 600, 3600];
// Two movements can be written at the same moment and become visible in the other order.
const LOOK_BACK = 1000;

interface Found extends RowDataPacket {
  sourceId: number;
  event: string;
  happenedAt: Date;
}

const BROKEN =
  'We could not put this in your books. It is not lost: press Try again, and tell us if it stays.';

// Turns events into entries, one shop at a time.
@Injectable()
export class BookWorkerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BookCoreService,
    private readonly posting: BookPostingService,
    private readonly costs: CostsService,
    private readonly check: BookCheckService,
    private readonly scheduler: SchedulerService,
  ) {}

  @Interval(EVERY_MS)
  async tick() {
    if (process.env.NODE_ENV === 'test') return;
    const until = Date.now() + EVERY_MS;
    for (const id of await this.shops()) {
      if (Date.now() > until) return;
      await this.run(id, until).catch((err: unknown) =>
        logger.error('The books of a shop could not be worked on', {
          shopId: id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  // Right after somebody did something in the books. It never makes their request fail.
  async soon(shopId: number) {
    await this.run(shopId, Date.now() + 1500).catch((err: unknown) =>
      logger.error('The books of a shop could not be worked on', {
        shopId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  // At night everything is looked at once more, in the shop's own night.
  @Cron('23 * * * *')
  async nightly() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('books-nightly', 3000, async () => {
      for (const id of await this.shops()) {
        const shop = await this.core.shop(id);
        const hour = Number(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: shop.timezone,
            hour: '2-digit',
            hourCycle: 'h23',
          }).format(new Date()),
        );
        const [w] = await this.db.query<RowDataPacket[]>(
          `SELECT DATE_FORMAT(lastCheckDay, '%Y-%m-%d') AS day FROM bookwork WHERE shopId = ?`,
          [id],
        );
        if (hour < 2 || hour > 6 || w?.day === shop.today) continue;
        await this.night(id).catch((err: unknown) =>
          logger.error('The nightly check of the books failed', {
            shopId: id,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    });
  }

  async night(shopId: number) {
    await this.scan(shopId, new Date(Date.now() - 3 * 86_400_000));
    await this.run(shopId, Date.now() + 10 * 60_000);
    return this.check.run(shopId);
  }

  private async shops(): Promise<number[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT b.shopId FROM booksetting b JOIN shop s ON s.id = b.shopId LEFT JOIN bookwork w ON w.shopId = b.shopId
        WHERE b.active = 1 AND s.practiceOfShopId IS NULL ORDER BY w.lastRunAt IS NOT NULL, w.lastRunAt`,
    );
    return rows.map((r) => r.shopId as number);
  }

  // Works until nothing is left or the time is over. Says how many events it did.
  async run(shopId: number, until = Date.now() + 60_000): Promise<number> {
    const mine = new Date(Date.now() + LEASE_MS);
    const got = await this.db.execute(
      `UPDATE bookwork SET lockedUntil = ?, lastRunAt = NOW(3) WHERE shopId = ? AND (lockedUntil IS NULL OR lockedUntil < NOW(3))`,
      [mine, shopId],
    );
    if (!got.affectedRows) return 0;
    let done = 0;
    try {
      await this.catchUp(shopId);
      await this.movements(shopId);
      await this.schedules(shopId);
      let renewed = Date.now();
      for (;;) {
        const events = await this.db.query<(BookEvent & RowDataPacket)[]>(
          `SELECT id, shopId, source, sourceId, event, happenedAt FROM bookevent
            WHERE shopId = ? AND state = 'waiting' AND nextTryAt <= NOW(3)
            ORDER BY happenedAt, id LIMIT ${BATCH}`,
          [shopId],
        );
        for (const e of events) {
          await this.one(e);
          done += 1;
          if (Date.now() > until) return done;
          if (Date.now() - renewed > LEASE_MS / 4) {
            renewed = Date.now();
            await this.db.execute(
              `UPDATE bookwork SET lockedUntil = ? WHERE shopId = ?`,
              [new Date(renewed + LEASE_MS), shopId],
            );
          }
        }
        if (events.length < BATCH) return done;
      }
    } finally {
      await this.db.execute(
        `UPDATE bookwork SET lockedUntil = NULL WHERE shopId = ?`,
        [shopId],
      );
    }
  }

  private async one(e: BookEvent) {
    try {
      await this.posting.post(e);
    } catch (err) {
      const said = err instanceof BookProblem;
      const [now] = await this.db.query<RowDataPacket[]>(
        `SELECT tries FROM bookevent WHERE id = ?`,
        [e.id],
      );
      const tries = ((now?.tries as number | undefined) ?? 0) + 1;
      const stop = said || tries >= TRIES;
      const wait = isLockConflict(err) ? 5 : (WAIT_S[tries - 1] ?? 3600);
      await this.db.execute(
        `UPDATE bookevent SET tries = ?, state = ?, problem = ?, nextTryAt = DATE_ADD(NOW(3), INTERVAL ? SECOND)
          WHERE id = ? AND state = 'waiting'`,
        [
          tries,
          stop ? 'problem' : 'waiting',
          said ? err.message.slice(0, 300) : stop ? BROKEN : null,
          wait,
          e.id,
        ],
      );
      if (!said)
        logger.error('An event could not be put in the books', {
          shopId: e.shopId,
          source: e.source,
          event: e.event.split(':')[0],
          tries,
          error: err instanceof Error ? err.message : String(err),
        });
    }
  }

  // The first time: everything from the first day until "Start" was pressed.
  private async catchUp(shopId: number) {
    const [w] = await this.db.query<RowDataPacket[]>(
      `SELECT caughtUpAt FROM bookwork WHERE shopId = ?`,
      [shopId],
    );
    if (w.caughtUpAt !== null) return;
    await this.scan(shopId, new Date(0));
    await this.db.execute(
      `UPDATE bookwork SET caughtUpAt = NOW(3) WHERE shopId = ?`,
      [shopId],
    );
  }

  // Everything that happened since a moment, for the start and for the nightly check.
  async scan(shopId: number, from: Date) {
    const shop = await this.core.shop(shopId);
    if (!shop.startDate) return;
    const start = this.core.startOf(shop.startDate, shop.timezone);
    const since = from > start ? from : start;
    for (const s of SCANS)
      await this.noteAll(
        shopId,
        s.source,
        await this.db.query<Found[]>(scanSql(s), [shopId, since]),
      );
  }

  // The unique key counts each one once; most of these are there already.
  private async noteAll(
    shopId: number,
    source: Source,
    rows: Pick<Found, 'sourceId' | 'event' | 'happenedAt'>[],
  ) {
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500);
      await this.db.execute(
        `INSERT IGNORE INTO bookevent (shopId, source, sourceId, event, happenedAt) VALUES ${part.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        part.flatMap((r) => [
          shopId,
          source,
          r.sourceId,
          r.event,
          r.happenedAt,
        ]),
      );
    }
  }

  private async movements(shopId: number) {
    const shop = await this.core.shop(shopId);
    if (!shop.startDate) return;
    const [w] = await this.db.query<RowDataPacket[]>(
      `SELECT lastMovementId FROM bookwork WHERE shopId = ?`,
      [shopId],
    );
    const last = w.lastMovementId as number;
    // Only as far as we can see now: what comes later is for the next time.
    const [top] = await this.db.query<RowDataPacket[]>(
      `SELECT MAX(id) AS id FROM stockmovement WHERE shopId = ?`,
      [shopId],
    );
    const max = (top?.id as number | null) ?? 0;
    await this.noteAll(
      shopId,
      'movement',
      await this.db.query<Found[]>(MOVEMENTS, [
        shopId,
        Math.max(0, last - LOOK_BACK),
        this.core.startOf(shop.startDate, shop.timezone),
      ]),
    );
    await this.db.execute(
      `UPDATE bookwork SET lastMovementId = GREATEST(lastMovementId, ?) WHERE shopId = ?`,
      [max, shopId],
    );
  }

  // Costs that repeat, and a month that is over for what is spread or loses value.
  private async schedules(shopId: number) {
    const shop = await this.core.shop(shopId);
    if (!shop.startDate) return;
    await this.costs.makeRepeating(shop);
    const from = shop.startDate.slice(0, 7);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT 'spread' AS source, id, firstMonth AS month, months FROM spreadcost WHERE shopId = ? AND voidedAt IS NULL
       UNION ALL
       SELECT 'asset', id, DATE_FORMAT(boughtOn, '%Y-%m'), months FROM asset WHERE shopId = ? AND voidedAt IS NULL AND soldOn IS NULL`,
      [shopId, shopId],
    );
    for (const r of rows) {
      const ends: Pick<Found, 'sourceId' | 'event' | 'happenedAt'>[] = [];
      for (let i = 0; i < (r.months as number); i += 1) {
        const month = addMonths(r.month as string, i);
        const last = lastDayOfMonth(month);
        if (last >= shop.today) break;
        if (month < from) continue;
        ends.push({
          sourceId: r.id as number,
          event: `m:${month}`,
          happenedAt: this.noon(last, shop.timezone),
        });
      }
      await this.noteAll(shopId, r.source as Source, ends);
    }
  }

  private noon(day: string, timezone: string) {
    return new Date(this.core.startOf(day, timezone).getTime() + 43_200_000);
  }
}
