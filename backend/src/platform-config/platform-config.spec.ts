import { PLATFORM_CREDENTIAL_ENV } from '../common/credential-sanitize';
import {
  EDITABLE_PLATFORM_KEY_NAMES,
  SERVER_ONLY_KEYS,
  editableKey,
} from './platform-config.registry';
import {
  platformEnv,
  platformEnvSource,
  platformWhatsAppConfigured,
  replacePlatformValues,
} from './platform-config.store';
import { valueFingerprint } from './platform-config.service';

const problem = (name: string, value: string) => editableKey(name)!.validate(value);

describe('platform key registry', () => {
  it('editable keys are exactly the startup sanitiser list', () => {
    expect([...EDITABLE_PLATFORM_KEY_NAMES].sort()).toEqual([...PLATFORM_CREDENTIAL_ENV].sort());
  });

  it('server-only secrets are never editable', () => {
    for (const k of SERVER_ONLY_KEYS) expect(editableKey(k.name)).toBeUndefined();
    for (const n of ['CREDENTIAL_ENCRYPTION_KEY', 'PLATFORM_JWT_SECRET', 'DATABASE_URL', 'JWT_SECRET', 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY']) {
      expect(SERVER_ONLY_KEYS.some((k) => k.name === n)).toBe(true);
    }
  });

  it('validates per key with a friendly message', () => {
    expect(problem('PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '123456789012345')).toBeNull();
    expect(problem('PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '12345abc')).toMatch(/digits/);
    expect(problem('STRIPE_SECRET_KEY', 'sk_live_abc123')).toBeNull();
    expect(problem('STRIPE_SECRET_KEY', 'rk_test_abc123')).toBeNull();
    expect(problem('STRIPE_SECRET_KEY', 'pk_live_abc123')).toMatch(/sk_live_/);
    expect(problem('STRIPE_WEBHOOK_SECRET', 'whsec_abc')).toBeNull();
    expect(problem('RESEND_API_KEY', 'abc')).toMatch(/re_/);
    expect(problem('SLIDER_ENVIRONMENT', 'staging')).toMatch(/sandbox or production/);
    expect(problem('SHOPIFY_APP_URL', 'http://evil.example')).toMatch(/https/);
    expect(problem('SHOPIFY_APP_URL', 'https://api.requital.io')).toBeNull();
    expect(problem('SHOPIFY_SCOPES', 'read_products, write_orders')).toBeNull();
  });

  it('refuses a URL or whitespace in a secret field', () => {
    for (const n of ['TABBY_SECRET_KEY', 'PLATFORM_WHATSAPP_ACCESS_TOKEN', 'SLIDER_API_KEY', 'SHOPIFY_API_SECRET']) {
      expect(problem(n, 'https://api.requital.io/payments/webhook/nomod')).toMatch(/URL/);
      expect(problem(n, 'www.example.com')).toMatch(/URL/);
      expect(problem(n, 'two words')).toMatch(/spaces/);
      expect(problem(n, '')).toMatch(/Enter a value/);
    }
  });
});

describe('platformEnv precedence', () => {
  const NAME = 'TABBY_SECRET_KEY';
  const saved = process.env[NAME];
  afterEach(() => {
    replacePlatformValues(new Map());
    if (saved === undefined) delete process.env[NAME];
    else process.env[NAME] = saved;
  });

  it('platform value, else env, else not configured', () => {
    delete process.env[NAME];
    replacePlatformValues(new Map());
    expect(platformEnv(NAME)).toBeUndefined();
    expect(platformEnvSource(NAME)).toBe('none');

    process.env[NAME] = 'from-env';
    expect(platformEnv(NAME)).toBe('from-env');
    expect(platformEnvSource(NAME)).toBe('env');

    replacePlatformValues(new Map([[NAME, 'from-platform']]));
    expect(platformEnv(NAME)).toBe('from-platform');
    expect(platformEnvSource(NAME)).toBe('platform');

    // Cleared platform value falls straight back to the env value.
    replacePlatformValues(new Map());
    expect(platformEnv(NAME)).toBe('from-env');
  });

  it('sanitises the env value on use (pasted invisible characters)', () => {
    process.env[NAME] = '⁩secret​ ';
    expect(platformEnv(NAME)).toBe('secret');
    process.env[NAME] = '​';
    expect(platformEnv(NAME)).toBeUndefined();
    expect(platformEnvSource(NAME)).toBe('none');
  });

  it('WhatsApp counts as configured only with both values', () => {
    replacePlatformValues(new Map([['PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '123456789012']]));
    const t = process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN;
    delete process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN;
    expect(platformWhatsAppConfigured()).toBe(false);
    replacePlatformValues(new Map([
      ['PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '123456789012'],
      ['PLATFORM_WHATSAPP_ACCESS_TOKEN', 'EAAx'],
    ]));
    expect(platformWhatsAppConfigured()).toBe(true);
    if (t !== undefined) process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN = t;
  });
});

describe('valueFingerprint', () => {
  it('is a short stable prefix that never contains the value', () => {
    const fp = valueFingerprint('sk_live_secretvalue')!;
    expect(fp).toMatch(/^[0-9a-f]{8}$/);
    expect(valueFingerprint('sk_live_secretvalue')).toBe(fp);
    expect(valueFingerprint('sk_live_other')).not.toBe(fp);
    expect(valueFingerprint(null)).toBeNull();
  });
});
