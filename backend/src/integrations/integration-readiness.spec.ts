import { replacePlatformValues } from '../platform-config/platform-config.store';
import { noonPlatformEnabled } from '../noon/noon-config';
import { editableKey } from '../platform-config/platform-config.registry';
import {
  integrationReadiness,
  platformWarningFor,
  shopMessageFor,
  type IntegrationKey,
} from './integration-readiness';

const ENV_KEYS = [
  'NOON_MARKETPLACE_ENABLED',
  'DELIVEROO_ENVIRONMENT',
  'DELIVEROO_SANDBOX_CLIENT_ID',
  'DELIVEROO_SANDBOX_CLIENT_SECRET',
  'DELIVEROO_SANDBOX_WEBHOOK_SECRET',
  'SHOPIFY_API_KEY',
  'SHOPIFY_API_SECRET',
  'SHOPIFY_APP_URL',
  'SLIDER_API_KEY',
  'SLIDER_ENVIRONMENT',
];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  replacePlatformValues(new Map());
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  replacePlatformValues(new Map());
});

const of = (
  key: IntegrationKey,
  flags: Record<string, boolean>,
  sliderAccountId: string | null = null,
) => integrationReadiness({ flags, sliderAccountId }).find((r) => r.key === key)!;

describe('noon: platform setting x shop flag', () => {
  const NOT_AVAILABLE = "noon isn't available yet. Contact Requital support.";
  const NOT_ON = "noon isn't turned on for your shop. Contact Requital support.";
  const PLATFORM_OFF =
    'noon is turned off platform-wide (Settings > NOON_MARKETPLACE_ENABLED).';

  it('platform off, flag off: not available, no staff warning', () => {
    const r = of('noon', { noon_marketplace: false });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual(['platform_switch', 'shop_flag']);
    expect(r.shopMessage).toBe(NOT_AVAILABLE);
    expect(r.platformWarning).toBeNull();
  });
  it('platform off, flag on: the shop is told it is not available, staff are warned', () => {
    const r = of('noon', { noon_marketplace: true });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual(['platform_switch']);
    expect(r.shopMessage).toBe(NOT_AVAILABLE);
    expect(r.platformWarning).toBe(PLATFORM_OFF);
  });
  it('platform on, flag off: the shop is told it is not turned on for it', () => {
    replacePlatformValues(new Map([['NOON_MARKETPLACE_ENABLED', 'on']]));
    const r = of('noon', { noon_marketplace: false });
    expect(r.missing).toEqual(['shop_flag']);
    expect(r.shopMessage).toBe(NOT_ON);
    expect(r.platformWarning).toBeNull();
  });
  it('platform on, flag on: ready', () => {
    replacePlatformValues(new Map([['NOON_MARKETPLACE_ENABLED', 'on']]));
    const r = of('noon', { noon_marketplace: true });
    expect(r).toMatchObject({ ready: true, missing: [], shopMessage: null, platformWarning: null });
  });
});

describe('noon switch: platform setting with the env as fallback', () => {
  it('reads backend/.env when no platform setting exists, exactly as before', () => {
    expect(noonPlatformEnabled()).toBe(false);
    for (const v of ['1', 'true', 'TRUE', ' on ']) {
      process.env.NOON_MARKETPLACE_ENABLED = v;
      expect(noonPlatformEnabled()).toBe(true);
    }
    for (const v of ['0', 'false', 'off', 'yes please', '']) {
      process.env.NOON_MARKETPLACE_ENABLED = v;
      expect(noonPlatformEnabled()).toBe(false);
    }
  });
  it('the platform setting wins over the env in both directions', () => {
    process.env.NOON_MARKETPLACE_ENABLED = '1';
    replacePlatformValues(new Map([['NOON_MARKETPLACE_ENABLED', 'off']]));
    expect(noonPlatformEnabled()).toBe(false);
    process.env.NOON_MARKETPLACE_ENABLED = '0';
    replacePlatformValues(new Map([['NOON_MARKETPLACE_ENABLED', 'on']]));
    expect(noonPlatformEnabled()).toBe(true);
  });
  it('the setting accepts on/off (and the env spellings) and refuses anything else', () => {
    for (const v of ['on', 'off', 'ON', '1', '0', 'true', 'false'])
      expect(editableKey('NOON_MARKETPLACE_ENABLED')!.validate(v)).toBeNull();
    expect(editableKey('NOON_MARKETPLACE_ENABLED')!.validate('maybe')).toBe('Enter on or off.');
  });
});

