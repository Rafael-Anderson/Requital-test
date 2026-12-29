import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL, STOREFRONT_URL } from '../urls';
import { phoneProblems as measure, type PhoneProblem } from '../phone-rules';
import { LOOKS, ROLES, SHOPPER, flowerSvg, renewLogin, seedPhoneShop, speakArabic, wearLook, type Look, type PhoneSeed, type Role } from '../phone-seed';
import { adminRoutesFor, adminUrl, storefrontUrls } from '../phone-routes';

// Every admin page, for every role that can open it, and the shop front in each of its
// looks, at three phone widths. The rules are in phone-rules.ts and the pages come from the
// app folders (phone-routes.ts).
//
// Reviewing by eye with the same data:
//   PHONE_SHOTS=/some/folder     saves a full page picture of each page (PHONE_DARK=1 for dark)
//   PHONE_ONLY=/orders,/products only these routes;  PHONE_ROLES=admin,cashier  only these roles
//                                (a look counts as one: PHONE_ROLES=shop-classic,shop-bloom)
//   PHONE_SEED=/some/file.json   keeps the seeded shop between runs
const WIDTHS = [320, 375, 430];
const PARALLEL = Number(process.env.PHONE_PARALLEL ?? 4);
const SHOTS = process.env.PHONE_SHOTS;
const only = process.env.PHONE_ONLY?.split(',');
const roles = process.env.PHONE_ROLES?.split(',');

// A hundred pages in one test: no trace of them all, and a real finding fails once. A page
// that did not load is opened again below.
test.use({ trace: 'off' });
test.describe.configure({ retries: 0 });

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

// A page that was just resized can still be laid out for the old width: look twice before reporting.
async function phoneProblems(page: Page): Promise<PhoneProblem[]> {
  const first = await measure(page);
  if (!first.length) return first;
  await page.waitForTimeout(900);
  return measure(page);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => undefined);
  await page.waitForFunction(() => !document.querySelector('.animate-pulse, .animate-spin, [aria-busy="true"]'), null, { timeout: 6_000 }).catch(() => undefined);
}

interface Found extends PhoneProblem { at: string }

// The buttons that open something: a sheet, a menu or a form. Never one that saves,
// sends, accepts or deletes.
const OPENS = /^(filter|new |add|create|edit|import|more|options|actions|set up|how |invite|merge|issue|adjust|change|choose|account|alerts|notifications|sections|order type|enter|receive|log (?!out)|see |view )/i;
const OPENED = '[role="dialog"], [role="menu"]';

const opened = new Set<string>();

