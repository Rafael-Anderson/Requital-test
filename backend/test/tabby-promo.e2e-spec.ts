import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { verifySignupEmail } from './helpers/verify-signup-email';

// The Tabby "pay in 4" banner (TabbyPromo, docs.tabby.ai on-site messaging)
// needs the shop's PUBLIC key and MERCHANT CODE in the storefront, and must
// never be handed the secret key. These are the settings behind it.

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface ProviderRow {
  provider: string;
  enabled: boolean;
  hasCredentials: boolean;
  maskedCredentials: Record<string, string> | null;
  publicValues?: Record<string, string>;
}
interface PublicShopBody {
  tabbyPublicKey: string | null;
  tabbyMerchantCode: string | null;
  tabbyPromoOnProduct: boolean;
  tabbyPromoOnCart: boolean;
}

function body<T>(res: Response): T {
  return res.body as T;
}

const SECRET = 'sk_test_TABBY_SECRET_never_public';
const WEBHOOK_SECRET = 'whsec_TABBY_never_public';

describe('Tabby promo banner settings (e2e)', () => {
  let app: INestApplication<App>;
  const runId = Date.now();

  beforeAll(async () => {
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
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Tabby Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );
    return { slug, token: body<AuthResponse>(signup).accessToken };
  }

  const saveTabby = (token: string, payload: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch('/payment-settings/tabby')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
  const publicShop = async (slug: string) =>
    request(app.getHttpServer()).get(`/public/${slug}`).expect(200);
  const tabbyRow = async (token: string) => {
    const res = await request(app.getHttpServer())
      .get('/payment-settings')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return body<ProviderRow[]>(res).find((r) => r.provider === 'tabby')!;
  };

  let a: Awaited<ReturnType<typeof setupShop>>;
  let b: Awaited<ReturnType<typeof setupShop>>;

  beforeAll(async () => {
    a = await setupShop('tabbypromo-a');
    b = await setupShop('tabbypromo-b');
    await saveTabby(a.token, {
      enabled: true,
      credentials: {
        publicKey: 'pk_test_shopA_public',
        secretKey: SECRET,
        webhookSecret: WEBHOOK_SECRET,
        merchantCode: 'shopA_merchant_ae',
      },
    }).expect(200);
  });

  it('publishes the public key, merchant code and both switches (on by default), never a secret', async () => {
    const res = await publicShop(a.slug);
    expect(body<PublicShopBody>(res)).toMatchObject({
      tabbyPublicKey: 'pk_test_shopA_public',
      tabbyMerchantCode: 'shopA_merchant_ae',
      tabbyPromoOnProduct: true,
      tabbyPromoOnCart: true,
    });
    expect(res.text).not.toContain(SECRET);
    expect(res.text).not.toContain(WEBHOOK_SECRET);
  });

  it('shows the public key and merchant code back to the admin as typed, and masks the secrets', async () => {
    const row = await tabbyRow(a.token);
    expect(row.publicValues).toMatchObject({
      publicKey: 'pk_test_shopA_public',
      merchantCode: 'shopA_merchant_ae',
    });
    expect(row.maskedCredentials?.secretKey).toBeDefined();
    expect(row.maskedCredentials?.publicKey).toBeUndefined();
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(JSON.stringify(row)).not.toContain(WEBHOOK_SECRET);
  });

  it('a switch can be turned off on its own without wiping the secret key', async () => {
    await saveTabby(a.token, {
      credentials: { promoOnProduct: 'false' },
    }).expect(200);
    const pub = body<PublicShopBody>(await publicShop(a.slug));
    expect(pub.tabbyPromoOnProduct).toBe(false);
    expect(pub.tabbyPromoOnCart).toBe(true);
    const row = await tabbyRow(a.token);
    expect(row.maskedCredentials?.secretKey).toBeDefined();
    expect(row.maskedCredentials?.webhookSecret).toBeDefined();
    await saveTabby(a.token, {
      credentials: { promoOnProduct: 'true' },
    }).expect(200);
  });

  it('rejects a switch value other than true or false', async () => {
    await saveTabby(a.token, {
      credentials: { promoOnCart: 'yes' },
    }).expect(400);
  });

  it('is tenant isolated: shop B sees none of shop A settings, publicly or in admin', async () => {
    const pub = await publicShop(b.slug);
    expect(body<PublicShopBody>(pub)).toMatchObject({
      tabbyPublicKey: null,
      tabbyMerchantCode: null,
      tabbyPromoOnProduct: false,
      tabbyPromoOnCart: false,
    });
    expect(pub.text).not.toContain('shopA');
    const row = await tabbyRow(b.token);
    expect(row.hasCredentials).toBe(false);
    expect(JSON.stringify(row)).not.toContain('shopA');
  });

  it('shows nothing without a merchant code, or once Tabby is turned off', async () => {
    const c = await setupShop('tabbypromo-c');
    await saveTabby(c.token, {
      enabled: true,
      credentials: {
        publicKey: 'pk_test_shopC',
        secretKey: SECRET,
        webhookSecret: WEBHOOK_SECRET,
      },
    }).expect(200);
    expect(body<PublicShopBody>(await publicShop(c.slug))).toMatchObject({
      tabbyPublicKey: null,
      tabbyPromoOnProduct: false,
    });

    await saveTabby(c.token, {
      credentials: { merchantCode: 'shopC_mc' },
    }).expect(200);
    expect(
      body<PublicShopBody>(await publicShop(c.slug)).tabbyPromoOnProduct,
    ).toBe(true);

    await saveTabby(c.token, { enabled: false }).expect(200);
    expect(body<PublicShopBody>(await publicShop(c.slug))).toMatchObject({
      tabbyPublicKey: null,
      tabbyMerchantCode: null,
      tabbyPromoOnProduct: false,
      tabbyPromoOnCart: false,
    });
  });
});
