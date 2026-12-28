import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { createLogger } from '../common/logging/logger';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { diskHasRoom, serverIsQuiet } from './photo-sizes';
import { StorageService } from './storage.service';

const logger = createLogger('PhotoSizesSweep');
const WORK_MS = 8 * 60_000;
const REST_MS = 6 * 60 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Makes the smaller copies of photos that were there before photo-sizes.ts, and of
// any that an upload missed. Only photos a shopper can see today, in published
// shops. One at a time, only while the server is quiet and the disk has room; it
// stops after a few minutes and goes on at the next tick.
@Injectable()
export class PhotoSizesSweepService {
  private restUntil = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly scheduler: SchedulerService,
  ) {}

  @Cron('7,17,27,37,47,57 * * * *')
  async tick() {
    if (process.env.NODE_ENV === 'test' || Date.now() < this.restUntil) return;
    await this.scheduler.runLocked('photo-sizes', 900, () => this.run());
  }

  async run(until = Date.now() + WORK_MS, pause = 250): Promise<void> {
    let made = 0;
    for (const key of await this.photosShown()) {
      while (!serverIsQuiet() && Date.now() < until && pause) await sleep(15_000);
      if (Date.now() >= until) {
        logger.info('smaller photos made, more to do', { made });
        return;
      }
      if (!(await diskHasRoom())) {
        logger.warn('smaller photos stopped: the disk is filling up', { made });
        break;
      }
      const did = await this.storage.sizes
        .prepare(key)
        .catch(() => 'skipped' as const);
      if (did === 'made') {
        made++;
        await sleep(pause);
      }
    }
    this.restUntil = Date.now() + REST_MS;
    if (made) logger.info('smaller photos made, all done', { made });
  }

  // The pages' own pictures first, then the products.
  async photosShown(): Promise<string[]> {
    const live = 's.published = 1';
    const own = await this.db.query<RowDataPacket[]>(
      `SELECT c.image AS a, c.icon AS b FROM collection c JOIN shop s ON s.id = c.shopId WHERE ${live}
       UNION SELECT b.logoUrl, NULL FROM brand b JOIN shop s ON s.id = b.shopId WHERE ${live}
       UNION SELECT s.logoUrl, NULL FROM shop s WHERE ${live}
       UNION SELECT i.url, NULL FROM bannerimage i JOIN shop s ON s.id = i.shopId WHERE ${live}
       UNION SELECT t.logoUrl, t.footerLogoUrl FROM themesettings t JOIN shop s ON s.id = t.shopId WHERE ${live}
       UNION SELECT t.bannerUrl, NULL FROM themesettings t JOIN shop s ON s.id = t.shopId WHERE ${live}
       UNION SELECT l.logoUrl, l.backgroundUrl FROM biolinkpageconfig l JOIN shop s ON s.id = l.shopId WHERE ${live}`,
    );
    const looks = await this.db.query<RowDataPacket[]>(
      `SELECT CAST(t.publishedConfig AS CHAR) AS look FROM theme t JOIN shop s ON s.id = t.shopId
       WHERE ${live} AND t.isPublished = 1 AND t.deletedAt IS NULL AND t.publishedConfig IS NOT NULL`,
    );
    const products = await this.db.query<RowDataPacket[]>(
      `SELECT p.thumbnail AS a, i.url AS b FROM product p JOIN shop s ON s.id = p.shopId
       LEFT JOIN productimage i ON i.productId = p.id
       WHERE ${live} AND p.status = 'Available' ORDER BY p.id DESC`,
    );
    const keys = new Set<string>();
    const add = (url: unknown) => {
      const at = typeof url === 'string' ? /^\/uploads\/([^?#]+)/.exec(url) : null;
      if (at) keys.add(at[1]);
    };
    for (const r of own) [r.a, r.b].forEach(add);
    for (const r of looks)
      for (const m of String(r.look).match(/\/uploads\/[\w./-]+/g) ?? []) add(m);
    for (const r of products) [r.a, r.b].forEach(add);
    return [...keys];
  }
}
