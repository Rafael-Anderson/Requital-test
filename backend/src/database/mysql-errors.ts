interface MysqlError extends Error {
  errno: number;
}

const isMysqlError = (e: unknown): e is MysqlError =>
  e instanceof Error && typeof (e as MysqlError).errno === 'number';

// Replaces Prisma's P2002 (unique constraint violation).
export const isDuplicateKeyError = (e: unknown) =>
  isMysqlError(e) && e.errno === 1062;

// Replaces Prisma's P2034 (write conflict / deadlock).
export const isLockConflict = (e: unknown) =>
  isMysqlError(e) && (e.errno === 1213 || e.errno === 1205);

// Runs a whole transaction again when MySQL ended it to break a deadlock. Only
// for a callback that starts from scratch each time and has no outside effects.
export async function retryOnLockConflict<T>(
  run: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isLockConflict(error)) throw error;
    }
  }
}
