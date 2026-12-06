// Requital's own logo in Requital's own emails (staff password reset, email
// verification, staff invites, platform notices, merchant alerts). NEVER used
// in mail that speaks for a shop to its customers: those stay shop-branded.
//
// Many email clients block SVG, so this is a PNG at 2x (brand/png, built by
// tools/brand/build-assets.js and served by the admin at /brand/). The image
// URL must be public https, so a local ADMIN_URL falls back to production.

// The R wordmark (brand/png/email-wordmark-r-dark@2x.png, 400x82), shown at
// half size. The older email-logo-*@2x.png files stay served so emails already
// delivered keep their image.
export const REQUITAL_EMAIL_LOGO_WIDTH = 200;
export const REQUITAL_EMAIL_LOGO_HEIGHT = 41;

export function requitalEmailLogoUrl(adminUrl = process.env.ADMIN_URL): string {
  const base =
    adminUrl && /^https:\/\/[^\s/]+$/.test(adminUrl.replace(/\/+$/, ''))
      ? adminUrl.replace(/\/+$/, '')
      : 'https://admin.requital.io';
  return `${base}/brand/email-wordmark-r-dark@2x.png`;
}

// The header row of the table-based layout every Requital email uses: the
// off-white and mint R wordmark on the brand's near-black #0A1618.
export function requitalEmailHeaderRow(): string {
  return `<tr><td style="background-color:#0A1618;padding:18px 24px;text-align:center;vertical-align:middle;"><img src="${requitalEmailLogoUrl()}" width="${REQUITAL_EMAIL_LOGO_WIDTH}" height="${REQUITAL_EMAIL_LOGO_HEIGHT}" alt="Requital" style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;height:${REQUITAL_EMAIL_LOGO_HEIGHT}px;width:${REQUITAL_EMAIL_LOGO_WIDTH}px;"></td></tr>`;
}

// For a plain-paragraph Requital email (no table layout of its own).
export function requitalEmailLogoBlock(): string {
  return `<div style="background-color:#0A1618;padding:18px 24px;text-align:center;border-radius:8px 8px 0 0;"><img src="${requitalEmailLogoUrl()}" width="${REQUITAL_EMAIL_LOGO_WIDTH}" height="${REQUITAL_EMAIL_LOGO_HEIGHT}" alt="Requital" style="display:inline-block;border:0;height:${REQUITAL_EMAIL_LOGO_HEIGHT}px;width:${REQUITAL_EMAIL_LOGO_WIDTH}px;"></div>`;
}
