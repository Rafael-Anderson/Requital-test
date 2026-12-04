import { test, expect, type Browser, type Page } from '@playwright/test';
import { STOREFRONT_URL } from '../urls';
import { api, seedShop, type SeedState } from '../seed';
import { richResultProblems } from '../../storefront/lib/rich-results';

// Accessibility and SEO guardrail for the storefront: axe-core on the home,
// collection, product and cart pages of one seeded shop, rendered four ways
// (no published theme, two starter templates and a plain Sections theme), failing
// on any serious or critical violation. Each page must also have exactly one
// <h1>, a skip link as its first Tab stop, a non-empty meta description, and
// structured data that passes lib/rich-results.ts. Cart must be noindex.
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

let seed: SeedState;
let collectionSlug: string;
test.beforeAll(async () => {
  test.setTimeout(150_000);
  seed = await seedShop();
  const collections = await api<{ id: number; slug: string }[] | { data: { id: number; slug: string }[] }>(
    '/collections',
    {},
    seed.session,
  );
  const list = Array.isArray(collections) ? collections : collections.data;
  collectionSlug = list.find((c) => c.id === seed.collectionId)!.slug;
});

const AXE_PATH = require.resolve('axe-core/axe.min.js');

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page
    .waitForFunction(() => !document.querySelector('.animate-pulse, [aria-busy="true"]'), null, { timeout: 8_000 })
    .catch(() => undefined);
}

async function seriousViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    // Entrance animations start from opacity 0; axe would measure a half-faded colour.
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) el.style.setProperty('animation', 'none', 'important');
    const axe = (window as unknown as { axe: { run: (ctx: Document, o: object) => Promise<{ violations: { id: string; impact: string; help: string; nodes: { target: string[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { resultTypes: ['violations'] });
    return r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}): ${v.help} at ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
  });
}

async function checkPage(page: Page, url: string, label: string, kind: 'home' | 'collection' | 'product' | 'cart') {
  await page.goto(url);
  await settle(page);

  const violations = await seriousViolations(page);
  expect(violations, `${label}: serious/critical axe violations`).toEqual([]);

  const h1s = await page.locator('h1').count();
  expect(h1s, `${label}: number of <h1>`).toBe(1);

  // Start the Tab order from the top of the document, as a fresh page load does.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.getSelection()?.removeAllRanges();
  });
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => {
    const el = document.activeElement;
    return el?.hasAttribute('data-skip-link') ? el.getAttribute('href') : (el?.outerHTML ?? 'nothing').slice(0, 160);
  });
  expect(first, `${label}: first Tab stop is the skip link`).toBe('#main');

  // Read the head directly: a locator on a missing <meta> would wait for it.
  const meta = (name: string) =>
    page.evaluate((n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') ?? null, name);
  const description = await meta('description');
  expect(description?.trim(), `${label}: meta description`).toBeTruthy();

  const robots = await meta('robots');
  if (kind === 'cart') expect(robots, `${label}: robots`).toContain('noindex');
  else expect(robots ?? '', `${label}: robots`).not.toContain('noindex');

  const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
  const parsed = ld.map((t) => JSON.parse(t) as { '@type': string });
  for (const item of parsed) expect(richResultProblems(item), `${label}: ${item['@type']} JSON-LD`).toEqual([]);
  const types = parsed.map((p) => p['@type']);
  expect(types, `${label}: Organization JSON-LD`).toContain('Organization');
  if (kind === 'product') {
    expect(types).toContain('Product');
    expect(types).toContain('BreadcrumbList');
    expect(await page.locator('meta[property="og:image"]').count(), `${label}: og:image`).toBeGreaterThan(0);
  }
  if (kind === 'collection') expect(types).toContain('BreadcrumbList');
}

// Cumulative layout shift of a cold page load at one viewport width, measured the
// way Lighthouse does (layout-shift entries without recent input, summed until the
// page settles). Home sections that fetched their data in the browser used to start
// at 0px and grow, pushing everything below them down (0.46 on a live shop home).
async function loadCls(browser: Browser, url: string, width: number): Promise<{ cls: number; sources: string[] }> {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 780 : 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number; __clsSources: string[] };
    w.__cls = 0;
    w.__clsSources = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources?: { node?: Node }[] }[]) {
        if (e.hadRecentInput) continue;
        w.__cls += e.value;
        for (const src of e.sources ?? []) {
          const n = src.node as Element | undefined;
          w.__clsSources.push(`${e.value.toFixed(3)} ${n?.nodeName ?? '?'}.${String(n?.className ?? '').slice(0, 50)}`);
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  // Every API call the BROWSER makes answers 800ms late, as on a real phone
  // network: locally the API is so fast that data fetched after hydration lands
  // before first paint and hides exactly the shift this check is for. Data the
  // server rendered into the HTML is not affected.
  await page.route('**/api/**', async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    await route.continue();
  });
  await page.goto(url);
  await settle(page);
  // Images and idle-loaded widgets finish arriving.
  await page.waitForTimeout(2_000);
  const result = await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __clsSources: string[] };
    return { cls: w.__cls, sources: w.__clsSources };
  });
  await context.close();
  return result;
}

