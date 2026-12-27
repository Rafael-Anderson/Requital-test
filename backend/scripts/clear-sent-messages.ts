// Removes the text of emails and WhatsApp messages that were already sent, in small
// batches. The row stays (who it was for, its subject, when it was sent). Messages that
// wait, retry or failed are never touched: only status 'completed' is read or written.
// New messages lose their text the moment they are sent (jobs/job-payload-scrub.ts);
// this is for the ones sent before that. Safe to run again. Prints counts only.
//
// Usage: npx ts-node -r tsconfig-paths/register scripts/clear-sent-messages.ts
import 'dotenv/config';
import {
  createPool,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from 'mysql2/promise';
import { scrubMessagePayload } from '../src/jobs/job-payload-scrub';

const TYPES = `('send_email', 'send_merchant_whatsapp_alert')`;
const HAS_TEXT = `JSON_EXTRACT(payload, '$.scrubbed') IS NULL`;

export interface SentMessageCounts {
  sent: number;
  sentWithText: number;
  other: number;
  otherWithText: number;
}

export async function countMessages(pool: Pool): Promise<SentMessageCounts> {
  const [[r]] = await pool.query<RowDataPacket[]>(
    `SELECT IFNULL(SUM(status = 'completed'), 0) AS sent,
            IFNULL(SUM(status = 'completed' AND ${HAS_TEXT}), 0) AS sentWithText,
            IFNULL(SUM(status <> 'completed'), 0) AS other,
            IFNULL(SUM(status <> 'completed' AND ${HAS_TEXT}), 0) AS otherWithText
       FROM job WHERE type IN ${TYPES}`,
  );
  return {
    sent: Number(r.sent),
    sentWithText: Number(r.sentWithText),
    other: Number(r.other),
    otherWithText: Number(r.otherWithText),
  };
}

export async function clearSentMessages(
  pool: Pool,
  { batch = 200, pauseMs = 200, afterId = 0 } = {},
): Promise<{ cleared: number; batches: number }> {
  let after = afterId;
  let cleared = 0;
  let batches = 0;
  for (;;) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, payload FROM job
        WHERE id > ? AND status = 'completed' AND type IN ${TYPES} AND ${HAS_TEXT}
        ORDER BY id LIMIT ?`,
      [after, batch],
    );
    if (rows.length === 0) return { cleared, batches };
    for (const row of rows) {
      after = Number(row.id);
      const payload: unknown =
        typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      const scrubbed = scrubMessagePayload(payload);
      if (scrubbed === payload) continue;
      const [res] = await pool.query<ResultSetHeader>(
        `UPDATE job SET payload = ? WHERE id = ? AND status = 'completed'`,
        [JSON.stringify(scrubbed), after],
      );
      cleared += res.affectedRows;
    }
    batches += 1;
    await new Promise((r) => setTimeout(r, pauseMs));
  }
}

const line = (when: string, c: SentMessageCounts) =>
  `sent messages ${when}: sent=${c.sent} sentWithText=${c.sentWithText} notSent=${c.other} notSentWithText=${c.otherWithText}`;

async function main() {
  const pool = createPool({
    uri: process.env.DATABASE_URL,
    connectionLimit: 1,
  });
  try {
    console.log(line('before', await countMessages(pool)));
    const { cleared, batches } = await clearSentMessages(pool);
    console.log(`sent messages cleared: rows=${cleared} batches=${batches}`);
    console.log(line('after', await countMessages(pool)));
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.log(
      `sent messages: FAIL (${e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error'})`,
    );
    process.exitCode = 1;
  });
}
