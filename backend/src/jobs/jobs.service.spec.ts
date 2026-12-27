/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access --
 * Standard jest-mock-typing false positive (see tools/check-lint-baseline.js
 * and auth.service.spec.ts's identical disable). */
import { NotFoundException, ConflictException } from '@nestjs/common';
import { JobsService } from './jobs.service';
import type { DatabaseService } from '../database/database.service';
import type { PoolConnection } from 'mysql2/promise';

function fakeJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    shopId: 10,
    type: 'send_email',
    payload: { to: 'a@b.com', subject: 's', bodyText: 'b' },
    idempotencyKey: 'key-1',
    status: 'pending',
    attempts: 0,
    maxAttempts: 5,
    nextAttemptAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
    ...overrides,
  };
}

function duplicateKeyError() {
  return Object.assign(new Error('Duplicate entry'), { errno: 1062 });
}

function createMockDb() {
  return {
    query: jest.fn(),
    execute: jest.fn(),
    transaction: jest.fn(),
  } as unknown as DatabaseService & {
    query: jest.Mock;
    execute: jest.Mock;
    transaction: jest.Mock;
  };
}

describe('JobsService.enqueue', () => {
  it('rejects a missing/invalid shopId before writing anything', async () => {
    const db = createMockDb();
    const service = new JobsService(db);

    await expect(
      service.enqueue(
        0,
        'send_email',
        { to: 'a', subject: 's', bodyText: 'b' },
        'k1',
      ),
    ).rejects.toThrow();
    await expect(
      service.enqueue(
        NaN,
        'send_email',
        { to: 'a', subject: 's', bodyText: 'b' },
        'k2',
      ),
    ).rejects.toThrow();
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('is idempotent — a duplicate idempotencyKey returns the existing row instead of erroring', async () => {
    const db = createMockDb();
    const existing = fakeJob({ id: 5 });
    db.execute.mockRejectedValue(duplicateKeyError());
    db.query.mockResolvedValue([existing]);
    const service = new JobsService(db);

    const result = await service.enqueue(
      10,
      'send_email',
      { to: 'a', subject: 's', bodyText: 'b' },
      'key-1',
    );

    expect(result).toEqual(existing);
  });

  it('re-throws a non-duplicate-key error', async () => {
    const db = createMockDb();
    db.execute.mockRejectedValue(new Error('connection lost'));
    const service = new JobsService(db);

    await expect(
      service.enqueue(
        10,
        'send_email',
        { to: 'a', subject: 's', bodyText: 'b' },
        'k',
      ),
    ).rejects.toThrow('connection lost');
  });

  it('writes through the given transaction connection, not the injected db pool, when tx is passed', async () => {
    const db = createMockDb();
    const insertedJob = fakeJob();
    const tx = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ insertId: insertedJob.id }])
        .mockResolvedValueOnce([[insertedJob]]),
    } as unknown as PoolConnection;
    const service = new JobsService(db);

    const result = await service.enqueue(
      10,
      'send_email',
      { to: 'a', subject: 's', bodyText: 'b' },
      'k',
      { tx },
    );

    expect(db.execute).not.toHaveBeenCalled();
    expect((tx as unknown as { query: jest.Mock }).query).toHaveBeenCalled();
    expect(result).toEqual(insertedJob);
  });
});

describe('JobsService.failJob — retry-with-backoff / dead-letter transition', () => {
  it('re-schedules with a later nextAttemptAt while attempts remain', async () => {
    const db = createMockDb();
    db.query.mockResolvedValue([fakeJob({ attempts: 2, maxAttempts: 5 })]);
    const service = new JobsService(db);

    await service.failJob(1, 'boom');

    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("status = 'pending'"),
      ['boom', expect.any(Date), expect.any(Date), 1],
    );
  });

  it('dead-letters once attempts reaches maxAttempts, never scheduling another retry', async () => {
    const db = createMockDb();
    db.query.mockResolvedValue([fakeJob({ attempts: 5, maxAttempts: 5 })]);
    const service = new JobsService(db);

    await service.failJob(1, 'final failure');

    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("status = 'dead_letter'"),
      ['final failure', expect.any(Date), 1],
    );
  });

  it('backoff is capped, not unbounded — never schedules further out than the 1h ceiling', async () => {
    const db = createMockDb();
    // attempts=10 would be 30*2^9 ≈ 4.3h uncapped — must clamp to 1h.
    db.query.mockResolvedValue([fakeJob({ attempts: 10, maxAttempts: 20 })]);
    const service = new JobsService(db);
    const before = Date.now();

    await service.failJob(1, 'still failing');

    const call = db.execute.mock.calls[0] as [string, unknown[]];
    const nextAttemptAt = call[1][1] as Date;
    const deltaMs = nextAttemptAt.getTime() - before;
    expect(deltaMs).toBeLessThanOrEqual(3600 * 1000 + 1000);
    expect(deltaMs).toBeGreaterThan(3500 * 1000);
  });
});

// job.payload is a LONGTEXT column, not a real MySQL JSON column (see
// JobsService.parseJobRow's own comment) — mysql2 hands it back as a raw
// string, not an already-parsed object. fakeJob()'s payload above is
// pre-parsed, which is exactly what let the real bug (every read site
// returning payload as an unparsed string, crashing every downstream
// handler) ship unnoticed — these tests exercise the actual string-payload
// shape a real DB round-trip returns.
const SAMPLE_PAYLOAD = { to: 'a@b.com', subject: 's', bodyText: 'b' };

