import { test, expect } from '@playwright/test';
import { ADMIN_URL } from '../urls';

// Requital brand (2026-12): the admin serves its own icons and logo files, and
// the sign-in screens (merchant and platform) show the Requital logo. No sign-in
// or seeding needed.
test.setTimeout(120_000);

test('admin serves the Requital favicon, manifest, link-preview image and email logo', async ({ request }) => {
  const files: [string, RegExp][] = [
    ['/favicon.ico', /image\/(x-icon|vnd\.microsoft\.icon)/],
    ['/icon.svg', /image\/svg\+xml/],
    ['/apple-icon.png', /image\/png/],
    ['/opengraph-image.png', /image\/png/],
    ['/manifest.webmanifest', /application\/manifest\+json|application\/json/],
    ['/brand/icon-192.png', /image\/png/],
    ['/brand/icon-maskable-512.png', /image\/png/],
    ['/brand/email-wordmark-r-dark@2x.png', /image\/png/],
    ['/brand/wordmark-r-light.svg', /image\/svg\+xml/],
    ['/brand/wordmark-r-dark.svg', /image\/svg\+xml/],
  ];
  for (const [path, type] of files) {
    const res = await request.get(`${ADMIN_URL}${path}`);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-type'], path).toMatch(type);
  }
  const manifest = await (await request.get(`${ADMIN_URL}/manifest.webmanifest`)).json();
  expect(manifest).toMatchObject({ name: 'Requital Admin', theme_color: '#008080' });
});

for (const width of [1440, 390]) {
  test(`login and platform login show the Requital logo at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${ADMIN_URL}/login`);
    const logo = page.getByRole('img', { name: 'Requital' }).first();
    await expect(logo).toBeVisible({ timeout: 60_000 });
    // The R wordmark (the R mark is the first letter), never an R icon next to the word.
    await expect(logo).toHaveAttribute('data-requital-logo', 'wordmark-r');
    await expect(page.locator('svg[data-requital-logo]')).toHaveCount(1);
    expect((await logo.boundingBox())!.width).toBeGreaterThan(80);
    // og:image points at the Requital link-preview image.
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /opengraph-image/);
    // The primary button is the brand teal with a readable white label.
    const btn = page.getByRole('button', { name: /sign in/i });
    await expect(btn).toHaveCSS('background-color', 'rgb(0, 128, 128)');
    await expect(btn).toHaveCSS('color', 'rgb(255, 255, 255)');

    await page.goto(`${ADMIN_URL}/platform/login`);
    await expect(page.getByRole('img', { name: 'Requital' }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('svg[data-requital-logo="wordmark-r"]')).toHaveCount(1);
    await expect(page.getByText('Platform', { exact: true })).toBeVisible();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits).toBe(true);
  });
}
