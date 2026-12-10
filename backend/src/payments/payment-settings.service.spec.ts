import type { FeaturesService } from '../features/features.service';
import { PaymentSettingsService } from './payment-settings.service';
import { PaymentProviderRegistry } from './payment-provider.registry';
import type { DatabaseService } from '../database/database.service';
import type { ShopService } from '../shop/shop.service';

jest.mock('../common/crypto', () => ({
  encrypt: (v: string) => v,
  decrypt: (v: string) => v,
}));

interface MockDb {
  query: jest.Mock;
}

function createMockDb(
  rows: { provider: string; enabled: boolean; credentials: string | null }[],
): DatabaseService & MockDb {
  const query = jest.fn().mockImplementation((sql: string) => {
    if (sql.includes('SELECT credentials FROM shoppaymentprovider')) {
      const row = rows.find((r) => r.provider === 'tabby');
      return Promise.resolve([{ credentials: row?.credentials ?? null }]);
    }
    // isEnabled's "SELECT * FROM shoppaymentprovider WHERE shopId = ?"
    return Promise.resolve(rows);
  });
  return { query } as unknown as DatabaseService & MockDb;
}

const mockShopService = {} as ShopService;
const mockFeatures = {
  isEnabled: jest.fn().mockResolvedValue(true),
} as unknown as FeaturesService;
const registry = new PaymentProviderRegistry();

describe('PaymentSettingsService.resolveTabbyPromo', () => {
  const oldEnv = process.env.TABBY_PUBLIC_KEY;
  afterEach(() => {
    process.env.TABBY_PUBLIC_KEY = oldEnv;
  });
  const serviceFor = (
    rows: { provider: string; enabled: boolean; credentials: string | null }[],
  ) =>
    new PaymentSettingsService(
      createMockDb(rows),
      mockShopService,
      registry,
      mockFeatures,
    );
  const tabby = (enabled: boolean, creds: Record<string, string> | null) => [
    {
      provider: 'tabby',
      enabled,
      credentials: creds ? JSON.stringify(creds) : null,
    },
  ];

  it('is null when Tabby is not enabled for the shop', async () => {
    const s = serviceFor(
      tabby(false, { publicKey: 'pk_1', merchantCode: 'mc_1' }),
    );
    expect(await s.resolveTabbyPromo(1)).toBeNull();
  });

  it('returns only the public key, merchant code and switches (never the secret key)', async () => {
    const s = serviceFor(
      tabby(true, {
        publicKey: 'pk_1',
        merchantCode: 'mc_1',
        secretKey: 'sk_secret_1',
        webhookSecret: 'whsec_1',
      }),
    );
    const promo = await s.resolveTabbyPromo(1);
    expect(promo).toEqual({
      publicKey: 'pk_1',
      merchantCode: 'mc_1',
      onProduct: true,
      onCart: true,
    });
    expect(JSON.stringify(promo)).not.toContain('sk_secret_1');
    expect(JSON.stringify(promo)).not.toContain('whsec_1');
  });

  it('honours the product and cart switches', async () => {
    const s = serviceFor(
      tabby(true, {
        publicKey: 'pk_1',
        merchantCode: 'mc_1',
        promoOnProduct: 'false',
        promoOnCart: 'true',
      }),
    );
    expect(await s.resolveTabbyPromo(1)).toMatchObject({
      onProduct: false,
      onCart: true,
    });
  });

  it('is null without a merchant code (no fallback to the public key)', async () => {
    const s = serviceFor(tabby(true, { publicKey: 'pk_1' }));
    expect(await s.resolveTabbyPromo(1)).toBeNull();
  });

  it('is null when no public key resolves anywhere', async () => {
    delete process.env.TABBY_PUBLIC_KEY;
    const s = serviceFor(tabby(true, { merchantCode: 'mc_1' }));
    expect(await s.resolveTabbyPromo(1)).toBeNull();
  });
});