describe('JobsService — payload parsing (LONGTEXT, not a real JSON column)', () => {
  it('parses a raw JSON string payload into an object on findById (via claimJobById)', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    db.query.mockResolvedValue([
      fakeJob({ payload: JSON.stringify(SAMPLE_PAYLOAD) }),
    ]);
    const service = new JobsService(db);

    const result = await service.claimJobById(1);

    expect(result?.payload).toEqual(SAMPLE_PAYLOAD);
  });

  it('parses a raw JSON string payload on claimNextJob', async () => {
    const db = createMockDb();
    const stringPayloadJob = fakeJob({
      payload: JSON.stringify(SAMPLE_PAYLOAD),
    });
    db.transaction.mockImplementation(
      async (fn: (conn: unknown) => Promise<unknown>) =>
        fn({
          query: jest
            .fn()
            .mockResolvedValueOnce([[{ id: 1 }]])
            .mockResolvedValueOnce([[]])
            .mockResolvedValueOnce([[stringPayloadJob]]),
        }),
    );
    const service = new JobsService(db);

    const result = await service.claimNextJob();

    expect(result?.payload).toEqual(SAMPLE_PAYLOAD);
  });

  it('parses a raw JSON string payload on listDeadLetter', async () => {
    const db = createMockDb();
    db.query.mockResolvedValue([
      fakeJob({ payload: JSON.stringify(SAMPLE_PAYLOAD) }),
    ]);
    const service = new JobsService(db);

    const [result] = await service.listDeadLetter(10);

    // Never the text: only who it was for and the subject.
    expect(result.payload).toEqual({
      to: SAMPLE_PAYLOAD.to,
      subject: SAMPLE_PAYLOAD.subject,
    });
    expect(result).not.toHaveProperty('idempotencyKey');
  });

  it('leaves an already-object payload untouched (defensive — never double-parses)', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    db.query.mockResolvedValue([fakeJob({ payload: SAMPLE_PAYLOAD })]);
    const service = new JobsService(db);

    const result = await service.claimJobById(1);

    expect(result?.payload).toEqual(SAMPLE_PAYLOAD);
  });
});

describe('JobsService.retry / dismiss — tenant scoping', () => {
  it('retry only succeeds when the job belongs to the given shopId', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 0 });
    db.query.mockResolvedValue([]);
    const service = new JobsService(db);

    await expect(service.retry(999, 1)).rejects.toThrow(NotFoundException);
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("status = 'pending', attempts = 0"),
      expect.arrayContaining([1, 999]),
    );
  });

  it('dismiss only succeeds when the job belongs to the given shopId', async () => {
    const db = createMockDb();
    db.query.mockResolvedValue([fakeJob({ id: 1 })]);
    const service = new JobsService(db);

    await expect(service.dismiss(999, 1)).rejects.toThrow(NotFoundException);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('retry succeeds and resets attempts when scoped correctly', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    const service = new JobsService(db);

    await expect(service.retry(10, 1)).resolves.toBeUndefined();
  });
});

describe('JobsService sensitive payloads', () => {
  const SECRET = {
    to: '+971500000000',
    body: 'link https://x/driver/SECRET',
    orderId: 1,
  };

  it('enqueue({ sensitive }) flags the stored payload', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ insertId: 3, affectedRows: 1 });
    db.query.mockResolvedValue([fakeJob({ id: 3 })]);
    const service = new JobsService(db);
    await service.enqueue(1, 'send_merchant_whatsapp_alert', SECRET, 'k', {
      sensitive: true,
    });
    const stored = JSON.parse(db.execute.mock.calls[0][1][2] as string);
    expect(stored).toMatchObject({ sensitive: true, body: SECRET.body });
  });

  it('completeJob scrubs the secret in the same statement', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    const service = new JobsService(db);
    await service.completeJob(3, { ...SECRET, sensitive: true });
    const [sql, params] = db.execute.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("status = 'completed', payload = ?");
    expect(String(params[0])).not.toContain('SECRET');
    expect(JSON.parse(params[0] as string)).toMatchObject({ scrubbed: true });
  });

  it('completeJob drops the text of any sent message', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    await new JobsService(db).completeJob(3, SECRET);
    const params = db.execute.mock.calls[0][1] as unknown[];
    expect(JSON.parse(params[0] as string)).toMatchObject({
      to: SECRET.to,
      body: '[scrubbed]',
      scrubbed: true,
    });
  });

  it('completeJob leaves a job that is not a message alone', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    const service = new JobsService(db);
    await service.completeJob(3, { shopId: 1, orderId: 2 });
    expect(db.execute.mock.calls[0][0]).not.toContain('payload = ?');
  });

  it('dead-lettering scrubs the secret', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 1 });
    db.query.mockResolvedValue([
      fakeJob({
        attempts: 5,
        maxAttempts: 5,
        payload: { ...SECRET, sensitive: true },
      }),
    ]);
    const service = new JobsService(db);
    await service.failJob(1, 'provider down');
    const [sql, params] = db.execute.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("status = 'dead_letter', payload = ?");
    expect(String(params[0])).not.toContain('SECRET');
  });

  it('listDeadLetter never returns a secret, even from an unscrubbed row', async () => {
    const db = createMockDb();
    db.query.mockResolvedValue([
      fakeJob({ payload: { ...SECRET, sensitive: true } }),
    ]);
    const [row] = await new JobsService(db).listDeadLetter(1);
    expect(JSON.stringify(row.payload)).not.toContain('SECRET');
  });

  it('retry of a scrubbed dead letter is a 409, not a re-send of "[scrubbed]"', async () => {
    const db = createMockDb();
    db.execute.mockResolvedValue({ affectedRows: 0 });
    db.query.mockResolvedValue([
      fakeJob({ payload: { ...SECRET, body: '[scrubbed]', scrubbed: true } }),
    ]);
    await expect(new JobsService(db).retry(1, 1)).rejects.toThrow(
      ConflictException,
    );
  });
});
