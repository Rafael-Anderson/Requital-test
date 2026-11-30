import { createHmac } from 'crypto';
import { isMyshopifyDomain, normaliseShopDomain } from './shopify-domain';
import { verifyShopifyQueryHmac, verifyShopifyWebhookHmac } from './shopify-hmac';
import {
  fromGraphqlOrder,
  ORDER_NODE_FIELDS,
  fromWebhookOrder,
  isCashOnDelivery,
  mapPaymentStatus,
  shopifyMoneyToMinor,
} from './shopify-order-mapper';
import { appOrigin, missingScopes, parseScopes, readShopifyConfig } from './shopify-config';
import { nextPaymentStatus } from './shopify-import.service';
import { shopifyAdminOrderUrl } from './shopify.controller';
import { dataRequestOrdersLine } from './shopify-webhooks.service';

describe('shopify domain', () => {
  it.each([
    ['mystore', 'mystore.myshopify.com'],
    ['MyStore.myshopify.com', 'mystore.myshopify.com'],
    [' https://my-store.myshopify.com/admin/orders ', 'my-store.myshopify.com'],
  ])('normalises %p', (input, out) => expect(normaliseShopDomain(input)).toBe(out));

  it.each(['', 'evil.com', 'shop.example.com', 'x.myshopify.com.evil.com', '-x.myshopify.com', 'a b.myshopify.com', 'a..myshopify.com', 'myshopify.com', 42, null])(
    'refuses %p',
    (input) => expect(normaliseShopDomain(input)).toBeNull(),
  );

  it('only myshopify hosts pass the outbound check', () => {
    expect(isMyshopifyDomain('a.myshopify.com')).toBe(true);
    expect(isMyshopifyDomain('a.myshopify.com:443')).toBe(false);
    expect(isMyshopifyDomain('a.myshopify.com@evil.com')).toBe(false);
  });
});

