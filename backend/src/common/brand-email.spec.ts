import { readFileSync } from 'node:fs';
import {
  requitalEmailHeaderRow,
  requitalEmailLogoBlock,
  requitalEmailLogoUrl,
} from './brand-email';
import { REQUITAL_WORDMARK_R_LIGHT_SVG } from './brand-logo-svg';
import { renderAppHomeHtml } from '../shopify/shopify-app-home.page';

describe('Requital email logo', () => {
  it('is a PNG (not SVG) on the public admin host, with alt "Requital"', () => {
    for (const html of [requitalEmailHeaderRow(), requitalEmailLogoBlock()]) {
      expect(html).toMatch(
        /<img src="https:\/\/[^"]+\/brand\/email-wordmark-r-dark@2x\.png" width="200" height="41" alt="Requital"/,
      );
      expect(html).not.toMatch(/\.svg/);
    }
  });

  it('uses an https ADMIN_URL and never a local one', () => {
    expect(requitalEmailLogoUrl('https://admin.requital.io/')).toBe(
      'https://admin.requital.io/brand/email-wordmark-r-dark@2x.png',
    );
    expect(requitalEmailLogoUrl('http://localhost:3001')).toBe(
      'https://admin.requital.io/brand/email-wordmark-r-dark@2x.png',
    );
    expect(requitalEmailLogoUrl(undefined)).toBe(
      'https://admin.requital.io/brand/email-wordmark-r-dark@2x.png',
    );
  });
});

describe('Shopify App Home logo', () => {
  it('shows the Requital logo as a data: image (allowed by its CSP)', () => {
    const html = renderAppHomeHtml({
      apiKey: null,
      privacyUrl: 'https://admin.requital.io/legal/privacy',
      supportUrl: 'https://admin.requital.io/support',
    });
    const b64 = Buffer.from(REQUITAL_WORDMARK_R_LIGHT_SVG).toString(
      'base64',
    );
    expect(html).toContain(
      `<img src="data:image/svg+xml;base64,${b64}" alt="Requital"`,
    );
    expect(REQUITAL_WORDMARK_R_LIGHT_SVG).toContain('fill="#008080"');
  });
});

describe('Requital emails use the logo, shop emails do not', () => {
  // Read the templates as source: the staff reset/verify/invite mails and the
  // merchant low-stock digest are Requital's; order mails to a shop's
  // customers must never carry Requital's logo.
  const src = (p: string) => readFileSync(`${__dirname}/../${p}`, 'utf8');

  it('staff password reset, verification and invite emails', () => {
    const auth = src('auth/auth.service.ts');
    expect(auth.match(/\$\{requitalEmailHeaderRow\(\)\}/g)).toHaveLength(3);
    expect(auth).not.toContain('font-weight:600;">Requital</span>');
  });

  it('merchant low-stock digest and platform 2FA notice', () => {
    expect(src('products/low-stock-digest.service.ts')).toContain(
      '${requitalEmailHeaderRow()}',
    );
    expect(src('platform-admin/platform-admin.service.ts')).toContain(
      '${requitalEmailLogoBlock()}',
    );
  });

  it('never in the shop-branded order emails', () => {
    expect(src('orders/order-email.ts')).not.toContain('brand-email');
    expect(src('orders/order-notifications.service.ts')).not.toContain(
      'brand-email',
    );
  });
});

describe('the R wordmark', () => {
  it('uses the R mark as its first letter and never repeats the R', () => {
    // The mark's R body path, then the wordmark's own R path (dropped).
    expect(REQUITAL_WORDMARK_R_LIGHT_SVG).toContain('d="M656.56,345.38');
    expect(REQUITAL_WORDMARK_R_LIGHT_SVG).not.toContain('d="M270.35,708.92');
    expect(REQUITAL_WORDMARK_R_LIGHT_SVG.match(/<circle /g)).toHaveLength(2);
  });
});
