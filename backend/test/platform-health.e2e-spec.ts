import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import * as email from '../src/common/email';
import { DatabaseService } from '../src/database/database.service';
import {
  checkMaps,
  checkMessages,
  MESSAGES_FAILED_IN_AN_HOUR,
  checkOutcomes,
  type PartCheck,
} from '../src/platform-health/health-checks';
import {
  recordHealthOutcome,
  paymentPart,
} from '../src/platform-health/health-outcome';
import {
  OVER_AFTER,
  PROBLEM_EMAILS_A_DAY,
  PlatformHealthService,
  UNSENT_MINUTES,
} from '../src/platform-health/platform-health.service';

jest.mock('../src/common/email', () => ({
  ...jest.requireActual<typeof email>('../src/common/email'),
  sendEmailOrThrow: jest.fn(),
}));
const send = jest.mocked(email.sendEmailOrThrow);

const TO = 'owner-health@example.com';
const run = Date.now().toString(36);

describe('Knowing when something breaks (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let health: PlatformHealthService;
  let shopId: number;
  let clock = Date.now();
  let before: string | undefined;

  beforeAll(async () => {
    before = process.env.ALERT_EMAILS;
    process.env.ALERT_EMAILS = TO;
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    db = app.get(DatabaseService);
    health = app.get(PlatformHealthService);
    const shop = await db.execute(
      `INSERT INTO shop (name, subdomain) VALUES (?, ?)`,
      ['Health', `health-${run}`],
    );
    shopId = shop.insertId;
  });
  afterAll(async () => {
    if (before === undefined) delete process.env.ALERT_EMAILS;
    else process.env.ALERT_EMAILS = before;
    await db.execute(`DELETE FROM platformincident WHERE part LIKE ?`, [
      `%${run}%`,
    ]);
    await db.execute(`DELETE FROM platformhealthpart WHERE part LIKE ?`, [
      `%${run}%`,
    ]);
    await db.execute(`DELETE FROM healthoutcome WHERE shopId = ?`, [shopId]);
    await app.close();
  });
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue(undefined);
  });

  // One check, five minutes after the one before.
  const see = async (...parts: (Partial<PartCheck> & { part: string })[]) => {
    clock += 5 * 60_000;
    const now = new Date(clock);
    await health.digest(
      parts.map((p) => ({ label: p.part, ok: true, text: 'seen', ...p })),
      now,
    );
    await health.notify(now);
  };
  const bad = (part: string, over: Partial<PartCheck> = {}) => ({
    part,
    ok: false,
    text: `${part} is broken`,
    ...over,
  });
  const subjects = () => send.mock.calls.map((c) => c[1]);

  it('writes once when a problem starts, stays silent while it lasts, and once when it is over', async () => {
    const part = `a-${run}`;
    await see(bad(part));
    expect(send).not.toHaveBeenCalled(); // one slow moment is not a problem
    await see(bad(part));
    await see(bad(part));
    await see(bad(part));
    expect(subjects()).toEqual([`Problem: ${part}`]);
    expect(send.mock.calls[0][0]).toBe(TO);
    expect(send.mock.calls[0][2]).toContain(`${part} is broken`);
    for (let i = 1; i < OVER_AFTER; i++) await see({ part });
    expect(send).toHaveBeenCalledTimes(1);
    await see({ part });
    await see({ part });
    expect(subjects()).toEqual([`Problem: ${part}`, `Over: ${part}`]);
    expect(send.mock.calls[1][2]).toMatch(/working again\. It lasted about/);
  });

  it('problems that start together arrive in one email', async () => {
    const [x, y] = [`b1-${run}`, `b2-${run}`];
    await see(bad(x, { confirmations: 1 }), bad(y, { confirmations: 1 }));
    expect(subjects()).toEqual([`Problem: ${x}, ${y}`]);
  });

  it('a part that could not be looked at, or is only shown, never writes', async () => {
    for (let i = 0; i < 4; i++) {
      await see(
        bad(`c1-${run}`, { alert: false }),
        bad(`c2-${run}`, { ok: null }),
      );
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('a part that comes and goes all day does not flood the inbox', async () => {
    const part = `d-${run}`;
    for (let i = 0; i < PROBLEM_EMAILS_A_DAY + 3; i++) {
      await see(bad(part, { confirmations: 1 }));
      for (let n = 0; n < OVER_AFTER; n++) await see({ part });
    }
    expect(send).toHaveBeenCalledTimes(PROBLEM_EMAILS_A_DAY * 2);
    const [row] = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM platformincident WHERE part = ?`,
      [part],
    );
    expect(Number(row.n)).toBe(PROBLEM_EMAILS_A_DAY + 3); // still on the page
  });

  it('two servers looking at once send one email', async () => {
    const part = `e-${run}`;
    clock += 5 * 60_000;
    const now = new Date(clock);
    const check = [
      { ...bad(part, { confirmations: 1 }), label: part } as PartCheck,
    ];
    await Promise.all([health.digest(check, now), health.digest(check, now)]);
    await Promise.all([health.notify(now), health.notify(now)]);
    expect(subjects()).toEqual([`Problem: ${part}`]);
  });

  it('an email that did not leave is tried again, and the outside check is told', async () => {
    const part = `f-${run}`;
    send.mockRejectedValue(new Error('refused'));
    await see(bad(part, { confirmations: 1 }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await health.needsAttention(new Date(clock))).toBe(false);
    clock += (UNSENT_MINUTES + 1) * 60_000;
    expect(await health.needsAttention(new Date(clock))).toBe(true);
    send.mockReset();
    send.mockResolvedValue(undefined);
    await see(bad(part, { confirmations: 1 }));
    expect(subjects()).toEqual([`Problem: ${part}`]);
    expect(await health.needsAttention(new Date(clock))).toBe(false);
  });

  it('a payment provider is a problem after three failures in a row, and not before', async () => {
    const provider = `p${run}`;
    const part = paymentPart(provider);
    const look = async () =>
      (await checkOutcomes(db, new Date())).find((p) => p.part === part);
    expect(await look()).toBeUndefined();
    await recordHealthOutcome(db, part, shopId, false);
    await recordHealthOutcome(db, part, shopId, false);
    expect((await look())?.ok).toBe(true);
    await recordHealthOutcome(db, part, shopId, false);
    const seen = await look();
    expect(seen?.ok).toBe(false);
    expect(seen?.text).toContain(`(shop ${shopId})`);
    await recordHealthOutcome(db, part, shopId, true);
    expect((await look())?.ok).toBe(true);
  });

  it('a message that should have gone long ago is a problem', async () => {
    const key = `health:${run}`;
    await db.execute(
      `INSERT INTO job (shopId, type, payload, idempotencyKey, status, maxAttempts, nextAttemptAt, updatedAt)
       VALUES (?, 'send_email', '{}', ?, 'pending', 1, ?, ?)`,
      [shopId, key, new Date(Date.now() + 86_400_000), new Date()],
    );
    const seen = await checkMessages(db, new Date(Date.now() + 2 * 86_400_000));
    await db.execute(`DELETE FROM job WHERE idempotencyKey = ?`, [key]);
    expect(seen.ok).toBe(false);
    expect(seen.text).toMatch(/waiting to go out/);
  });

  it('messages that could not be sent are counted', async () => {
    const failed = async () => {
      const text = (await checkMessages(db, new Date())).text;
      return Number(/(\d+) messages? could not/.exec(text)?.[1] ?? 0);
    };
    const add = (n: number) =>
      db.execute(
        `INSERT INTO job (shopId, type, payload, idempotencyKey, status, updatedAt)
         VALUES ${Array(n).fill(`(?, 'send_email', '{}', ?, 'dead_letter', ?)`).join(', ')}`,
        Array.from({ length: n }, (_, i) => [
          shopId,
          `dead:${run}:${n}:${i}`,
          new Date(),
        ]).flat(),
      );
    // Another suite may have a message waiting: that is said first.
    if (/waiting/.test((await checkMessages(db, new Date())).text)) return;
    const before = await failed();
    await add(MESSAGES_FAILED_IN_AN_HOUR);
    expect(await failed()).toBeGreaterThanOrEqual(
      before + MESSAGES_FAILED_IN_AN_HOUR,
    );
    expect((await checkMessages(db, new Date())).ok).toBe(false);
    await db.execute(`DELETE FROM job WHERE shopId = ?`, [shopId]);
  });

  it('Google refusing the map is red, with the shops counted and never named', async () => {
    // Far ahead, so reports left by other runs are out of its day.
    const now = new Date('2210-01-01T00:00:00Z');
    const see = (hits: number) =>
      db.execute(
        `INSERT INTO mapserrorlog (shopId, code, host, hitCount, firstSeenAt, lastSeenAt)
         VALUES (?, 'BillingNotEnabledMapError', ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE hitCount = VALUES(hitCount)`,
        [shopId, `maps-${run}.test`, hits, now, now],
      );
    await see(2);
    expect((await checkMaps(db, now)).ok).toBe(true);
    await see(3);
    const seen = await checkMaps(db, now);
    await db.execute(`DELETE FROM mapserrorlog WHERE shopId = ?`, [shopId]);
    expect(seen).toMatchObject({ ok: false, alert: false });
    expect(seen.text).toMatch(/Billing is off .* 1 shop, last seen just now/);
    expect(seen.text).not.toContain(run);
  });

  it('the page and the test email are for platform admins only; the outside address says one word', async () => {
    const http = request(app.getHttpServer());
    await http.get('/platform-admin/health').expect(404);
    await http.post('/platform-admin/health/test-email').expect(403);
    expect(send).not.toHaveBeenCalled();
    const res = await http.get('/health/attention');
    expect([200, 503]).toContain(res.status);
    expect(Object.keys(res.body as object)).toEqual(['status']);
  });
});
