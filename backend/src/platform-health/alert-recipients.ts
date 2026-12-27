import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import { platformEnv } from '../platform-config/platform-config.store';

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// Who Requital writes to when something breaks: ALERT_EMAILS when set, otherwise every
// platform admin.
export async function alertRecipients(db: DatabaseService): Promise<string[]> {
  const chosen = (platformEnv('ALERT_EMAILS') ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter((e) => EMAIL.test(e));
  if (chosen.length) return chosen;
  const rows = await db.query<RowDataPacket[]>(
    `SELECT email FROM platformadmin ORDER BY id ASC`,
  );
  return rows.map((r) => r.email as string);
}
