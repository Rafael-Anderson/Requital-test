import { generateKeyPairSync, verify } from 'crypto';
import {
  buildLoginJwt,
  keyIdLast4,
  NoonKeyError,
  parseNoonKeyFile,
} from './noon-key';
import {
  canonicalFromNoon,
  isoOrNull,
  noonPrice,
  noonQty,
  reviewStatusFrom,
  shipBy,
} from './noon-mapping';
import { orderNrFromWebhook } from './noon-orders.service';
import { presentedNoonKey } from './noon.controller';
import { noonPlatformEnabled } from './noon-config';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

describe('noon key file', () => {
  it('parses key_id, private_key and project_code, and signs an RS256 login JWT', () => {
    const key = parseNoonKeyFile(
      JSON.stringify({
        key_id: 'ABCD-1234',
        private_key: pem,
        project_code: 'PRJ9',
      }),
    );
    expect(key).toMatchObject({ keyId: 'ABCD-1234', projectCode: 'PRJ9' });
    expect(keyIdLast4(key.keyId)).toBe('1234');
    const jwt = buildLoginJwt(key, 1_800_000_000_500);
    const [h, p, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as {
      sub: string;
      iat: number;
      jti: string;
    };
    expect(claims.sub).toBe('ABCD-1234');
    expect(claims.iat).toBe(1_800_000_000);
    expect(claims.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${h}.${p}`),
        publicKey,
        Buffer.from(sig, 'base64url'),
      ),
    ).toBe(true);
  });

  it.each([
    ['not json', 'not json'],
    ['no key id', JSON.stringify({ private_key: pem })],
    [
      'no private key',
      JSON.stringify({ key_id: 'ABCD-1234', private_key: 'nope' }),
    ],
  ])('refuses %s without echoing the file', (_l, raw) => {
    try {
      parseNoonKeyFile(raw);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(NoonKeyError);
      expect((e as Error).message).not.toContain('PRIVATE');
    }
  });
});

describe('noon mapping', () => {
  it('prices: markup, rounding to the currency, msrp only above the price', () => {
    expect(noonPrice('100', '120', 10, 'AED')).toEqual({
      price: '110.00',
      msrp: '132.00',
    });
    expect(noonPrice('100', '90', 0, 'AED')).toEqual({
      price: '100.00',
      msrp: null,
    });
    expect(noonPrice('10.505', null, 0, 'KWD')).toEqual({
      price: '10.505',
      msrp: null,
    });
    expect(noonPrice('0', null, 0, 'AED')).toBeNull();
  });

  it('stock: absolute, buffer subtracted, never negative, untracked is null', () => {
    expect(noonQty(10, 2)).toBe(8);
    expect(noonQty(1, 5)).toBe(0);
    expect(noonQty(-3, 0)).toBe(0);
    expect(noonQty(null, 0)).toBeNull();
  });

  it('review status from GetContent', () => {
    expect(
      reviewStatusFrom({
        qc: { status: 'QC_STATUS_REJECTED', rejection_reasons: ['Blurry'] },
      }),
    ).toEqual({ status: 'rejected', reasons: ['Blurry'] });
    expect(
      reviewStatusFrom({
        overall_status: 'OVERALL_STATUS_ACTIVE',
        qc: { status: 'QC_STATUS_APPROVED' },
      }).status,
    ).toBe('live');
    expect(
      reviewStatusFrom({ qc: { status: 'QC_STATUS_PENDING' } }).status,
    ).toBe('pending');
    expect(reviewStatusFrom({ missing_attributes: ['color'] })).toEqual({
      status: 'incomplete',
      reasons: ['Missing: color'],
    });
  });

  it('canonical order: confirmed items only, minor units, no phone or street address', () => {
    const c = canonicalFromNoon(
      {
        fbpi_order_nr: 'N1',
        mp_order_nr: 'NAE1',
        mp_country_code: 'ae',
        currency_code: 'aed',
        warehouse_code: 'W1',
        order_created_at: 'not a date',
        items: [
          {
            mp_item_nr: '1',
            partner_sku: 'S',
            mp_status: 'MP_ITEM_STATUS_CONFIRMED',
            integration_status: 'x',
            delivered_invoice_price: 99.5,
            estimated_shipping_date: '2026-12-21',
          },
          {
            mp_item_nr: '2',
            partner_sku: 'S',
            mp_status: 'MP_ITEM_STATUS_CANCELLED',
            integration_status: 'x',
            delivered_invoice_price: 50,
          },
        ],
      },
      {
        first_name: 'Layla',
        last_name: 'H',
        city: 'Dubai',
        administrative_division: 'Dubai',
      },
    );
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({
      externalItemId: 'S',
      quantity: 1,
      unitPriceMinor: 9950,
    });
    expect(c.totals.totalMinor).toBe(9950);
    expect(c.currency).toBe('AED');
    expect(c.placedAt).toBeNull();
    expect(c.customer).toEqual({
      name: 'Layla H',
      phone: null,
      address: 'Dubai, Dubai',
      notes: null,
    });
    expect(isoOrNull('2026-12-19T08:00:00Z')).toBe('2026-12-19T08:00:00.000Z');
  });

  it('ship-by is the earliest date of the confirmed items', () => {
    const d = shipBy({
      fbpi_order_nr: 'x',
      mp_country_code: 'ae',
      currency_code: 'AED',
      warehouse_code: 'W',
      items: [
        {
          mp_item_nr: '1',
          partner_sku: 'a',
          mp_status: 'MP_ITEM_STATUS_CONFIRMED',
          integration_status: '',
          delivered_invoice_price: 1,
          estimated_shipping_date: '2026-12-22',
        },
        {
          mp_item_nr: '2',
          partner_sku: 'a',
          mp_status: 'MP_ITEM_STATUS_CONFIRMED',
          integration_status: '',
          delivered_invoice_price: 1,
          estimated_shipping_date: '2026-12-20',
        },
      ],
    });
    expect(d?.toISOString().slice(0, 10)).toBe('2026-12-20');
  });
});

describe('noon webhook parsing', () => {
  it('reads only a well-formed ORDER_SYNC order number', () => {
    expect(
      orderNrFromWebhook({
        event_type: 'FBPI::ORDER_SYNC',
        event_schema_version: 1,
        payload: { order_nr: 'AB-12' },
      }),
    ).toBe('AB-12');
    expect(
      orderNrFromWebhook({
        event_type: 'FBPO::PO_SYNC',
        payload: { order_nr: 'AB' },
      }),
    ).toBeNull();
    expect(
      orderNrFromWebhook({
        event_type: 'FBPI::ORDER_SYNC',
        payload: { order_nr: '../x' },
      }),
    ).toBeNull();
    expect(
      orderNrFromWebhook({
        event_type: 'FBPI::ORDER_SYNC',
        event_schema_version: 2,
        payload: { order_nr: 'AB' },
      }),
    ).toBeNull();
  });

  it('accepts the API key in the documented-likely headers', () => {
    expect(presentedNoonKey({ 'x-api-key': ' k1 ' })).toBe('k1');
    expect(presentedNoonKey({ authorization: 'Bearer k2' })).toBe('k2');
    expect(presentedNoonKey({})).toBeNull();
  });

  it('the platform switch is off unless set', () => {
    const prev = process.env.NOON_MARKETPLACE_ENABLED;
    delete process.env.NOON_MARKETPLACE_ENABLED;
    expect(noonPlatformEnabled()).toBe(false);
    process.env.NOON_MARKETPLACE_ENABLED = 'true';
    expect(noonPlatformEnabled()).toBe(true);
    if (prev === undefined) delete process.env.NOON_MARKETPLACE_ENABLED;
    else process.env.NOON_MARKETPLACE_ENABLED = prev;
  });
});
