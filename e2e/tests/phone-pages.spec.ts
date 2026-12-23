import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { ADMIN_URL } from '../urls';
import { phoneProblems, type PhoneProblem } from '../phone-rules';
import { ROLES, flowerSvg, renewLogin, seedPhoneShop, type PhoneSeed, type Role } from '../phone-seed';
import { adminRoutesFor, adminUrl } from '../phone-routes';

// Every admin page, for every role that can open it, at three phone widths. The rules are
// in phone-rules.ts and the pages come from the app folder (phone-routes.ts).
//
// Reviewing by eye with the same data:
//   PHONE_SHOTS=/some/folder     saves a full page picture of each page (PHONE_DARK=1 for dark)
//   PHONE_ONLY=/orders,/products only these routes;  PHONE_ROLES=admin,cashier  only these roles
//   PHONE_SEED=/some/file.json   keeps the seeded shop between runs
const WIDTHS = [320, 375, 430];
const PARALLEL = Number(process.env.PHONE_PARALLEL ?? 4);
const SHOTS = process.env.PHONE_SHOTS;
const only = process.env.PHONE_ONLY?.split(',');
const roles = process.env.PHONE_ROLES?.split(',');

let seed: PhoneSeed;
test.beforeAll(async () => {
  test.setTimeout(300_000);
  const saved = process.env.PHONE_SEED;
  if (saved && existsSync(saved)) seed = JSON.parse(readFileSync(saved, 'utf8')) as PhoneSeed;
  else {
    seed = await seedPhoneShop();
    if (saved) writeFileSync(saved, JSON.stringify(seed));
  }
});

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => undefined);
  await page.waitForFunction(() => !document.querySelector('.animate-pulse, .animate-spin, [aria-busy="true"]'), null, { timeout: 6_000 }).catch(() => undefined);
}

interface Found extends PhoneProblem { at: string }

let visitor = 0;
async function check(browser: Browser, who: Role | 'platform' | 'guest', routes: string[], found: Found[]) {
  if (who !== 'guest' && who !== 'platform') await renewLogin(seed, who);
  if (process.env.PHONE_SEED) writeFileSync(process.env.PHONE_SEED, JSON.stringify(seed));
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    deviceScaleFactor: SHOTS ? 2 : 1,
    ...(who === 'guest' ? {} : { storageState: seed.logins[who] }),
  });
  // Next's own development badge sits on the bottom bar and is not part of the page.
  await context.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>nextjs-portal{display:none}</style>'));
  });
  if (process.env.PHONE_DARK) await context.addInitScript(() => { localStorage.setItem('requital_theme', 'dark'); });
  await context.route('**/uploads/phone-flower-*', (r) => r.fulfill({ contentType: 'image/svg+xml', body: flowerSvg(r.request().url()) }));
  const queue = [...routes];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      const page = await context.newPage();
      // The API allows 100 calls a minute per address: each page is its own visitor
      // (the test backend trusts this header from the local machine only, TRUST_PROXY).
      await page.setExtraHTTPHeaders({ 'X-Forwarded-For': `10.9.${process.pid % 250}.${(visitor++ % 250) + 1}` });
      for (let route = queue.shift(); route; route = queue.shift()) {
        const url = adminUrl(route, seed);
        try {
          await page.goto(`${ADMIN_URL}${url}`, { timeout: 90_000, waitUntil: 'domcontentloaded' });
          await settle(page);
          if (who !== 'guest' && /\/login$/.test(new URL(page.url()).pathname)) throw new Error('signed out');
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 812 });
            await page.waitForTimeout(80);
            for (const p of await phoneProblems(page)) found.push({ ...p, at: `${who} ${route} at ${width}px` });
          }
          if (SHOTS) {
            mkdirSync(SHOTS, { recursive: true });
            await page.setViewportSize({ width: 390, height: 844 });
            await page.waitForTimeout(150);
            await page.screenshot({ path: join(SHOTS, `${who}${route.replace(/\W+/g, '_')}.png`), fullPage: !process.env.PHONE_FOLD });
          }
        } catch (error) {
          found.push({ rule: 'runs-off-screen', what: `could not open: ${String(error).slice(0, 160)}`, size: '', at: `${who} ${route}` });
          await page.goto('about:blank').catch(() => undefined);
        }
      }
      await page.close();
    }),
  );
  await context.close();
}

// One line per problem, not one per width and role: the list has to be readable in a CI log.
function report(found: Found[]): string {
  const lines = new Map<string, Set<string>>();
  for (const f of found) {
    const key = `${f.rule}  ${f.what}  ${f.size}`;
    lines.set(key, (lines.get(key) ?? new Set()).add(f.at));
  }
  return [...lines].map(([k, at]) => `${k}\n      ${[...at].slice(0, 4).join('; ')}${at.size > 4 ? ` and ${at.size - 4} more` : ''}`).join('\n');
}

for (const who of ['guest', ...ROLES, 'platform'] as const) {
  if (roles && !roles.includes(who)) continue;
  test(`every admin page fits a phone: ${who}`, async ({ browser }) => {
    test.setTimeout(900_000);
    const routes = adminRoutesFor(who).filter((r) => !only || only.includes(r));
    const found: Found[] = [];
    await check(browser, who, routes, found);
    if (process.env.PHONE_JSON) writeFileSync(`${process.env.PHONE_JSON}-${who}.json`, JSON.stringify(found));
    expect(found.length, `${routes.length} pages opened\n${report(found)}`).toBe(0);
  });
}
