import type { Request } from 'express';
import { corsFor } from './cors';

const ask = (origin: string | undefined, url: string) => {
  const cors = corsFor((host) => Promise.resolve(host === 'my-shop.com'));
  return new Promise<Record<string, unknown>>((resolve) =>
    cors(
      { headers: { origin }, originalUrl: url, url } as unknown as Request,
      (_err, options) => resolve(options as Record<string, unknown>),
    ),
  );
};

describe('corsFor', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('gives cookies to the admin only', async () => {
    process.env.ADMIN_ORIGINS =
      'https://admin.requital.io,https://shop-a.requital.io';
    expect(await ask('https://admin.requital.io', '/orders')).toMatchObject({
      origin: 'https://admin.requital.io',
      credentials: true,
    });
    // a shop address in the setting by mistake is still a shop
    expect(await ask('https://shop-a.requital.io', '/orders')).toEqual({
      origin: false,
    });
  });

  it('knows the admin even when the setting forgets it', async () => {
    process.env.ADMIN_ORIGINS = '';
    delete process.env.ADMIN_URL;
    expect(await ask('https://admin.requital.io', '/auth/me')).toMatchObject({
      credentials: true,
    });
  });

  it.each(['https://shop-a.requital.io', 'https://my-shop.com'])(
    'lets a shop page (%s) read public routes and files, without cookies',
    async (origin) => {
      for (const url of [
        '/public/shop-a/products?x=1',
        '/uploads/1/font.woff2',
      ]) {
        const got = await ask(origin, url);
        expect(got.origin).toBe(origin);
        expect(got.credentials).toBeUndefined();
      }
      for (const url of [
        '/orders',
        '/delivery-runs/1/stops/2/proof-photo',
        '/platform-admin/shops',
        '/auth/me',
        '/publicly',
      ]) {
        expect(await ask(origin, url)).toEqual({ origin: false });
      }
    },
  );

  it('refuses everyone else', async () => {
    for (const origin of [
      undefined,
      'null',
      'https://evil.com',
      'http://shop-a.requital.io',
      'https://requital.io.evil.com',
    ]) {
      expect(await ask(origin, '/public/shop-a')).toEqual({ origin: false });
    }
  });
});