// Opens each of them once at the narrowest width and holds what appears to the same rules.
async function checkOpened(page: Page, who: string, route: string, url: string, found: Found[]) {
  await page.setViewportSize({ width: 320, height: 640 });
  const names = await page.$$eval('button, [role="button"]', (els) =>
    els.filter((e) => e.checkVisibility() && !(e as HTMLButtonElement).disabled).map((e) => ({
      name: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' '),
      popup: /^(dialog|menu|true)$/.test(e.getAttribute('aria-haspopup') ?? ''),
    })),
  );
  // One per kind: "Edit Roses" and "Edit Tulips" open the same form, and the alerts and
  // account menus are the same on every page.
  const kinds = new Map<string, string>();
  for (const { name, popup } of names) {
    if (!name || !(popup || OPENS.test(name)) || (popup && !name.startsWith('Filter') && opened.has(name))) continue;
    if (popup) opened.add(name);
    kinds.set(popup || /^(edit|more|actions) /i.test(name) ? name.split(' ')[0] : name.split(' ').slice(0, 2).join(' '), name);
  }
  for (const name of [...kinds.values()].slice(0, 12)) {
    const button = page.getByRole('button', { name, exact: true }).first();
    await button.click({ timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(350);
    const at = `${who} ${route}, "${name.slice(0, 40)}" open, at 320px`;
    if (new URL(page.url()).pathname + new URL(page.url()).search === url && (await page.locator(OPENED).first().isVisible().catch(() => false))) {
      for (const p of await phoneProblems(page)) found.push({ ...p, at });
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `open_${who}${route.replace(/\W+/g, '_')}_${name.slice(0, 24).replace(/\W+/g, '_')}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
    }
    // A form may ask before it closes, and a link leaves the page: start clean for the next one.
    if (new URL(page.url()).pathname + new URL(page.url()).search !== url || (await page.locator(OPENED).first().isVisible().catch(() => false))) {
      await page.goto(`${ADMIN_URL}${url}`, { waitUntil: 'domcontentloaded' });
      await settle(page);
    }
  }
}

// Next's own development badge sits on the bottom bar and is not part of the page.
async function badgeOff(context: BrowserContext) {
  await context.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>nextjs-portal{display:none}</style>'));
  });
  await context.route('**/phone-flower-*', (r) => r.fulfill({ contentType: 'image/svg+xml', body: flowerSvg(decodeURIComponent(r.request().url())) }));
}

let visitor = 0;
// The API allows 100 calls a minute per address: each page is its own visitor (the test
// backend trusts this header from the local machine only, TRUST_PROXY).
const nextVisitor = () => ({ 'X-Forwarded-For': `10.9.${process.pid % 250}.${(visitor++ % 250) + 1}` });

async function check(browser: Browser, who: Role | 'platform' | 'guest', routes: string[], found: Found[]) {
  if (who !== 'guest' && who !== 'platform') await renewLogin(seed, who);
  if (process.env.PHONE_SEED) writeFileSync(process.env.PHONE_SEED, JSON.stringify(seed));
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    deviceScaleFactor: SHOTS ? 2 : 1,
    ...(who === 'guest' ? {} : { storageState: seed.logins[who] }),
  });
  await badgeOff(context);
  if (process.env.PHONE_DARK) await context.addInitScript(() => { localStorage.setItem('requital_theme', 'dark'); });
  const queue = [...routes];
  const again = new Set<string>();
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      const page = await context.newPage();
      await page.setExtraHTTPHeaders(nextVisitor());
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
          // The owner sees every button there is, so the owner opens them for everybody.
          if (who === 'admin' || who === 'platform') await checkOpened(page, who, route, url, found);
        } catch (error) {
          if (!again.has(route) && !String(error).includes('signed out')) {
            again.add(route);
            queue.push(route);
            await page.goto('about:blank').catch(() => undefined);
            continue;
          }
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

// The shop front. A shopper with a full basket and an account: every page in the classic
// layout, and in each template the pages whose look the template changes.
const SIGNED_OUT = /^\/account\/(login|register|forgot-password|reset-password|verify-email)/;
// Pages with a part that only shows after a tap.
const STORE_MORE: Record<string, (page: Page, said: (english: string) => string) => Promise<unknown>> = {
  '/checkout': (page, said) => page.getByLabel(said('Someone else, as a gift')).check({ timeout: 10_000 }),
  '/account/recipients': (page, said) => page.getByRole('button', { name: new RegExp(`^${said('Edit {name}').split('{')[0]}`) }).first().click({ timeout: 10_000 }),
};
const STORE_OPENS = ['Open menu', 'Search', 'Cart', 'Open cart', 'Filters', 'Filter', 'Sort', 'Gifts', 'Occasions', 'Show all menu'];

// The theme builder is one address with many screens: every section and every setting is opened.
async function checkBuilder(browser: Browser, found: Found[]) {
  await renewLogin(seed, 'admin');
  if (process.env.PHONE_SEED) writeFileSync(process.env.PHONE_SEED, JSON.stringify(seed));
  const context = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', deviceScaleFactor: SHOTS ? 2 : 1, storageState: seed.logins.admin, extraHTTPHeaders: nextVisitor() });
  await badgeOff(context);
  if (process.env.PHONE_DARK) await context.addInitScript(() => { localStorage.setItem('requital_theme', 'dark'); });
  const page = await context.newPage();
  await page.goto(`${ADMIN_URL}${adminUrl('/theme/[themeId]/builder', seed)}`, { timeout: 90_000, waitUntil: 'domcontentloaded' });
  const bar = page.getByRole('navigation', { name: 'Theme builder' });
  await expect(bar).toBeVisible({ timeout: 60_000 });
  const look = async (name: string) => {
    await page.waitForTimeout(200);
    for (const p of await phoneProblems(page)) found.push({ ...p, at: `theme builder, ${name}, at 320px` });
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `builder_${name.replace(/\W+/g, '_')}.png`) });
    }
  };
  await look('Preview');
  const back = page.getByRole('button', { name: 'Back to the list' });
  for (const tab of ['Sections', 'Design']) {
    await bar.getByRole('button', { name: tab }).click();
    await look(tab);
    const list = page.getByTestId(`builder-list-${tab.toLowerCase()}`);
    const rows = tab === 'Sections' ? list.locator('[data-testid$="-row"]') : list.locator('[data-design-page]');
    for (let i = 0; i < (await rows.count()); i++) {
      const name = (await rows.nth(i).innerText()).split('\n')[0].trim();
      await rows.nth(i).click();
      await expect(back).toBeVisible();
      await look(`${tab} ${name}`);
      const bigger = page.getByRole('button', { name: 'Make the settings bigger' });
      if (await bigger.isVisible()) await bigger.click();
      const parts = page.locator('[data-part] > div > button[aria-expanded]');
      for (let j = 0; j < (await parts.count()); j++) {
        await parts.nth(j).click();
        await look(`${tab} ${name} part ${j + 1}`);
      }
      await back.click();
      await expect(list).toBeVisible();
    }
  }
  await bar.getByRole('button', { name: 'Sections' }).click();
  await page.getByRole('button', { name: 'Add section', exact: true }).click();
  await look('Add section');
  await page.keyboard.press('Escape');
  for (const name of ['Find a setting', 'Earlier versions']) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name }).click();
    await look(name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await bar.getByRole('button', { name: 'Design' }).click();
  await page.getByRole('button', { name: /^Look at / }).first().click();
  await expect(page.getByRole('button', { name: 'Keep mine' })).toBeVisible({ timeout: 20_000 });
  await look('Template');
  await context.close();
}

// The Arabic of our own texts, to find a button by its name on an Arabic page.
const TEXTS = Object.assign({}, ...Object.values((JSON.parse(readFileSync(join(__dirname, '../../i18n/shopper-arabic.json'), 'utf8')) as { sections: Record<string, Record<string, string>> }).sections)) as Record<string, string>;

// English left on an Arabic page. Names, codes and addresses people typed stay as they were typed:
// what is in <bdi> or dir="auto" is always somebody's own words, never a text of ours.
const TYPED = /@|https?:|\.com|^(AED|English|EN|WhatsApp|Apple|Google|Tabby|Tamara|Visa|TRN|cm)$|PHONE-|Villa 12|Jumeirah|Corniche|Lovely|Happy birthday|No card please|Please call|Mansoori|Hassan|Suwaidi|Rashid|Featherston|Noura|Playwright|\(SMS\)|\(Nomod\)|^Birthday of|^[0-9A-F]{32}$/i;
const englishLeft = (page: Page) =>
  page.evaluate((typed) => {
    const skip = new RegExp(typed, 'i');
    const left: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = (node.textContent ?? '').replace(/\b(PDF|(INV|PO|CN|Q)-\d+)\b/g, '').replace(/\s+/g, ' ').trim();
      const holder = node.parentElement;
      if (!/[A-Za-z]{2}/.test(text) || skip.test(text) || !holder || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(holder.tagName) || holder.closest('bdi, [dir="auto"]') || !holder.checkVisibility()) continue;
      left.push(text.slice(0, 80));
    }
    for (const e of document.querySelectorAll('[aria-label], [placeholder], [title], img[alt]'))
      for (const name of ['aria-label', 'placeholder', 'title', 'alt']) {
        const text = e.getAttribute(name) ?? '';
        if (/[A-Za-z]{2}/.test(text) && !skip.test(text) && e.checkVisibility() && !e.closest('nextjs-portal')) left.push(`${name}: ${text.slice(0, 80)}`);
      }
    return [...new Set(left)];
  }, TYPED.source);

async function checkShop(browser: Browser, look: Look, found: Found[], arabic = false) {
  const said = (english: string) => (arabic ? (TEXTS[english] ?? english) : english);
  const shop = `${arabic ? 'arabic ' : ''}shop ${look}`;
  const urls = storefrontUrls(seed, look === 'classic' ? 'all' : 'main')
    .filter((u) => !only || only.includes(u.route))
    .map((u) => (arabic ? { ...u, url: u.url.replace(`/${seed.subdomain}`, `/${seed.subdomain}/ar`) } : u));
  const cart = {
    outletId: seed.outletId, discountCode: null, giftCardCode: null,
    items: [
      { productId: Number(seed.ids.product), name: 'Everlasting garden roses with eucalyptus in a hand painted ceramic vase, extra large', price: 125_499.5, thumbnail: `${STOREFRONT_URL}/phone-flower-0.svg`, quantity: 2, maxStock: null },
      { productId: seed.simpleProduct.id, name: seed.simpleProduct.name, price: 50, thumbnail: '', quantity: 1, maxStock: null, note: 'No card please, and leave it with the concierge at tower two.' },
    ],
  };
  const newShopper = async (signedIn: boolean) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', deviceScaleFactor: SHOTS ? 2 : 1 });
    await badgeOff(context);
    await context.addInitScript(
      ([shop, basket, hint]) => {
        if (!localStorage.getItem(`requital_storefront_cart:${shop}`)) localStorage.setItem(`requital_storefront_cart:${shop}`, basket);
        if (hint) localStorage.setItem(`requital_storefront_signed_in:${shop}`, '1');
      },
      [seed.subdomain, JSON.stringify(cart), signedIn ? '1' : ''] as const,
    );
    if (signedIn) {
      const res = await context.request.post(`${STOREFRONT_URL}/api/public/${seed.subdomain}/auth/login`, { data: { identifier: SHOPPER.phone, password: SHOPPER.password }, headers: nextVisitor() });
      expect(res.ok(), `shopper sign in: ${res.status()}`).toBe(true);
    }
    return context;
  };
  for (const signedIn of [true, false]) {
    const queue = urls.filter((u) => SIGNED_OUT.test(u.route) !== signedIn);
    if (!queue.length) continue;
    const context = await newShopper(signedIn);
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        const page = await context.newPage();
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { route, url } = next;
          await page.setExtraHTTPHeaders(nextVisitor());
          try {
            await page.goto(`${STOREFRONT_URL}${url}`, { timeout: 90_000, waitUntil: 'domcontentloaded' });
            await settle(page);
            for (const width of WIDTHS) {
              await page.setViewportSize({ width, height: 812 });
              await page.waitForTimeout(80);
              for (const p of await phoneProblems(page)) found.push({ ...p, at: `${shop} ${route} at ${width}px` });
            }
            if (arabic) {
              let left = await englishLeft(page);
              // A cart filled in English asks for its Arabic names once the page runs. What stays is a finding.
              for (let tries = 0; left.length && tries < 20; tries++) {
                await page.waitForTimeout(500);
                left = await englishLeft(page);
              }
              for (const what of left) found.push({ rule: 'still-english', what, size: '', at: `${shop} ${route}` });
            }
            const more = STORE_MORE[route];
            if (more) {
              await more(page, said);
              for (const width of WIDTHS) {
                await page.setViewportSize({ width, height: 812 });
                await page.waitForTimeout(80);
                for (const p of await phoneProblems(page)) found.push({ ...p, at: `${shop} ${route}, opened, at ${width}px` });
              }
            }
            if (SHOTS) {
              mkdirSync(SHOTS, { recursive: true });
              await page.setViewportSize({ width: 390, height: 844 });
              if (route !== '/') await page.getByRole('button', { name: /^(accept|decline)/i }).first().click({ timeout: 800 }).catch(() => undefined);
              await page.waitForTimeout(150);
              await page.screenshot({ path: join(SHOTS, `${arabic ? 'ar_' : ''}${look}${route.replace(/\W+/g, '_')}.png`), fullPage: true });
            }
            if (route !== '/' && route !== '/collections/[slug]') continue;
            await page.setViewportSize({ width: 320, height: 640 });
            for (const name of STORE_OPENS) {
              const button = page.getByRole('button', { name: new RegExp(`^${said(name)}`, 'i') }).first();
              if (!(await button.isVisible().catch(() => false))) continue;
              await button.click({ timeout: 2_000 }).catch(() => undefined);
              await page.waitForTimeout(500);
              for (const p of await phoneProblems(page)) found.push({ ...p, at: `${shop} ${route}, "${name}" open, at 320px` });
              if (SHOTS) await page.screenshot({ path: join(SHOTS, `open_${arabic ? 'ar_' : ''}${look}${route.replace(/\W+/g, '_')}_${name.replace(' ', '_')}.png`) });
              await page.goto(`${STOREFRONT_URL}${url}`, { waitUntil: 'domcontentloaded' });
              await settle(page);
            }
          } catch (error) {
            found.push({ rule: 'runs-off-screen', what: `could not open: ${String(error).slice(0, 160)}`, size: '', at: `${shop} ${route}` });
            await page.goto('about:blank').catch(() => undefined);
          }
        }
        await page.close();
      }),
    );
    await context.close();
  }
}

test('the theme builder fits a phone', async ({ browser }) => {
  test.skip(!!roles && !roles.includes('builder'), 'not asked for');
  test.setTimeout(300_000);
  const found: Found[] = [];
  await checkBuilder(browser, found);
  if (process.env.PHONE_JSON) writeFileSync(`${process.env.PHONE_JSON}-builder.json`, JSON.stringify(found));
  expect(found.length, report(found)).toBe(0);
});

for (const look of LOOKS) {
  if (roles && !roles.includes(`shop-${look}`)) continue;
  test(`the shop front fits a phone: ${look}`, async ({ browser }) => {
    test.setTimeout(900_000);
    await wearLook(seed, look);
    if (process.env.PHONE_SEED) writeFileSync(process.env.PHONE_SEED, JSON.stringify(seed));
    const found: Found[] = [];
    await checkShop(browser, look, found);
    if (process.env.PHONE_JSON) writeFileSync(`${process.env.PHONE_JSON}-shop-${look}.json`, JSON.stringify(found));
    expect(found.length, report(found)).toBe(0);
  });
}

// The same pages in Arabic, right to left: the same rules, and no English left on them.
for (const look of LOOKS) {
  if (roles ? !roles.includes(`arabic-${look}`) : !['classic', 'market'].includes(look)) continue;
  test(`the shop front fits a phone in Arabic: ${look}`, async ({ browser }) => {
    test.setTimeout(900_000);
    await wearLook(seed, look);
    await speakArabic(seed);
    if (process.env.PHONE_SEED) writeFileSync(process.env.PHONE_SEED, JSON.stringify(seed));
    const found: Found[] = [];
    await checkShop(browser, look, found, true);
    if (process.env.PHONE_JSON) writeFileSync(`${process.env.PHONE_JSON}-arabic-${look}.json`, JSON.stringify(found));
    expect(found.length, report(found)).toBe(0);
  });
}
