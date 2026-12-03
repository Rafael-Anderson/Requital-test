import { test, expect, type Page } from '@playwright/test';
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

