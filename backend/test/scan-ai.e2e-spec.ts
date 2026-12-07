import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import * as bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { useAnthropicFetchForTests } from '../src/scan/extractors/anthropic-client';
import {
  createFakeAnthropic,
  errorReply,
  messageReply,
  SAMPLE_AI_ANSWER,
  sentBody,
} from '../src/scan/extractors/fake-anthropic';

// Scan to Stock with the AI reader. Every Anthropic call goes to a fake fetch
// (no network, no real key exists here); the basic scanner (real tesseract.js
// on the receipt fixture) is the fallback.

interface PreviewItem {
  rawLine: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  lineTotal: number | null;
  price: number | null;
  uncertainFields: string[];
  suggestions: { id: number; type: string; name: string; score: number }[];
}
interface PreviewResponse {
  imageUrl: string;
  documentType: 'image' | 'pdf';
  extractor: 'ai' | 'basic';
  aiSkippedReason: string | null;
  aiSkippedMessage: string | null;
  basicScannerMessage: string | null;
  rawText: string | null;
  document: Record<string, unknown>;
  items: PreviewItem[];
  droppedByKeywords: number;
  aiUsage: { used: number; limit: number; limitSource: string };
}

const RECEIPT = readFileSync(join(__dirname, 'fixtures', 'receipt.png'));
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj <</Type /Pages /Count 2>>\n2 0 obj <</Type /Page>>\n3 0 obj <</Type /Page>>\n%%EOF',
);

function extractCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of res.get('Set-Cookie') ?? []) {
    const pair = line.split(';')[0];
    const i = pair.indexOf('=');
    out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

describe('Scan to Stock: AI reader, fallback, limits and usage (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  let platformCookie = '';
  let platformCsrf = '';
  const savedKey = process.env.ANTHROPIC_API_KEY;

  jest.setTimeout(60_000);

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-e2e';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    // A platform setting would win over the env key: there must be none here.
    await db.execute(
      `DELETE FROM platformsetting WHERE name IN ('ANTHROPIC_API_KEY','SCAN_AI_MODEL','SCAN_AI_MONTHLY_LIMIT_DEFAULT','SCAN_AI_MAX_PAGES')`,
    );

    const email = `scan-ai-platform-${runId}@test.com`;
    await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [
        email,
        await bcrypt.hash('platform-password-123', 10),
        'Scan AI Platform Admin',
      ],
    );
    const login = await request(app.getHttpServer())
      .post('/platform-auth/login')
      .send({ email, password: 'platform-password-123' })
      .expect(201);
    const cookies = extractCookies(login);
    platformCookie = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    platformCsrf = cookies['req-platform-csrf'];
  });

  afterEach(() => useAnthropicFetchForTests(null));

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    await app.close();
  });

  async function setupShop(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Scan AI Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    const token = (signup.body as { accessToken: string }).accessToken;
    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const shopId = (me.body as { shopId: number }).shopId;
    const outlets = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return {
      token,
      shopId,
      outletId: (outlets.body as { id: number }[])[0].id,
    };
  }

  function preview(token: string, file = RECEIPT, filename = 'receipt.png') {
    return request(app.getHttpServer())
      .post('/scan/preview')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', file, {
        filename,
        contentType: filename.endsWith('.pdf')
          ? 'application/pdf'
          : 'image/png',
      });
  }

  const usageRows = (shopId: number): Promise<RowDataPacket[]> =>
    db.query<RowDataPacket[]>(
      `SELECT * FROM scanaiusage WHERE shopId = ? ORDER BY id`,
      [shopId],
    );

  it('reads with the AI: Arabic names kept, keyword rules applied, one usage row with tokens and cost and no document content', async () => {
    const { token, shopId } = await setupShop('scanai-ok');
    const answer = JSON.parse(JSON.stringify(SAMPLE_AI_ANSWER)) as {
      lines: Record<string, unknown>[];
    };
    answer.lines.push({
      name_as_written: 'Delivery fee',
      quantity: 1,
      unit: null,
      unit_price: 10,
      line_total: 10,
      uncertain_fields: [],
    });
    const fake = createFakeAnthropic([messageReply(answer)]);
    useAnthropicFetchForTests(fake.fetch);

    const res = await preview(token).expect(201);
    const p = res.body as PreviewResponse;
    expect(p.extractor).toBe('ai');
    expect(p.aiSkippedReason).toBeNull();
    expect(p.rawText).toBeNull();
    expect(p.documentType).toBe('image');
    expect(p.document).toMatchObject({
      supplierName: 'مزرعة الورود',
      currency: 'AED',
      total: 141.75,
    });
    // "Delivery fee" is dropped by the shop's default exclude keywords, exactly
    // as an OCR line would be.
    expect(p.items.map((i) => i.name)).toEqual([
      'ورد أحمر',
      'Eucalyptus bunch',
    ]);
    expect(p.droppedByKeywords).toBe(1);
    expect(p.items[0]).toMatchObject({
      quantity: 50,
      unit: 'stems',
      unitPrice: 1.5,
      lineTotal: 75,
      price: 1.5,
    });
    expect(p.aiUsage).toMatchObject({
      used: 1,
      limit: 100,
      limitSource: 'platform',
    });
    expect(fake.requests).toHaveLength(1);
    // What was sent holds no shop data: the system prompt is fixed, the user
    // turn is the document and one fixed sentence.
    const sent = JSON.stringify(fake.requests[0].body);
    expect(sent).not.toContain(`scanai-ok-${runId}`);

    const rows = await usageRows(shopId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'ok',
      model: 'claude-haiku-5-5',
      documentType: 'image',
      pages: 1,
      inputTokens: 5200,
      outputTokens: 900,
      httpStatus: 200,
    });
    // 5200 x 0.10 + 900 x 0.50 per million = 0.00097 USD
    expect(Number(rows[0].estimatedCostUsd)).toBeCloseTo(0.00097, 6);
    // The row's columns are counts and labels only.
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'createdAt',
        'documentType',
        'durationMs',
        'estimatedCostUsd',
        'httpStatus',
        'id',
        'inputTokens',
        'model',
        'outcome',
        'outputTokens',
        'pages',
        'shopId',
        'userId',
      ].sort(),
    );
    expect(JSON.stringify(rows[0])).not.toMatch(/ورد|Eucalyptus|INV-1042/);
  });

  it('include-only keywords apply to the AI lines too', async () => {
    const { token } = await setupShop('scanai-include');
    await request(app.getHttpServer())
      .patch('/scan/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ includeKeywords: ['eucalyptus'] })
      .expect(200);
    useAnthropicFetchForTests(
      createFakeAnthropic([messageReply(SAMPLE_AI_ANSWER)]).fetch,
    );
    const p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p.items.map((i) => i.name)).toEqual(['Eucalyptus bunch']);
  });

  it('an answer that is not JSON falls back to the basic scanner, with the reason', async () => {
    const { token, shopId } = await setupShop('scanai-badjson');
    const fake = createFakeAnthropic([
      messageReply(null, { rawText: 'Sure! roses, lilies' }),
    ]);
    useAnthropicFetchForTests(fake.fetch);
    const p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p.extractor).toBe('basic');
    expect(p.aiSkippedReason).toBe('invalid_output');
    expect(p.aiSkippedMessage).toMatch(/did not pass our checks/);
    expect(p.rawText).toContain('Fresh Rose Stems');
    expect(p.items.map((i) => i.name)).toContain('Fresh Rose Stems');
    const rows = await usageRows(shopId);
    expect(rows.map((r) => r.outcome as string)).toEqual(['invalid_output']);
    // A call that answered still cost tokens: they are recorded.
    expect(rows[0].inputTokens).toBe(5200);
  });

  it('HTTP 500 twice (one retry) falls back with api_error; 429 twice falls back with rate_limited', async () => {
    const { token, shopId } = await setupShop('scanai-5xx');
    const fake = createFakeAnthropic([
      errorReply(500, 'api_error'),
      errorReply(500, 'api_error'),
    ]);
    useAnthropicFetchForTests(fake.fetch);
    let p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(fake.requests).toHaveLength(2);
    expect(p).toMatchObject({
      extractor: 'basic',
      aiSkippedReason: 'api_error',
    });

    const fake429 = createFakeAnthropic([
      errorReply(429, 'rate_limit_error'),
      errorReply(429, 'rate_limit_error'),
    ]);
    useAnthropicFetchForTests(fake429.fetch);
    p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(fake429.requests).toHaveLength(2);
    expect(p).toMatchObject({
      extractor: 'basic',
      aiSkippedReason: 'rate_limited',
    });
    expect(p.aiSkippedMessage).toMatch(/busy/);

    const rows = await usageRows(shopId);
    expect(
      rows.map((r) => [
        r.outcome as string,
        r.httpStatus as number | null,
        r.inputTokens as number | null,
      ]),
    ).toEqual([
      ['api_error', 500, null],
      ['rate_limited', 429, null],
    ]);
  });

  it('the monthly limit: at the limit the basic scanner runs and the API is not called', async () => {
    const { token, shopId } = await setupShop('scanai-limit');
    await request(app.getHttpServer())
      .put(`/platform-admin/shops/${shopId}/scan-ai-limit`)
      .set('Cookie', platformCookie)
      .set('X-CSRF-Token', platformCsrf)
      .send({ limit: 1 })
      .expect(200);

    const fake = createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER));
    useAnthropicFetchForTests(fake.fetch);
    let p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p.extractor).toBe('ai');
    expect(p.aiUsage).toMatchObject({ used: 1, limit: 1, limitSource: 'shop' });

    p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p.extractor).toBe('basic');
    expect(p.aiSkippedReason).toBe('limit_reached');
    expect(p.aiSkippedMessage).toBe('Monthly AI scan limit reached (1 of 1).');
    expect(fake.requests).toHaveLength(1);
    expect(await usageRows(shopId)).toHaveLength(1);

    // Back to the platform default (100): the AI reader is used again.
    await request(app.getHttpServer())
      .put(`/platform-admin/shops/${shopId}/scan-ai-limit`)
      .set('Cookie', platformCookie)
      .set('X-CSRF-Token', platformCsrf)
      .send({ limit: null })
      .expect(200);
    p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p.extractor).toBe('ai');
    expect(fake.requests).toHaveLength(2);
  });

  it('two simultaneous scans at the last slot: only one reaches the API', async () => {
    const { token, shopId } = await setupShop('scanai-race');
    await db.execute(
      `INSERT INTO scanailimit (shopId, monthlyLimit) VALUES (?, 1)`,
      [shopId],
    );
    const fake = createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER));
    useAnthropicFetchForTests(fake.fetch);
    const [a, b] = await Promise.all([preview(token), preview(token)]);
    const extractors = [a.body, b.body]
      .map((x) => (x as PreviewResponse).extractor)
      .sort();
    expect(extractors).toEqual(['ai', 'basic']);
    expect(fake.requests).toHaveLength(1);
    expect(await usageRows(shopId)).toHaveLength(1);
  });

  it('AI scanning off for the shop: no API call, basic scanner, reason shown', async () => {
    const { token, shopId } = await setupShop('scanai-off');
    const s = await request(app.getHttpServer())
      .patch('/scan/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ aiScanningEnabled: false })
      .expect(200);
    expect((s.body as { aiScanningEnabled: boolean }).aiScanningEnabled).toBe(
      false,
    );
    const fake = createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER));
    useAnthropicFetchForTests(fake.fetch);
    const p = (await preview(token).expect(201)).body as PreviewResponse;
    expect(p).toMatchObject({
      extractor: 'basic',
      aiSkippedReason: 'disabled',
    });
    expect(fake.requests).toHaveLength(0);
    expect(await usageRows(shopId)).toHaveLength(0);
  });

  it('no API key configured: no API call, basic scanner, reason shown', async () => {
    const { token, shopId } = await setupShop('scanai-nokey');
    const fake = createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER));
    useAnthropicFetchForTests(fake.fetch);
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const p = (await preview(token).expect(201)).body as PreviewResponse;
      expect(p).toMatchObject({
        extractor: 'basic',
        aiSkippedReason: 'not_configured',
      });
      expect(p.aiSkippedMessage).toBe('AI scanning is not set up yet.');
    } finally {
      process.env.ANTHROPIC_API_KEY = 'sk-ant-test-e2e';
    }
    expect(fake.requests).toHaveLength(0);
    expect(await usageRows(shopId)).toHaveLength(0);
  });

  it('a PDF goes to the AI reader as a document; with AI off it gets a clear message', async () => {
    const { token, shopId } = await setupShop('scanai-pdf');
    const fake = createFakeAnthropic([messageReply(SAMPLE_AI_ANSWER)]);
    useAnthropicFetchForTests(fake.fetch);
    const p = (await preview(token, PDF, 'invoice.pdf').expect(201))
      .body as PreviewResponse;
    expect(p).toMatchObject({ extractor: 'ai', documentType: 'pdf' });
    expect(p.imageUrl).toMatch(/\.pdf$/);
    const block = sentBody(fake.requests[0]).messages[0].content[0];
    expect(block.type).toBe('document');
    expect(block.source?.media_type).toBe('application/pdf');
    expect((await usageRows(shopId))[0]).toMatchObject({
      documentType: 'pdf',
      pages: 2,
    });

    await request(app.getHttpServer())
      .patch('/scan/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ aiScanningEnabled: false })
      .expect(200);
    const off = (await preview(token, PDF, 'invoice.pdf').expect(201))
      .body as PreviewResponse;
    expect(off).toMatchObject({
      extractor: 'basic',
      aiSkippedReason: 'disabled',
      items: [],
    });
    expect(off.basicScannerMessage).toMatch(/photos only/);
  });

  it('a PDF over the page limit is not sent', async () => {
    const { token } = await setupShop('scanai-pages');
    const many = Buffer.from(
      '%PDF-1.4\n' +
        Array.from(
          { length: 6 },
          (_, i) => `${i + 2} 0 obj <</Type /Page>>`,
        ).join('\n'),
    );
    const fake = createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER));
    useAnthropicFetchForTests(fake.fetch);
    const p = (await preview(token, many, 'big.pdf').expect(201))
      .body as PreviewResponse;
    expect(p.aiSkippedReason).toBe('too_many_pages');
    expect(p.aiSkippedMessage).toBe(
      'This PDF has 6 pages. AI scanning reads up to 5.',
    );
    expect(fake.requests).toHaveLength(0);
  });

  it('commit after an AI scan is the unchanged RECEIVED path', async () => {
    const { token, outletId } = await setupShop('scanai-commit');
    useAnthropicFetchForTests(
      createFakeAnthropic([messageReply(SAMPLE_AI_ANSWER)]).fetch,
    );
    const p = (await preview(token).expect(201)).body as PreviewResponse;
    const commit = await request(app.getHttpServer())
      .post('/scan/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        imageUrl: p.imageUrl,
        items: [
          {
            targetType: 'ingredient',
            outletId,
            quantity: 50,
            price: 1.5,
            createNew: { name: p.items[0].name, unit: 'stems' },
          },
        ],
      })
      .expect(201);
    expect(commit.body).toMatchObject({ created: 1 });
    const moves = await db.query<RowDataPacket[]>(
      `SELECT m.type, m.delta FROM stockmovement m JOIN scanbatch b ON b.id = m.scanBatchId WHERE b.id = ?`,
      [(commit.body as { batchId: number }).batchId],
    );
    expect(moves.map((m) => [m.type as string, Number(m.delta)])).toEqual([
      ['RECEIVED', 50],
    ]);
  });

  it('tenant isolation: each shop sees only its own usage; platform sees both; a shop token cannot reach the platform view', async () => {
    const a = await setupShop('scanai-iso-a');
    const b = await setupShop('scanai-iso-b');
    useAnthropicFetchForTests(
      createFakeAnthropic(() => messageReply(SAMPLE_AI_ANSWER)).fetch,
    );
    await preview(a.token).expect(201);
    await preview(a.token).expect(201);
    await preview(b.token).expect(201);

    const ua = await request(app.getHttpServer())
      .get('/scan/ai-usage')
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);
    const ub = await request(app.getHttpServer())
      .get('/scan/ai-usage')
      .set('Authorization', `Bearer ${b.token}`)
      .expect(200);
    expect(ua.body).toMatchObject({ used: 2, limit: 100 });
    expect(ub.body).toMatchObject({ used: 1, limit: 100 });

    const plat = await request(app.getHttpServer())
      .get('/platform-admin/scan-ai/usage')
      .set('Cookie', platformCookie)
      .expect(200);
    const shops = (
      plat.body as {
        shops: { shopId: number; scans: number; estimatedCostUsd: number }[];
      }
    ).shops;
    expect(shops.find((s) => s.shopId === a.shopId)).toMatchObject({
      scans: 2,
    });
    expect(shops.find((s) => s.shopId === b.shopId)).toMatchObject({
      scans: 1,
    });
    expect(
      (plat.body as { total: { scans: number } }).total.scans,
    ).toBeGreaterThanOrEqual(3);

    await request(app.getHttpServer())
      .get('/platform-admin/scan-ai/usage')
      .set('Authorization', `Bearer ${a.token}`)
      .expect(404);
    // A write is refused by the platform CSRF layer (403) before the guard
    // (404) even runs; either way nothing changes.
    const put = await request(app.getHttpServer())
      .put(`/platform-admin/shops/${b.shopId}/scan-ai-limit`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ limit: 0 });
    expect([403, 404]).toContain(put.status);
    expect(
      await db.query<RowDataPacket[]>(
        `SELECT * FROM scanailimit WHERE shopId = ?`,
        [b.shopId],
      ),
    ).toHaveLength(0);
    await request(app.getHttpServer())
      .get('/platform-admin/scan-ai/usage?month=2026-13')
      .set('Cookie', platformCookie)
      .expect(400);
  });
});
