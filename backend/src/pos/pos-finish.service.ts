import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { PosPaymentsService } from './pos-payments.service';

const logger = createLogger('PosFinish');

// A bill that was paid while its order could not be made (the server stopped in between).
// The till finishes it on the next look; this does it when nobody looks.
@Injectable()
export class PosFinishService {
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly payments: PosPaymentsService,
  ) {}

  @Interval(60_000)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || this.running) return;
    this.running = true;
    try {
      await this.sweep();
    } catch (error) {
      logger.warn('unfinished sales sweep failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });
    } finally {
      this.running = false;
    }
  }

  async sweep(shopId?: number): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT t.shopId, t.clientKey, t.closedByUserId FROM postab t
        WHERE t.status = 'closing' AND t.closedAt < NOW(3) - INTERVAL 30 SECOND${shopId ? ' AND t.shopId = ?' : ''}
        ORDER BY t.id LIMIT 20`,
      shopId ? [shopId] : [],
    );
    let done = 0;
    for (const r of rows) {
      try {
        await this.payments.finish(
          {
            shopId: r.shopId as number,
            userId: (r.closedByUserId as number | null) ?? 0,
            role: 'admin',
            outletId: null,
            systemActorLabel: 'Point of sale',
          },
          r.clientKey as string,
        );
        done += 1;
      } catch {
        // Already logged; the next round tries again.
      }
    }
    return done;
  }
}
