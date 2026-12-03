import { createHmac } from 'crypto';
import { ChannelParseError } from '../channels/channel.types';
import { staleAlertText } from '../channels/channel-sweep.service';
import {
  retryAfterMs,
  DEFAULT_RETRY_AFTER_MS,
  UdoraApiClient,
  UdoraApiError,
  UdoraPausedError,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import { UdoraHttp } from './udora-http';
import { diagnoseUdoraError } from './udora-diagnostics';
import {
  deliveryWindow,
  isUdoraCancelledStatus,
  mirroredRequitalStatus,
  orderTypeFor,
  parseUdoraOrder,
  splitAddress,
  udoraNotes,
  udoraTime,
  udoraTimeUnit,
} from './udora-order-mapper';
import {
  maskPhone,
  validateUdoraCredentials,
  verifyUdoraSignature,
  WEBHOOK_TOKEN_SHAPE,
  newWebhookToken,
  webhookTokenHash,
} from './udora-security';
import { statusAfter, writebackGate } from './udora-writeback-gate';
import {
  UdoraRateLimiter,
  udoraDocumentedLimit,
  udoraOwnBudget,
} from './udora-rate-limit';

const product = (over: Record<string, unknown> = {}) => ({
  offerId: 'ROSE-11',
  productId: 501,
  name: 'Eleven red roses',
  count: 2,
  cost: '150.50',
  price: '175.00',
  discount: '14',
  currencyCode: 'AED',
  vat: '5',
  ...over,
});

const order = (over: Record<string, unknown> = {}) => ({
  id: 98765,
  shopId: 1123,
  createdDate: 1764583200,
  status: 1,
  deliveryType: 2,
  deliveryTimeType: 2,
  deliveryDateFrom: 1764597600,
  deliveryDateTo: 1764604800,
  address: 'Dubai Marina, Tower 3; apt 1204, floor 12',
  courierInfo: 'Call at the gate',
  shopAdditionalInfo: 'Add a ribbon',
  comment: 'Please be quick',
  message: 'Happy birthday!',
  products: [product()],
  user: { name: 'Layla', phone: '' },
  recipient: { name: 'Omar', phone: '' },
  ...over,
});

describe('parseUdoraOrder', () => {
  it('maps the documented fields; the total is the exact sum of cost x count', () => {
    const d = parseUdoraOrder(
      order({
        products: [
          product(),
          product({ offerId: null, productId: 777, count: 1, cost: '9.99' }),
        ],
      }),
      null,
    );
    expect(d.id).toBe(98765);
    expect(d.currency).toBe('AED');
    expect(
      d.lines.map((l) => [l.externalItemId, l.quantity, l.costMinor]),
    ).toEqual([
      ['ROSE-11', 2, 15050],
      ['p:777', 1, 999],
    ]);
    expect(d.totalMinor).toBe(15050 * 2 + 999);
    expect(d.addressLines).toEqual([
      'Dubai Marina, Tower 3',
      'apt 1204, floor 12',
    ]);
    expect(d.postcard).toBe('Happy birthday!');
    // Udora withholds phones while New: blank is unknown, never ''.
    expect(d.user).toEqual({ name: 'Layla', phone: null });
    expect(d.recipient).toEqual({ name: 'Omar', phone: null });
    expect(d.lines[0].discountPercent).toBe(14);
    expect(d.lines[0].priceMinor).toBe(17500);
  });

  it('never rounds money: a cost with more decimals than the currency has is refused', () => {
    expect(() =>
      parseUdoraOrder(order({ products: [product({ cost: '10.505' })] }), null),
    ).toThrow(ChannelParseError);
    // KWD has three decimals: the same string is exact there.
    const kwd = parseUdoraOrder(
      order({ products: [product({ cost: '10.505', currencyCode: 'KWD' })] }),
      null,
    );
    expect(kwd.lines[0].costMinor).toBe(10505);
  });

  it('refuses mixed currencies, an unknown currency, a missing id and lines without ids or counts', () => {
    expect(() =>
      parseUdoraOrder(
        order({ products: [product(), product({ currencyCode: 'USD' })] }),
        null,
      ),
    ).toThrow(/different currencies/);
    expect(() =>
      parseUdoraOrder(
        order({ products: [product({ currencyCode: undefined })] }),
        null,
      ),
    ).toThrow(/currency is unknown/);
    expect(
      parseUdoraOrder(
        order({ products: [product({ currencyCode: undefined })] }),
        'SAR',
      ).currency,
    ).toBe('SAR');
    expect(() => parseUdoraOrder(order({ id: undefined }), null)).toThrow(
      ChannelParseError,
    );
    expect(() =>
      parseUdoraOrder(
        order({ products: [product({ offerId: null, productId: null })] }),
        null,
      ),
    ).toThrow(/neither offerId nor productId/);
    expect(() =>
      parseUdoraOrder(order({ products: [product({ count: 0 })] }), null),
    ).toThrow(/count/);
    expect(() => parseUdoraOrder(order({ products: [] }), null)).toThrow(
      /no products/,
    );
  });

  it('reads seconds (and milliseconds) as times, and nothing else', () => {
    expect(udoraTime(1764583200)?.toISOString()).toBe(
      '2025-12-01T10:00:00.000Z',
    );
    expect(udoraTime(1764583200000)?.toISOString()).toBe(
      '2025-12-01T10:00:00.000Z',
    );
    expect(udoraTime(0)).toBeNull();
    expect(udoraTime('1764583200')).toBeNull();
  });

  it('A4: the unit is decided by magnitude; anything that is not a plausible date is unknown', () => {
    expect(udoraTimeUnit(1764583200)).toBe('seconds');
    expect(udoraTimeUnit(1764583200123)).toBe('milliseconds');
    // a Y-m-d written as a number, 1970-ish values, far future, fractions
    expect(udoraTimeUnit(20261201)).toBeNull();
    expect(udoraTimeUnit(86_400)).toBeNull();
    expect(udoraTimeUnit(5_000_000_000)).toBeNull();
    expect(udoraTimeUnit(99_999_999_999_999)).toBeNull();
    expect(udoraTimeUnit(1764583200.5)).toBeNull();
    expect(udoraTimeUnit(-1764583200)).toBeNull();
    expect(udoraTime(20261201)).toBeNull();
  });

  it('A4: the same window in seconds and in milliseconds gives the same date and slot', () => {
    const s = parseUdoraOrder(order(), null);
    const ms = parseUdoraOrder(
      order({
        createdDate: 1764583200000,
        deliveryDateFrom: 1764597600000,
        deliveryDateTo: 1764604800000,
      }),
      null,
    );
    expect(deliveryWindow(ms, 'Asia/Dubai')).toEqual(
      deliveryWindow(s, 'Asia/Dubai'),
    );
    expect(ms.createdAt?.toISOString()).toBe(s.createdAt?.toISOString());
  });

  it('A4: a delivery window crossing midnight in the shop timezone keeps the start date', () => {
    // 2025-12-01 18:00Z = 22:00 Dubai; 21:00Z = 01:00 next day in Dubai.
    const d = parseUdoraOrder(
      order({ deliveryDateFrom: 1764612000, deliveryDateTo: 1764622800 }),
      null,
    );
    expect(deliveryWindow(d, 'Asia/Dubai')).toEqual({
      date: '2025-12-01',
      slot: '10:00 PM - 1:00 AM',
    });
    // The same instants in Riyadh (UTC+3): 21:00 to 00:00.
    expect(deliveryWindow(d, 'Asia/Riyadh')).toEqual({
      date: '2025-12-01',
      slot: '9:00 PM - 12:00 AM',
    });
    // In UTC the whole window is on the next calendar day for neither end.
    expect(deliveryWindow(d, 'UTC').date).toBe('2025-12-01');
  });

  it('splits the address on ";" and drops empty parts', () => {
    expect(splitAddress(' A ;; B ; ')).toEqual(['A', 'B']);
    expect(splitAddress(null)).toEqual([]);
  });

  it('a slot only for an interval order, in the shop timezone', () => {
    const d = parseUdoraOrder(order(), null);
    expect(deliveryWindow(d, 'Asia/Dubai')).toEqual({
      date: '2025-12-01',
      slot: '6:00 PM - 8:00 PM',
    });
    expect(deliveryWindow({ ...d, deliveryTimeType: 1 }, 'Asia/Dubai')).toEqual(
      { date: '2025-12-01', slot: null },
    );
    expect(deliveryWindow({ ...d, deliveryFrom: null }, 'Asia/Dubai')).toEqual({
      date: null,
      slot: null,
    });
  });

  it('notes label the customer comment and the note for the shop', () => {
    expect(udoraNotes({ comment: 'Be quick', shopAdditionalInfo: null })).toBe(
      'Customer comment: Be quick',
    );
    expect(udoraNotes({ comment: null, shopAdditionalInfo: null })).toBeNull();
  });

  it('pickup / third-party courier types never become a merchant delivery', () => {
    expect(orderTypeFor(2)).toBe('delivery');
    expect(orderTypeFor(4)).toBe('pickup');
    expect(orderTypeFor(5)).toBe('pickup');
    expect(orderTypeFor(null)).toBe('delivery');
    expect(isUdoraCancelledStatus(6)).toBe(true);
    expect(isUdoraCancelledStatus(9)).toBe(true);
    expect(isUdoraCancelledStatus(2)).toBe(false);
  });
});

describe('Udora status mirror (A1) and write-back gate (A6)', () => {
  it('maps every Udora status to the Requital status the order follows', () => {
    expect(mirroredRequitalStatus(1)).toBeNull();
    expect(mirroredRequitalStatus(2)).toBe('confirmed');
    expect(mirroredRequitalStatus(5)).toBe('confirmed');
    expect(mirroredRequitalStatus(7)).toBe('preparing');
    expect(mirroredRequitalStatus(10)).toBe('preparing');
    expect(mirroredRequitalStatus(4)).toBe('out_for_delivery');
    expect(mirroredRequitalStatus(11)).toBe('out_for_delivery');
    expect(mirroredRequitalStatus(12)).toBe('out_for_delivery');
    expect(mirroredRequitalStatus(3)).toBe('delivered');
    expect(mirroredRequitalStatus(6)).toBe('cancelled');
    expect(mirroredRequitalStatus(9)).toBe('cancelled');
    expect(mirroredRequitalStatus(99)).toBeNull();
    expect(mirroredRequitalStatus(null)).toBeNull();
  });

  it("sends a step only when Udora's status allows it", () => {
    expect(writebackGate('accept', 1).action).toBe('send');
    expect(writebackGate('accept', 2).action).toBe('done');
    expect(writebackGate('accept', 6).action).toBe('fail');
    expect(writebackGate('accept', null).action).toBe('send');
    expect(writebackGate('refuse', 1).action).toBe('send');
    expect(writebackGate('refuse', 2).action).toBe('send');
    expect(writebackGate('refuse', 4).action).toBe('fail');
    expect(writebackGate('refuse', 9).action).toBe('done');
    expect(writebackGate('courier_left', 1).action).toBe('fail');
    expect(writebackGate('courier_left', 2).action).toBe('send');
    expect(writebackGate('courier_left', 4).action).toBe('done');
    expect(writebackGate('pack', 2).action).toBe('send');
    expect(writebackGate('pack', 1).action).toBe('fail');
    expect(writebackGate('finish', 4).action).toBe('send');
    expect(writebackGate('finish', 3).action).toBe('done');
    expect(writebackGate('finish', 1).action).toBe('fail');
    expect(writebackGate('photo_after', 4).action).toBe('send');
    expect(writebackGate('photo_before', 6).action).toBe('fail');
    expect(statusAfter('accept')).toBe(2);
    expect(statusAfter('courier_left')).toBe(4);
    expect(statusAfter('finish')).toBe(3);
    expect(statusAfter('refuse')).toBeNull();
  });
});

describe('Udora rate budget (A7)', () => {
  it('follows the documented limit (60 + 15 per shop, max 300) and keeps half of it', () => {
    expect(udoraDocumentedLimit(null)).toBe(75);
    expect(udoraDocumentedLimit(2)).toBe(90);
    expect(udoraDocumentedLimit(10)).toBe(210);
    expect(udoraDocumentedLimit(16)).toBe(300);
    expect(udoraDocumentedLimit(40)).toBe(300);
    expect(udoraOwnBudget(1)).toBe(37);
    expect(udoraOwnBudget(16)).toBe(150);
  });

  it('refuses the call over budget per token and per method, in a one-minute window', () => {
    let t = 1_000_000;
    const l = new UdoraRateLimiter(() => t);
    for (let i = 0; i < 3; i++)
      expect(l.take(1, 'orders/view', 3).ok).toBe(true);
    const over = l.take(1, 'orders/view', 3);
    expect(over.ok).toBe(false);
    expect(over.ok ? 0 : over.waitMs).toBe(60_000);
    // another method, another token: their own windows
    expect(l.take(1, 'orders/list', 3).ok).toBe(true);
    expect(l.take(2, 'orders/view', 3).ok).toBe(true);
    t += 60_001;
    expect(l.take(1, 'orders/view', 3).ok).toBe(true);
  });
});

describe('Udora webhook signature', () => {
  const body = Buffer.from(
    '{"uuid":"558e8b80-e29b-41dc-a716-44655448888","event":"order.paid"}',
  );
  const sig = (secret: string, raw = body) =>
    `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

  it('accepts exactly the HMAC-SHA256 of the raw body with the secret', () => {
    expect(
      verifyUdoraSignature(body, sig('s3cret-value'), 's3cret-value'),
    ).toBe(true);
    expect(
      verifyUdoraSignature(
        body,
        sig('s3cret-value').toUpperCase().replace('SHA256=', 'sha256='),
        's3cret-value',
      ),
    ).toBe(true);
  });

  it('A8: accepts the same digest base64-encoded; refuses other prefixes and lengths', () => {
    const b64 = `sha256=${createHmac('sha256', 's3cret-value').update(body).digest('base64')}`;
    expect(verifyUdoraSignature(body, b64, 's3cret-value')).toBe(true);
    expect(verifyUdoraSignature(body, b64, 'other-secret')).toBe(false);
    expect(
      verifyUdoraSignature(body, b64.replace('sha256=', ''), 's3cret-value'),
    ).toBe(false);
    expect(
      verifyUdoraSignature(
        body,
        b64.replace('sha256=', 'md5='),
        's3cret-value',
      ),
    ).toBe(false);
    expect(
      verifyUdoraSignature(
        body,
        `sha256=${createHmac('sha256', 's3cret-value').update(body).digest('base64url').slice(0, 40)}`,
        's3cret-value',
      ),
    ).toBe(false);
  });

  it('refuses a wrong secret, a changed body, a missing or malformed header', () => {
    expect(
      verifyUdoraSignature(body, sig('other-secret'), 's3cret-value'),
    ).toBe(false);
    expect(
      verifyUdoraSignature(
        Buffer.from(`${body.toString()} `),
        sig('s3cret-value'),
        's3cret-value',
      ),
    ).toBe(false);
    expect(verifyUdoraSignature(body, undefined, 's3cret-value')).toBe(false);
    expect(verifyUdoraSignature(body, 'sha1=abc', 's3cret-value')).toBe(false);
    expect(
      verifyUdoraSignature(
        body,
        sig('s3cret-value').slice(0, -2),
        's3cret-value',
      ),
    ).toBe(false);
  });
});

describe('Udora credentials', () => {
  it('cleans invisible characters and accepts a plain token and secret', () => {
    const v = validateUdoraCredentials({
      apiToken: '⁩eyJhbGciOiJIUzI1NiJ9.payload.sig​',
      webhookSecret: ' whsec-123456 ',
    });
    expect(v.errors).toEqual({});
    expect(v.apiToken).toBe('eyJhbGciOiJIUzI1NiJ9.payload.sig');
    expect(v.webhookSecret).toBe('whsec-123456');
  });

  it('refuses URLs, whitespace and too-short values; an empty secret is "none"', () => {
    expect(
      validateUdoraCredentials({ apiToken: 'https://apis.udora.com/apiseller' })
        .errors.apiToken,
    ).toMatch(/web address/);
    expect(
      validateUdoraCredentials({ apiToken: 'abc def ghi jkl mno pqr' }).errors
        .apiToken,
    ).toMatch(/spaces/);
    expect(
      validateUdoraCredentials({ apiToken: 'short' }).errors.apiToken,
    ).toMatch(/too short/);
    expect(
      validateUdoraCredentials({
        apiToken: 'a'.repeat(32),
        webhookSecret: 'https://x.example',
      }).errors.webhookSecret,
    ).toMatch(/web address/);
    expect(
      validateUdoraCredentials({ apiToken: 'a'.repeat(32), webhookSecret: '' })
        .webhookSecret,
    ).toBeNull();
  });

  it('webhook URL tokens are 256-bit, URL-safe, and routed by hash only', () => {
    const t = newWebhookToken();
    expect(t).toMatch(WEBHOOK_TOKEN_SHAPE);
    expect(webhookTokenHash(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(newWebhookToken()).not.toBe(t);
  });
});

describe('Udora preview masking', () => {
  it('shows only that a phone exists and its last three digits', () => {
    expect(maskPhone('+971 50 123 4567')).toBe('•••• 567');
    expect(maskPhone('')).toBeNull();
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone('12')).toBe('••••');
  });
});

describe('Udora rate limiting and alerts', () => {
  it('Retry-After seconds, capped; a missing or odd header waits the default', () => {
    expect(retryAfterMs('30')).toBe(30_000);
    expect(retryAfterMs(null)).toBe(DEFAULT_RETRY_AFTER_MS);
    expect(retryAfterMs('soon')).toBe(DEFAULT_RETRY_AFTER_MS);
    expect(retryAfterMs('999999')).toBe(60 * 60_000);
  });

  it('the "still waiting" alert never claims a Udora deadline passed', () => {
    const u = staleAlertText({
      provider: 'udora',
      displayId: '98765',
      externalOrderId: '98765',
      acceptBy: null,
    });
    expect(u).toMatch(
      /^Udora order 98765 has been waiting more than 15 minutes/,
    );
    expect(u).not.toMatch(/deadline/);
    expect(
      staleAlertText({
        provider: 'deliveroo',
        displayId: 'A1',
        externalOrderId: 'x',
        acceptBy: null,
      }),
    ).toMatch(/passed its acceptance deadline/);
  });
});

// ---------------------------------------------------------------------------
// Request shape exactly as the Udora Seller API 0.0.1 OpenAPI documents it:
// GET /apiseller/orders/list (query: shopId required; id, page, limit 1..100,
// createdDate Y-m-d optional) and GET /apiseller/orders/view (query: shopId,
// orderId, both required). Bearer token in Authorization, no request body.
describe('Udora request shape (docs)', () => {
  type Sent = {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: unknown;
  };
  const harness = (
    status = 200,
    payload: unknown = { items: [], total: 0 },
  ) => {
    const sent: Sent[] = [];
    const http = new UdoraHttp();
    http.useFetch((url, init) => {
      sent.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return Promise.resolve({
        status,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify(payload)),
      });
    });
    return { api: new UdoraApiClient(http), sent };
  };

  it('orders/list: GET with the documented query, the token only in Authorization', async () => {
    const { api, sent } = harness();
    await api.listOrders('tok-123', 282160, {
      createdDate: '2026-12-03',
      page: 0,
      limit: 100,
    });
    expect(sent).toHaveLength(1);
    const u = new URL(sent[0].url);
    expect(sent[0].method).toBe('GET');
    expect(`${u.origin}${u.pathname}`).toBe(
      'https://apis.udora.com/apiseller/orders/list',
    );
    expect([...u.searchParams.keys()].sort()).toEqual([
      'createdDate',
      'limit',
      'page',
      'shopId',
    ]);
    expect(u.searchParams.get('shopId')).toBe('282160');
    expect(u.searchParams.get('createdDate')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Udora's orders/list pages start at 1 (live 400 for page=0, 2026-12-03).
    expect(u.searchParams.get('page')).toBe('1');
    expect(Number(u.searchParams.get('limit'))).toBeLessThanOrEqual(100);
    expect(sent[0].headers.Authorization).toBe('Bearer tok-123');
    expect(sent[0].body).toBeUndefined();
    expect(sent[0].url).not.toContain('tok-123');
  });

  it('orders/view: GET with shopId and orderId in the query', async () => {
    const { api, sent } = harness(200, { id: 5 });
    await api.viewOrder('tok-123', 162658, 57236022);
    const u = new URL(sent[0].url);
    expect(sent[0].method).toBe('GET');
    expect(u.pathname).toBe('/apiseller/orders/view');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      shopId: '162658',
      orderId: '57236022',
    });
    expect(sent[0].body).toBeUndefined();
  });

  it('orders/list: a 404 (a day with no orders) is an empty page that keeps Udora text', async () => {
    const { api } = harness(404, { message: 'Orders not found' });
    await expect(
      api.listOrders('t', 1, { page: 0, limit: 10 }),
    ).resolves.toEqual({
      items: [],
      total: 0,
      notFound: 'Orders not found',
    });
  });

  it('keeps the field errors Udora sends with a 400', async () => {
    const { api } = harness(400, {
      message: 'Validation failed',
      fields: [{ path: 'page', messages: ['must be at least 1'] }],
    });
    const err = await api
      .listOrders('t', 1, { page: 0, limit: 10 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UdoraApiError);
    expect((err as UdoraApiError).status).toBe(400);
    expect((err as UdoraApiError).path).toBe('orders/list');
    expect((err as UdoraApiError).udoraMessage).toBe(
      'Validation failed (page: must be at least 1)',
    );
  });
});

describe('diagnoseUdoraError', () => {
  const now = new Date('2026-12-03T10:00:00.000Z');
  it('names each failure, never generically', () => {
    expect(
      diagnoseUdoraError(
        new UdoraApiError(403, 'x', 'orders/list', 'Forbidden'),
        now,
      ),
    ).toMatchObject({
      outcome: 'http_error',
      reachedUdora: true,
      httpStatus: 403,
      message: 'Udora refused the request (403, orders/list): Forbidden',
    });
    expect(
      diagnoseUdoraError(new UdoraThrottledError(90_000), now),
    ).toMatchObject({
      outcome: 'throttled',
      message: 'Udora rate limit, retrying at 10:01 UTC',
    });
    const dns = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ENOTFOUND' },
    });
    expect(diagnoseUdoraError(dns, now)).toMatchObject({
      outcome: 'network_error',
      reachedUdora: false,
      message: 'Network error reaching Udora: ENOTFOUND',
    });
    const tls = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'CERT_HAS_EXPIRED' },
    });
    expect(diagnoseUdoraError(tls, now).detail).toBe('CERT_HAS_EXPIRED');
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(diagnoseUdoraError(abort, now)).toMatchObject({
      outcome: 'timeout',
      message: 'Udora did not answer within 15 seconds',
    });
    expect(
      diagnoseUdoraError(new UdoraUnauthorizedError(401), now).outcome,
    ).toBe('token_refused');
    expect(
      diagnoseUdoraError(new UdoraPausedError('rejected'), now).outcome,
    ).toBe('token_refused');
    const ours = diagnoseUdoraError(new RangeError('bad index'), now);
    expect(ours).toMatchObject({
      outcome: 'internal_error',
      detail: 'RangeError: bad index',
    });
    expect(ours.message).toBe(
      "Requital could not process Udora's answer (RangeError)",
    );
  });
});
