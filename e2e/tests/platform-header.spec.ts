import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL } from '../urls';

// The platform admin header (Shops, Settings, Webhooks, Audit log, Security, the
// admin's name, Log out) used to be one non-wrapping row that made the whole page
// wider than a phone. Below lg the nav now has its own row that scrolls inside a
// ScrollFade. This checks the document never overflows the layout viewport.
//
// The platform API is answered by page.route (a signed-in admin with a long name,
// no shops): CI has no platform admin, and creating one is a credential.
const ADMIN = { id: 1, email: 'ops@example.test', name: 'Platform Operations Administrator' };

async function mockPlatformApi(page: Page) {
  await page.route(
    (url) => url.href.startsWith(`${API_URL}/platform-`),
    async (route) => {
      const headers = {
        'access-control-allow-origin': ADMIN_URL,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'content-type, x-csrf-token',
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'content-type': 'application/json',
      };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === '/platform-auth/me') body = ADMIN;
      else if (path === '/platform-auth/2fa') body = { enabled: true, pendingEnrollment: false, recoveryCodesRemaining: 8, required: false };
      else if (path === '/platform-admin/shops') body = { data: [], page: 1, pageSize: 20, total: 0 };
      else if (path.endsWith('/pending-verification')) body = [];
      return route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
    },
  );
}

async function overflow(page: Page) {
  return page.evaluate(() => {
    const d = document.documentElement;
    const header = document.querySelector('header')!.getBoundingClientRect();
    const logout = [...document.querySelectorAll('header button')].find((b) => b.textContent?.trim() === 'Log out')!;
    const lo = logout.getBoundingClientRect();
    return {
      scrollWidth: d.scrollWidth,
      clientWidth: d.clientWidth,
      headerWidth: Math.round(header.width),
      logoutInside: lo.left >= 0 && lo.right <= d.clientWidth,
    };
  });
}

test.setTimeout(120_000);

for (const width of [390, 768, 1024]) {
  for (const dir of ['ltr', 'rtl'] as const) {
    test(`platform header fits at ${width}px (${dir})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockPlatformApi(page);
      await page.goto(`${ADMIN_URL}/platform/shops`);
      await expect(page.getByRole('navigation', { name: 'Platform' })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(ADMIN.name)).toBeAttached();
      if (dir === 'rtl') await page.evaluate(() => (document.documentElement.dir = 'rtl'));
      await page.waitForTimeout(200);
      const m = await overflow(page);
      expect(m.scrollWidth, `document is ${m.scrollWidth}px wide in a ${m.clientWidth}px viewport`).toBeLessThanOrEqual(m.clientWidth);
      expect(m.headerWidth).toBeLessThanOrEqual(m.clientWidth);
      expect(m.logoutInside).toBe(true);
      for (const label of ['Shops', 'Settings', 'Webhooks', 'Audit log', 'Security']) {
        await expect(page.getByRole('navigation', { name: 'Platform' }).getByRole('link', { name: label })).toBeAttached();
      }
    });
  }
}
