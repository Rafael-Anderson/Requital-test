import { test, expect, chromium } from '@playwright/test';
import { STOREFRONT_URL } from '../urls';
import { seedShopOnce, type SeedState } from '../seed';

// Lighthouse budget on a seeded shop's product page (mobile, Lighthouse's
// default throttling): Accessibility and SEO at least 95, and Performance not
// more than PERF_MARGIN below PERF_BASELINE. CI serves the storefront with
// `next dev` (unminified, compiled on first visit), so the performance figure is
// far below production's and noisy: the baseline is what this check measured
// under `next dev` when it was added (54 locally; a CI runner is slower), and the
// margin is wide on purpose. It catches a large regression (a heavy new bundle,
// an image without a size, a render-blocking script), not a dip.
const PERF_BASELINE = 50;
const PERF_MARGIN = 25;

test.setTimeout(300_000);

let seed: SeedState;
test.beforeAll(async () => {
  test.setTimeout(150_000);
  seed = await seedShopOnce('plain');
});

type LighthouseResult = { lhr: { categories: Record<string, { score: number | null }>; audits: Record<string, { score: number | null; title: string }> } };

test('product page meets the Lighthouse budget', async ({ launchOptions }) => {
  const port = 9300 + Math.floor(Math.random() * 500);
  const browser = await chromium.launch({ ...launchOptions, args: [...(launchOptions.args ?? []), `--remote-debugging-port=${port}`] });
  try {
    const url = `${STOREFRONT_URL}/${seed.subdomain}/products/${seed.simpleProduct.slug}`;
    // Warm-up: `next dev` compiles the route on its first request.
    const warm = await browser.newPage();
    await warm.goto(url, { waitUntil: 'networkidle', timeout: 120_000 }).catch(() => undefined);
    await warm.close();

    // Lighthouse is an ES module; a plain import() keeps it one under the CommonJS transform.
    const importEsm = new Function('m', 'return import(m)') as (m: string) => Promise<{ default: (u: string, f: object) => Promise<LighthouseResult> }>;
    const { default: lighthouse } = await importEsm('lighthouse');
    const result = await lighthouse(url, {
      port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'seo'],
      // CI reaches the shop by path on a bare origin, whose /robots.txt is the
      // platform's disallow-all (a shop's own robots.txt is served only on its
      // own host, backend test/shop-sitemap.e2e-spec.ts). That one audit would
      // always fail here for a reason production does not have; the page's own
      // "no noindex" is asserted in storefront-a11y-seo.spec.ts.
      skipAudits: ['is-crawlable'],
    });
    const score = (c: string) => Math.round((result.lhr.categories[c]?.score ?? 0) * 100);
    const failing = Object.values(result.lhr.audits)
      .filter((a) => a.score !== null && a.score < 0.9)
      .map((a) => a.title);
    const summary = `performance ${score('performance')}, accessibility ${score('accessibility')}, seo ${score('seo')}; audits below 90: ${failing.join('; ')}`;
    console.log(`[lighthouse] ${summary}`);

    expect(score('accessibility'), summary).toBeGreaterThanOrEqual(95);
    expect(score('seo'), summary).toBeGreaterThanOrEqual(95);
    expect(score('performance'), summary).toBeGreaterThanOrEqual(PERF_BASELINE - PERF_MARGIN);
  } finally {
    await browser.close();
  }
});
