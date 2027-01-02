// Read-only picture of live shops, before and after a deploy.
//   node tools/live-compare/look.mjs <outdir> <host> [<host>...]
//   node tools/live-compare/diff.mjs <before> <after>
// Opens public pages with GET only: every other method, and every other site, is blocked
// in the browser, so no visit, cart or order is written. The output holds shop content:
// keep it outside the repo.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require(execSync('npm root -g').toString().trim() + '/playwright');
}
const [out, ...hosts] = process.argv.slice(2);
if (!out || !hosts.length) throw new Error('usage: look.mjs <outdir> <host>...');
mkdirSync(out, { recursive: true });
const SIZES = { p: { width: 390, height: 844 }, d: { width: 1366, height: 900 } };
const locs = (xml) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
const get = async (url) => {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url).catch(() => null);
    if (r) return { status: r.status, type: r.headers.get('content-type') ?? '', text: await r.text() };
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { status: 0, type: '', text: '' };
};
const name = (host) => host.replace(/[^a-z0-9]/gi, '-');
const browser = await pw.chromium.launch();
await Promise.all(hosts.map(async (host) => {
  const base = `https://${host}`;
  const first = async (kind) => locs((await get(`${base}/sitemap-${kind}.xml`)).text);
  const products = await first('products-1');
  const collections = await first('collections');
  const pages = {
    home: '/',
    collection: collections[0] && new URL(collections[0]).pathname,
    product: products[0] && new URL(products[0]).pathname,
    product2: products[Math.floor(products.length / 2)] && new URL(products[Math.floor(products.length / 2)]).pathname,
    cart: '/cart',
    checkout: '/checkout',
    account: '/account/login',
  };
  const answers = {};
  for (const f of ['robots.txt', 'sitemap.xml', 'sitemap-pages.xml', 'sitemap-collections.xml', 'sitemap-products-1.xml']) {
    const r = await get(`${base}/${f}`);
    answers[f] = { status: r.status, hash: createHash('sha1').update(r.text.replace(/<lastmod>.*?<\/lastmod>/g, '')).digest('hex') };
  }
  const seen = new Set();
  for (const [size, viewport] of Object.entries(SIZES)) {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce', locale: 'en-AE', timezoneId: 'Asia/Dubai', serviceWorkers: 'block' });
    await ctx.route('**/*', (route) => {
      const r = route.request();
      const h = new URL(r.url()).hostname;
      if (r.method() !== 'GET') return route.abort();
      if (h !== host && !h.endsWith('requital.io')) return route.abort();
      return route.continue();
    });
    await Promise.all(Object.entries(pages).map(async ([key, path]) => {
      if (!path) return;
      const page = await ctx.newPage();
      page.on('response', async (res) => {
        const u = new URL(res.url());
        const at = u.pathname.indexOf('/public/');
        if (at < 0 || seen.has(u.pathname + u.search) || !(res.headers()['content-type'] ?? '').includes('json')) return;
        seen.add(u.pathname + u.search);
        const body = await res.json().catch(() => null);
        answers[`api ${u.pathname}${u.search}`] = { status: res.status(), body };
      });
      let status = 0;
      for (let i = 0; i < 2 && !status; i++) status = (await page.goto(base + path, { waitUntil: 'load', timeout: 45000 }).catch(() => null))?.status() ?? 0;
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
        window.scrollTo(0, 0);
      }).catch(() => {});
      await page.waitForTimeout(1200);
      const look = await page.evaluate(() => {
        const rows = [];
        for (const e of document.querySelectorAll('body *')) {
          const s = getComputedStyle(e);
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height || s.visibility === 'hidden') continue;
          const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
          rows.push([e.tagName, own, Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height), s.color, s.backgroundColor, s.fontSize, s.fontFamily.slice(0, 40), s.borderRadius].join('|'));
        }
        return { title: document.title, wide: document.documentElement.scrollWidth, text: document.body.innerText, rows };
      }).catch((e) => ({ error: String(e) }));
      writeFileSync(`${out}/${name(host)}.${size}.${key}.json`, JSON.stringify({ status, path, ...look }, null, 1));
      await page.screenshot({ path: `${out}/${name(host)}.${size}.${key}.jpg`, type: 'jpeg', quality: 60 }).catch(() => {});
      await page.close();
    }));
    await ctx.close();
  }
  writeFileSync(`${out}/${name(host)}.answers.json`, JSON.stringify(answers, null, 1));
  console.log(host, 'done', Object.keys(answers).length, 'answers');
}));
await browser.close();