async function publish(fromTemplate: string | null) {
  const theme = await api<{ id: number }>(
    '/themes',
    { method: 'POST', body: JSON.stringify({ name: `A11y ${fromTemplate ?? 'sections'}`, ...(fromTemplate ? { fromTemplate } : {}) }) },
    seed.session,
  );
  await api(`/themes/${theme.id}/publish`, { method: 'POST', body: JSON.stringify({}) }, seed.session);
}

// Order matters: the first run has no published theme (the legacy layout).
for (const variant of ['legacy', 'atelier', 'bloom', 'sections'] as const) {
  test(`storefront accessibility and SEO: ${variant}`, async ({ page }) => {
    if (variant !== 'legacy') await publish(variant === 'sections' ? null : variant);
    const base = `${STOREFRONT_URL}/${seed.subdomain}`;
    await checkPage(page, base, `${variant} home`, 'home');
    await checkPage(page, `${base}/collections/${collectionSlug}`, `${variant} collection`, 'collection');
    await checkPage(page, `${base}/products/${seed.simpleProduct.slug}`, `${variant} product`, 'product');
    await checkPage(page, `${base}/cart`, `${variant} cart`, 'cart');
  });
}

// A Sections theme whose data-driven sections (a product grid, featured
// collections, reviews) sit ABOVE the hero, so anything they render after first
// paint visibly pushes the rest of the screen down (the shape of the live shop
// home that measured 0.46). The hero has no entrance animation either way.
async function publishDataFirstTheme() {
  const theme = await api<{ id: number; config: { sections: { type: string; order: number; visible: boolean }[] } }>(
    '/themes',
    { method: 'POST', body: JSON.stringify({ name: 'CLS data first' }) },
    seed.session,
  );
  const rank: Record<string, number> = { product_grid: 0, featured_collections: 1, testimonials: 2, hero: 3 };
  const sections = theme.config.sections.map((sec) => ({
    ...sec,
    visible: true,
    order: rank[sec.type] ?? 10 + sec.order,
    settings: { ...(sec as { settings?: object }).settings, motion: { entrance: 'fade-in' } },
  }));
  await api(`/themes/${theme.id}`, { method: 'PATCH', body: JSON.stringify({ config: { ...theme.config, sections } }) }, seed.session);
  await api(`/themes/${theme.id}/publish`, { method: 'POST', body: JSON.stringify({}) }, seed.session);
}

// Home and product pages must not move after they first paint, at the narrowest
// supported phone width and at desktop width.
for (const width of [320, 1440]) {
  test(`storefront layout stability (CLS) at ${width}px`, async ({ browser }) => {
    if (width === 320) await publishDataFirstTheme();
    const base = `${STOREFRONT_URL}/${seed.subdomain}`;
    for (const [label, url] of [
      ['home', base],
      ['product', `${base}/products/${seed.simpleProduct.slug}`],
    ] as const) {
      const { cls, sources } = await loadCls(browser, url, width);
      expect(cls, `${label} at ${width}px: CLS ${cls.toFixed(3)} from ${sources.join(' | ')}`).toBeLessThan(0.1);
    }
  });
}

// Browsers ask every host for /favicon.ico whatever the page links. A shop with
// no favicon or logo (this seeded one) gets a neutral default image, not a 404.
test('favicon.ico answers with an image on a shop with no favicon', async ({ request }) => {
  const res = await request.get(`${STOREFRONT_URL}/${seed.subdomain}/favicon.ico`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/^image\//);
  expect((await res.body()).length).toBeGreaterThan(0);
});

