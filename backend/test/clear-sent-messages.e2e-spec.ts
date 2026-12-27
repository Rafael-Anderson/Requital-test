import 'dotenv/config';
import {
  createPool,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from 'mysql2/promise';
import {
  clearSentMessages,
  countMessages,
} from '../scripts/clear-sent-messages';

describe('Text of messages that were already sent', () => {
  let pool: Pool;
  let shopId: number;
  const run = `csm-${Date.now()}`;

  beforeAll(async () => {
    pool = createPool({ uri: process.env.DATABASE_URL, connectionLimit: 2 });
    const [res] = await pool.query<ResultSetHeader>(
      `INSERT INTO shop (name, subdomain, updatedAt) VALUES (?, ?, NOW())`,
      [run, run],
    );
    shopId = res.insertId;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM shop WHERE id = ?`, [shopId]);
    await pool.end();
  });

  it('goes for sent ones only, and the record of each stays', async () => {
    const mail = {
      to: 'a@b.test',
      subject: 'Your order',
      bodyText: 'Secret',
      html: '<p>Secret</p>',
    };
    const add = async (status: string, type: string, payload: object) => {
      const [r] = await pool.query<ResultSetHeader>(
        `INSERT INTO job (shopId, type, payload, idempotencyKey, status, updatedAt, completedAt)
         VALUES (?, ?, ?, ?, ?, '2026-01-02', ?)`,
        [
          shopId,
          type,
          JSON.stringify(payload),
          `${run}-${Math.random()}`,
          status,
          status === 'completed' ? '2026-01-02' : null,
        ],
      );
      return r.insertId;
    };
    const sent = [
      await add('completed', 'send_email', mail),
      await add('completed', 'send_merchant_whatsapp_alert', {
        to: null,
        body: 'Secret',
        orderId: 7,
      }),
      await add('completed', 'send_email', mail),
    ];
    const kept = [
      await add('pending', 'send_email', mail),
      await add('processing', 'send_email', mail),
      await add('dead_letter', 'send_email', mail),
      await add('completed', 'recompute_customer_metrics', { shopId }),
    ];
    const read = async (ids: number[]) =>
      (
        await pool.query<RowDataPacket[]>(
          `SELECT * FROM job WHERE id IN (?) ORDER BY id`,
          [ids],
        )
      )[0];
    const keptBefore = await read(kept);
    const before = await countMessages(pool);
    expect(before.sentWithText).toBeGreaterThanOrEqual(3);

    const res = await clearSentMessages(pool, {
      batch: 2,
      pauseMs: 0,
      afterId: sent[0] - 1,
    });
    expect(res.cleared).toBeGreaterThanOrEqual(3);

    const rows = await read(sent);
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain('Secret');
    expect(rows[0].payload).toMatchObject({
      to: 'a@b.test',
      subject: 'Your order',
    });
    expect(rows[1].payload).toMatchObject({ to: null, orderId: 7 });
    for (const r of rows) {
      expect(r.status).toBe('completed');
      expect(r.completedAt).not.toBeNull();
    }
    expect(await read(kept)).toEqual(keptBefore);
    expect(
      (await clearSentMessages(pool, { pauseMs: 0, afterId: sent[0] - 1 }))
        .cleared,
    ).toBe(0);
  });
});