describe('shopify hmac', () => {
  const secret = 's3cret';
  it('verifies a webhook body in constant time and refuses anything else', () => {
    const body = Buffer.from('{"a":1}');
    const good = createHmac('sha256', secret).update(body).digest('base64');
    expect(verifyShopifyWebhookHmac(body, good, secret)).toBe(true);
    expect(verifyShopifyWebhookHmac(Buffer.from('{"a":2}'), good, secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(body, good, 'other')).toBe(false);
    expect(verifyShopifyWebhookHmac(body, undefined, secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(body, [good], secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(body, good, '')).toBe(false);
  });

  it('verifies the OAuth query (sorted, hmac excluded) and refuses repeated params', () => {
    const q = { shop: 'a.myshopify.com', code: 'c', state: 's', timestamp: '1' };
    const msg = Object.keys(q).sort().map((k) => `${k}=${q[k as keyof typeof q]}`).join('&');
    const hmac = createHmac('sha256', secret).update(msg).digest('hex');
    expect(verifyShopifyQueryHmac({ ...q, hmac }, secret)).toBe(true);
    expect(verifyShopifyQueryHmac({ ...q, shop: 'b.myshopify.com', hmac }, secret)).toBe(false);
    expect(verifyShopifyQueryHmac({ ...q, code: ['c', 'd'], hmac }, secret)).toBe(false);
    expect(verifyShopifyQueryHmac({ ...q }, secret)).toBe(false);
  });
});

describe('shopify money', () => {
  it('parses decimal strings exactly per currency, never rounding', () => {
    expect(shopifyMoneyToMinor('10.50', 'AED')).toBe(1050);
    expect(shopifyMoneyToMinor('10.5', 'AED')).toBe(1050);
    expect(shopifyMoneyToMinor('10.505', 'KWD')).toBe(10505);
    expect(shopifyMoneyToMinor('0.1', 'AED')).toBe(10);
    expect(() => shopifyMoneyToMinor('1.005', 'AED')).toThrow(/more decimals/);
    expect(shopifyMoneyToMinor('1.0000', 'AED')).toBe(100);
    expect(() => shopifyMoneyToMinor('-1', 'AED')).toThrow();
    expect(() => shopifyMoneyToMinor('1e3', 'AED')).toThrow();
    expect(shopifyMoneyToMinor(null, 'AED')).toBeNull();
    expect(shopifyMoneyToMinor('', 'AED')).toBeNull();
  });
});

describe('shopify mapping', () => {
  const base = {
    id: 5,
    currency: 'AED',
    financial_status: 'paid',
    line_items: [{ id: 1, title: 'Roses', quantity: 1, price: '10.00', variant_id: 9 }],
    total_price: '10.00',
  };

  it('reads a webhook order; unknown figures stay null, never 0', () => {
    const d = fromWebhookOrder(base);
    expect(d.legacyId).toBe('5');
    expect(d.totals).toEqual({ subtotalMinor: null, shippingMinor: null, taxMinor: null, discountMinor: null, totalMinor: 1000 });
    expect(d.lines[0]).toMatchObject({ externalItemId: 'variant:9', unitPriceMinor: 1000, taxMinor: null, discountMinor: null });
    expect(d.shipping).toBeNull();
  });

  it('refuses an order without id, currency, lines or total', () => {
    expect(() => fromWebhookOrder({ ...base, id: undefined })).toThrow();
    expect(() => fromWebhookOrder({ ...base, currency: 'xx' })).toThrow();
    expect(() => fromWebhookOrder({ ...base, line_items: [] })).toThrow();
    expect(() => fromWebhookOrder({ ...base, total_price: undefined })).toThrow();
  });

  it('reads a GraphQL order with an https image only', () => {
    const m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'KWD' } });
    const d = fromGraphqlOrder({
      id: 'gid://shopify/Order/77', legacyResourceId: '77', displayFinancialStatus: 'PARTIALLY_REFUNDED',
      totalPriceSet: m('1.250'),
      lineItems: { nodes: [
        { id: 'gid://shopify/LineItem/1', title: 'A', quantity: 1, originalUnitPriceSet: { shopMoney: { amount: '1.250' } }, image: { url: 'http://insecure/x.jpg' }, variant: { id: 'gid://shopify/ProductVariant/4' } },
      ] },
    });
    expect(d.currency).toBe('KWD');
    expect(d.totals.totalMinor).toBe(1250);
    expect(d.financialStatus).toBe('partially_refunded');
    expect(d.lines[0].imageUrl).toBeNull();
    expect(d.lines[0].externalItemId).toBe('variant:4');
  });

  it('reads the customer from defaultEmailAddress / defaultPhoneNumber (Customer.email / phone are deprecated in 2026-10)', () => {
    expect(ORDER_NODE_FIELDS).toContain('defaultEmailAddress { emailAddress }');
    expect(ORDER_NODE_FIELDS).toContain('defaultPhoneNumber { phoneNumber }');
    // The deprecated scalar fields are no longer requested on Customer.
    const customerSel = /customer \{([^}]*(\{[^}]*\}[^}]*)*)\}/.exec(ORDER_NODE_FIELDS)?.[1] ?? '';
    expect(customerSel).not.toMatch(/(^|\s)email(\s|$)/);
    expect(customerSel).not.toMatch(/(^|\s)phone(\s|$)/);
    const m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'AED' } });
    const base = {
      id: 'gid://shopify/Order/78', legacyResourceId: '78', totalPriceSet: m('10.00'),
      lineItems: { nodes: [{ id: 'gid://shopify/LineItem/2', title: 'B', quantity: 1, originalUnitPriceSet: { shopMoney: { amount: '10.00' } } }] },
    };
    const d = fromGraphqlOrder({
      ...base,
      email: 'order@example.com', phone: '+971500000001',
      customer: { id: 'gid://shopify/Customer/5', firstName: 'Sara', lastName: 'K', defaultEmailAddress: { emailAddress: 'sara@example.com' }, defaultPhoneNumber: { phoneNumber: '+971500000002' } },
    });
    expect(d.customer).toEqual({ id: '5', name: 'Sara K', email: 'sara@example.com', phone: '+971500000002' });
    // Same precedence as before: no customer value -> the order's own.
    const e = fromGraphqlOrder({
      ...base, email: 'order@example.com', phone: '+971500000001',
      customer: { id: 'gid://shopify/Customer/6', firstName: 'Ali', lastName: null, defaultEmailAddress: null, defaultPhoneNumber: null },
    });
    expect(e.customer.email).toBe('order@example.com');
    expect(e.customer.phone).toBe('+971500000001');
    // Withheld by Shopify (protected data not approved): the whole customer is null.
    const f = fromGraphqlOrder({ ...base, customer: null, email: null, phone: null });
    expect(f.customer).toEqual({ id: null, name: null, email: null, phone: null });
  });

  it('maps payment statuses and only ever moves forward', () => {
    expect(['paid', 'partially_refunded', 'refunded', 'pending', 'authorized', 'voided', null].map(mapPaymentStatus)).toEqual([
      'paid', 'paid', 'refunded', 'unpaid', 'unpaid', 'unpaid', 'unpaid',
    ]);
    expect(nextPaymentStatus('paid', 'unpaid')).toBe('paid');
    expect(nextPaymentStatus('unpaid', 'paid')).toBe('paid');
    expect(nextPaymentStatus('paid', 'refunded')).toBe('refunded');
    expect(isCashOnDelivery(['Cash on Delivery (COD)'])).toBe(true);
    expect(isCashOnDelivery(['shopify_payments'])).toBe(false);
  });
});