describe('the other integrations name exactly the missing piece', () => {
  it('Deliveroo: environment, then keys and webhook secret, then the shop flag', () => {
    let r = of('deliveroo', { marketplace_channels: true });
    expect(r.missing).toEqual(['environment']);
    expect(r.shopMessage).toBe("Deliveroo isn't live for your shop yet. Contact Requital support.");
    expect(r.platformWarning).toContain('turn on deliveroo_sandbox');
    r = of('deliveroo', { marketplace_channels: true, deliveroo_sandbox: true });
    expect(r.missing).toEqual(['platform_credentials', 'webhook_secret']);
    expect(r.platformWarning).toContain('DELIVEROO_SANDBOX_CLIENT_ID');
    expect(r.platformWarning).toContain('DELIVEROO_SANDBOX_WEBHOOK_SECRET');
    process.env.DELIVEROO_SANDBOX_CLIENT_ID = 'x';
    process.env.DELIVEROO_SANDBOX_CLIENT_SECRET = 'y';
    process.env.DELIVEROO_SANDBOX_WEBHOOK_SECRET = 'z';
    expect(of('deliveroo', { marketplace_channels: true, deliveroo_sandbox: true }).ready).toBe(true);
    expect(of('deliveroo', { marketplace_channels: false, deliveroo_sandbox: true }).missing).toEqual(['shop_flag']);
  });
  it('Talabat: no live integration outside test/dev', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const r = of('talabat', { marketplace_channels: true });
      expect(r.missing).toEqual(['live_integration']);
      expect(r.shopMessage).toBe("Talabat isn't available yet. Contact Requital support.");
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
  it('Udora: only the shop flag', () => {
    expect(of('udora', { udora_integration: false }).shopMessage).toBe(
      "Udora isn't turned on for your shop. Contact Requital support.",
    );
    expect(of('udora', { udora_integration: true }).ready).toBe(true);
  });
  it('Shopify: the app keys, then the shop flag', () => {
    const r = of('shopify', { shopify_integration: true });
    expect(r.missing).toEqual(['platform_credentials']);
    expect(r.platformWarning).toContain('SHOPIFY_API_KEY');
    process.env.SHOPIFY_API_KEY = 'k';
    process.env.SHOPIFY_API_SECRET = 's';
    process.env.SHOPIFY_APP_URL = 'https://api.example.test';
    expect(of('shopify', { shopify_integration: true }).ready).toBe(true);
  });
  it("Slider: Requital's keys, the shop's account id, then the merchant's own switch", () => {
    let r = of('slider', { slider: true });
    expect(r.missing).toEqual(['platform_credentials', 'account_id']);
    expect(r.platformWarning).toContain('SLIDER_API_KEY');
    process.env.SLIDER_API_KEY = 'k';
    process.env.SLIDER_ENVIRONMENT = 'sandbox';
    r = of('slider', { slider: true });
    expect(r.shopMessage).toBe('Slider is waiting for Requital to set up your Slider account. Contact Requital support.');
    expect(of('slider', { slider: true }, 'acct-1').ready).toBe(true);
    expect(of('slider', { slider: false }, 'acct-1').shopMessage).toBe(
      'Slider is turned off for your shop. Turn it on in Integrations > Delivery.',
    );
  });
  it('no message names a setting or value to a merchant, and none uses an em dash', () => {
    const keys: IntegrationKey[] = ['noon', 'deliveroo', 'talabat', 'udora', 'shopify', 'slider'];
    const pieces = ['shop_flag', 'platform_switch', 'live_integration', 'environment', 'platform_credentials', 'webhook_secret', 'account_id'] as const;
    for (const k of keys)
      for (const p of pieces) {
        const m = shopMessageFor(k, p);
        expect(m).not.toMatch(/[A-Z]{3,}_[A-Z]/);
        expect(m).not.toContain('\u2014');
        expect(platformWarningFor(k, p, 'sandbox')).not.toContain('\u2014');
      }
  });
});
