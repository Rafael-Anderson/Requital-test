import { createHmac } from 'crypto';
import { ChannelParseError } from '../channels/channel.types';
import { staleAlertText } from '../channels/channel-sweep.service';
import { retryAfterMs, DEFAULT_RETRY_AFTER_MS } from './udora-api.client';
import {
  deliveryWindow,
  isUdoraCancelledStatus,
  orderTypeFor,
  parseUdoraOrder,
  splitAddress,
  udoraNotes,
  udoraTime,
} from './udora-order-mapper';
import {
  validateUdoraCredentials,
  verifyUdoraSignature,
  WEBHOOK_TOKEN_SHAPE,
  newWebhookToken,
  webhookTokenHash,
} from './udora-security';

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