describe('shopify config', () => {
  const keep = { ...process.env };
  afterEach(() => {
    process.env = { ...keep };
  });

  it('is unavailable (null) unless key, secret and an https app URL are set', () => {
    delete process.env.SHOPIFY_API_KEY;
    expect(readShopifyConfig()).toBeNull();
    process.env.SHOPIFY_API_KEY = 'k';
    process.env.SHOPIFY_API_SECRET = 's';
    process.env.SHOPIFY_APP_URL = 'http://api.example.com';
    expect(readShopifyConfig()).toBeNull();
    process.env.SHOPIFY_APP_URL = 'https://api.example.com/';
    process.env.SHOPIFY_SCOPES = 'read_products, bad scope!';
    const c = readShopifyConfig()!;
    expect(c.appUrl).toBe('https://api.example.com');
    expect(c.scopes).toEqual(['write_orders', 'write_merchant_managed_fulfillment_orders', 'read_products']);
  });

  it('parses scopes and reports missing required ones', () => {
    expect(parseScopes('a_b, c ,a_b')).toEqual(['a_b', 'c']);
    expect(missingScopes('write_orders')).toEqual(['write_merchant_managed_fulfillment_orders']);
    expect(appOrigin('https://user:pw@x.com')).toBeNull();
    expect(appOrigin('http://localhost:3000')).toBe('http://localhost:3000');
  });

  it('builds the merchant admin link only from a valid handle and id', () => {
    expect(shopifyAdminOrderUrl('my-store.myshopify.com', '123')).toBe('https://admin.shopify.com/store/my-store/orders/123');
    expect(shopifyAdminOrderUrl('my-store.myshopify.com', '12/3')).toBeNull();
  });
});

describe('dataRequestOrdersLine', () => {
  it('names the orders by number (with the Shopify name) and nothing personal', () => {
    expect(dataRequestOrdersLine([])).toBe('No order in Requital holds their data.');
    expect(dataRequestOrdersLine([{ shopOrderNumber: 12, orderName: '#1042' }, { shopOrderNumber: 15, orderName: null }])).toBe(
      'Orders in Requital holding their data: #12 (Shopify #1042), #15.',
    );
  });

  it('caps a long list', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ shopOrderNumber: i + 1, orderName: null }));
    const line = dataRequestOrdersLine(rows);
    expect(line).toContain('#20');
    expect(line).not.toContain('#21,');
    expect(line).toMatch(/and 5 more\.$/);
  });
});
