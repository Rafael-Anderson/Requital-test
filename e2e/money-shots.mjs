// Looks at the Money pages of a local shop, in one go for several sizes:
//   node money-shots.mjs <seed.json> <out> 390,820,1440,390d [owed,profit]     (d = dark)
import { createRequire } from 'module';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [, , seedFile, out, sizes, only] = process.argv;
const seed = JSON.parse(readFileSync(seedFile, 'utf8'));
const pages = ['', 'owed', 'owe', 'costs', 'costs/new', `costs/${seed.ids.expense}`, 'over-time', 'over-time?show=ahead', 'over-time?show=own', 'over-time?show=loans', 'moves', 'profit', 'labels', 'look', 'accounts', 'entries', 'entries/new', 'settings'].filter((p) => !only || only.split(',').includes(p));
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
let state = seed.logins.admin;
// One refresh for all: a refresh token used twice ends the session.
const first = await b.newContext({ storageState: state });
const warm = await first.newPage();
await warm.goto('http://localhost:3001/money');
await warm.waitForLoadState('networkidle');
state = seed.logins.admin = await first.storageState();
writeFileSync(seedFile, JSON.stringify(seed));
await first.close();
for (const size of sizes.split(',')) {
  const dark = size.endsWith('d');
  const width = parseInt(size, 10);
  const dir = `${out}/${size}`;
  mkdirSync(dir, { recursive: true });
  const ctx = await b.newContext({ storageState: state, viewport: { width, height: width < 600 ? 844 : width < 1000 ? 1100 : 900 }, deviceScaleFactor: Number(process.env.SHOT_SCALE) || 1, reducedMotion: 'reduce' });
  await ctx.addInitScript((d) => { localStorage.setItem('requital.accountant', '1'); localStorage.setItem('requital_theme', d ? 'dark' : 'light'); }, dark);
  const queue = [...pages];
  await Promise.all([0, 1].map(async () => {
    const page = await ctx.newPage();
    for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
      // Many pages in a row run into the limit on requests: then wait and open it again.
      for (let go = 0; go < 4; go++) {
        await page.goto(`http://localhost:3001/money${p ? `/${p}` : ''}`);
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        const ready = await page.waitForFunction(() => !document.querySelector('.animate-pulse, [aria-busy="true"]'), null, { timeout: 5000 }).catch(() => null);
        if (ready && !page.url().includes('/login')) break;
        await page.waitForTimeout(8000);
      }
      await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${dir}/${(p || 'overview').replace(/[/?=]/g, '-')}.png`, fullPage: true });
    }
  }));
  state = seed.logins.admin = await ctx.storageState();
  writeFileSync(seedFile, JSON.stringify(seed));
  await ctx.close();
}
await b.close();
