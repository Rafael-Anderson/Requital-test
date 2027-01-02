import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { createLogger } from '../common/logging/logger';
import { isLockConflict } from '../database/mysql-errors';
import type { Source } from './paper-docs';

const logger = createLogger('Books');

// "Something happened to this paper", written on the same transaction as the thing itself.
// A job works out later what that means for the books. For a shop without books it is one
// look at a primary key.
//
// It never stops an order, a payment or the till: if it cannot be written the nightly check
// finds the paper by itself. `event` is a fixed word for what happens once ("delivered"),
// and carries a number or a time for what can happen again.
export async function noteForBooks(
  conn: PoolConnection,
  shopId: number,
  source: Source,
  sourceId: number,
  event: string,
  at: Date = new Date(),
): Promise<void> {
  try {
    const [on] = await conn.query<RowDataPacket[]>(
      `SELECT 1 FROM booksetting WHERE shopId = ? AND active = 1`,
      [shopId],
    );
    if (!on.length) return;
    await conn.query(
      `INSERT IGNORE INTO bookevent (shopId, source, sourceId, event, happenedAt) VALUES (?, ?, ?, ?, ?)`,
      [shopId, source, sourceId, event.slice(0, 60), at],
    );
  } catch (err) {
    // MySQL ended the whole transaction: whoever runs it has to know.
    if (isLockConflict(err)) throw err;
    logger.error('Could not note an event for the books', {
      source,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export const again = (word: string, at: Date = new Date()) =>
  `${word}:${at.getTime()}`;
