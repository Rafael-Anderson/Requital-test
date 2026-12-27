import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import * as bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { totpCode } from '../src/two-factor/totp';

const PW = 'platform-password-123';
type Session = { cookie: string; csrf: string; setCookie: string };

describe('Platform admin sessions and confirming a dangerous action (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  // Moves "now" for the authenticator code only, so each use is a new code.
  let codeShift = 0;

  beforeAll(async () => {
    const m = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = m.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
  });
  afterAll(() => app.close());

  const http = () => request(app.getHttpServer());

  async function newAdmin(name: string) {
    const email = `${name}-${runId}@test.com`;
    const r = await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [email, await bcrypt.hash(PW, 4), name],
    );
    return { id: r.insertId, email };
  }
  function sessionFrom(res: Response): Session {
    const lines = res.get('Set-Cookie') ?? [];
    return {
      cookie: lines.map((l) => l.split(';')[0]).join('; '),
      csrf: res.get('X-CSRF-Token') as string,
      setCookie: lines.find((l) => l.startsWith('req-platform-at=')) ?? '',
    };
  }
  const login = async (email: string, agent = 'Test browser') =>
    sessionFrom(
      await http()
        .post('/platform-auth/login')
        .set('User-Agent', agent)
        .send({ email, password: PW })
        .expect(201),
    );
  const as = (
    s: Session,
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
  ) => http()[method](path).set('Cookie', s.cookie).set('X-CSRF-Token', s.csrf);
  const list = async (s: Session) =>
    (await as(s, 'get', '/platform-auth/sessions').expect(200)).body as {
      id: number;
      current: boolean;
      trusted: boolean;
      userAgent: string;
      expiresAt: string;
    }[];
  const proofIsOld = (adminId: number) =>
    db.execute(
      `UPDATE platformadminsession SET stepUpAt = DATE_SUB(stepUpAt, INTERVAL 11 MINUTE) WHERE platformAdminId = ?`,
      [adminId],
    );

  async function enrol(s: Session) {
    const start = await as(s, 'post', '/platform-auth/2fa/enroll/start')
      .send({ currentPassword: PW })
      .expect(201);
    const secret = (start.body as { secret: string }).secret;
    codeShift = 0;
    await as(s, 'post', '/platform-auth/2fa/enroll/confirm')
      .send({ code: totpCode(secret, Date.now()) })
      .expect(201);
    return secret;
  }
  // The clock window accepts one step ahead; wipe the replay mark so one test can
  // sign in more than once.
  const nextCode = async (adminId: number, secret: string) => {
    await db.execute(
      `UPDATE platformadmintotp SET lastStep = NULL WHERE platformAdminId = ?`,
      [adminId],
    );
    return totpCode(secret, Date.now() + codeShift);
  };
  async function loginMfa(
    admin: { id: number; email: string },
    secret: string,
    trustDevice?: boolean,
  ) {
    const first = await http()
      .post('/platform-auth/login')
      .send({ email: admin.email, password: PW })
      .expect(201);
    return sessionFrom(
      await http()
        .post('/platform-auth/login/mfa')
        .send({
          mfaToken: (first.body as { mfaToken: string }).mfaToken,
          code: await nextCode(admin.id, secret),
          ...(trustDevice === undefined ? {} : { trustDevice }),
        })
        .expect(201),
    );
  }

  it('lists own sessions, ends one, ends the others, and never another admin’s', async () => {
    const a = await newAdmin('sess-a');
    const b = await newAdmin('sess-b');
    const [one, two, three] = [
      await login(a.email, 'One'),
      await login(a.email, 'Two'),
      await login(a.email, 'Three'),
    ];
    const other = await login(b.email);

    const seen = await list(one);
    expect(seen).toHaveLength(3);
    expect(seen[0]).toMatchObject({
      current: true,
      userAgent: 'One',
      trusted: false,
    });
    expect(seen.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toMatch(/token|hash|eyJ/i);

    const [otherRow] = await list(other);
    await as(one, 'delete', `/platform-auth/sessions/${otherRow.id}`).expect(
      404,
    );
    await as(other, 'get', '/platform-auth/me').expect(200);

    const twoId = seen.find((s) => s.userAgent === 'Two')!.id;
    await as(one, 'delete', `/platform-auth/sessions/${twoId}`).expect(200);
    await as(two, 'get', '/platform-auth/me').expect(404);
    await as(three, 'get', '/platform-auth/me').expect(200);

    const ended = await as(
      one,
      'post',
      '/platform-auth/sessions/end-others',
    ).expect(201);
    expect(ended.body).toEqual({ ended: 1 });
    await as(three, 'get', '/platform-auth/me').expect(404);
    await as(one, 'get', '/platform-auth/me').expect(200);
    await as(other, 'get', '/platform-auth/me').expect(200);
  });

  it('signing out ends the session itself, not only the cookie', async () => {
    const a = await newAdmin('sess-out');
    const s = await login(a.email);
    await as(s, 'post', '/platform-auth/logout').expect(201);
    await as(s, 'get', '/platform-auth/me').expect(404);
  });

  it('a new password ends every session', async () => {
    const a = await newAdmin('sess-pw');
    const s = await login(a.email);
    await db.execute(`UPDATE platformadmin SET passwordHash = ? WHERE id = ?`, [
      await bcrypt.hash('another-password-1', 4),
      a.id,
    ]);
    await as(s, 'get', '/platform-auth/me').expect(404);
  });

  it('stays signed in for 30 days only on a device trusted with a code, and not when unused', async () => {
    const a = await newAdmin('sess-trust');
    const plain = await login(a.email);
    expect(plain.setCookie).toContain('Max-Age=43200;');
    // Without a second factor there is nothing to trust a device with.
    await http()
      .post('/platform-auth/login')
      .send({ email: a.email, password: PW, trustDevice: true })
      .expect(400);

    const secret = await enrol(plain);
    const usual = await loginMfa(a, secret);
    expect(usual.setCookie).toContain('Max-Age=43200;');
    const trusted = await loginMfa(a, secret, true);
    expect(trusted.setCookie).toContain('Max-Age=2592000;');
    const [current] = await list(trusted);
    expect(current.trusted).toBe(true);
    expect(new Date(current.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 29 * 86_400_000,
    );

    await db.execute(
      `UPDATE platformadminsession SET lastSeenAt = DATE_SUB(lastSeenAt, INTERVAL 15 DAY) WHERE id = ?`,
      [current.id],
    );
    await as(trusted, 'get', '/platform-auth/me').expect(404);
  });

  it('asks for the code again before a dangerous action', async () => {
    const a = await newAdmin('sess-step');
    const s = await login(a.email);
    const secret = await enrol(s);
    await proofIsOld(a.id);

    const path = '/platform-admin/shops/999999999/suspend';
    const refused = await as(s, 'post', path).send({}).expect(403);
    expect(refused.body).toMatchObject({
      code: 'step_up_required',
      details: { method: 'code' },
    });
    // Looking around needs no code.
    await as(s, 'get', '/platform-admin/shops').expect(200);

    // The password is not enough once there is a second factor.
    await as(s, 'post', '/platform-auth/step-up')
      .send({ password: PW })
      .expect(400);
    await as(s, 'post', '/platform-auth/step-up')
      .send({ code: '000000' })
      .expect(400);
    await as(s, 'post', path).send({}).expect(403);

    await as(s, 'post', '/platform-auth/step-up')
      .send({ code: await nextCode(a.id, secret) })
      .expect(201);
    await as(s, 'post', path).send({}).expect(404); // allowed in: no such shop
  });

  it('asks an admin without a second factor for the password', async () => {
    const a = await newAdmin('sess-step-pw');
    const s = await login(a.email);
    await proofIsOld(a.id);
    const path = '/platform-admin/shops/999999999/impersonate';
    const refused = await as(s, 'post', path).expect(403);
    expect(refused.body).toMatchObject({ details: { method: 'password' } });
    await as(s, 'post', '/platform-auth/step-up')
      .send({ password: 'wrong' })
      .expect(400);
    await as(s, 'post', '/platform-auth/step-up')
      .send({ password: PW })
      .expect(201);
    await as(s, 'post', path).expect(404);
  });

  it('every dangerous platform route carries the check', async () => {
    const a = await newAdmin('sess-routes');
    const s = await login(a.email);
    await proofIsOld(a.id);
    const id = 999999999;
    for (const [method, path] of [
      ['post', `/platform-admin/shops/${id}/suspend`],
      ['post', `/platform-admin/shops/${id}/impersonate`],
      ['post', `/platform-admin/shops/${id}/users/1/reset-2fa`],
      ['put', `/platform-admin/switches/anything`],
      ['put', `/platform-admin/billing/switch`],
      ['put', `/platform-admin/billing/settings`],
      ['post', `/platform-admin/billing/shops/${id}/free`],
      ['post', `/platform-admin/billing/shops/${id}/legacy`],
      ['post', `/platform-admin/billing/plans/${id}/prices`],
      ['delete', `/platform-admin/billing/plans/${id}/prices/1`],
    ] as const) {
      const res = await as(s, method, path).send({});
      expect([path, res.status]).toEqual([path, 403]);
      expect((res.body as { code: string }).code).toBe('step_up_required');
    }
    const [n] = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM platformauditlogentry WHERE platformAdminId = ?`,
      [a.id],
    );
    expect(Number(n.c)).toBe(0);
  });
});
