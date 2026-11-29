import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, STOREFRONT_URL } from '../urls';
import { readSeedState } from '../state';

// Every sign-in / credential screen: typed text, placeholder and label must be
// readable (4.5:1), in the normal state AND in Chrome's real autofill state.
// The autofill state is forced on each field through the DevTools protocol
// (CSS.forcePseudoState ':autofill'), so the browser applies its own autofill
// styles and ours exactly as it would after a saved password is filled; the
// test then reads what the browser paints: -webkit-text-fill-color over the
// inset box-shadow colour. The bug this guards: the platform sign-in typed in
// near-white on Chrome's light-blue autofill fill, with labels in the light
// theme's grey on a dark card.

test.setTimeout(120_000);

interface FieldReport {
  name: string;
  bg: number[];
  text: number;
  placeholder: number | null;
  label: number | null;
}

// Runs inside the page: contrast helpers shared by both measurements.
const HELPERS = `
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  // Paint colours back to front and read the composited pixel.
  const paint = (colors) => {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 1, 1);
    for (const c of colors) { ctx.fillStyle = '#000000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); }
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const lum = ([r, g, b]) => {
    const ch = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  // Backgrounds from the root down to el, so translucent cards composite.
  const backgrounds = (el) => { const l = []; for (let n = el; n; n = n.parentElement) l.unshift(getComputedStyle(n).backgroundColor); return l; };
  const fields = Array.from(document.querySelectorAll('input, textarea')).filter((el) => {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (['checkbox', 'radio', 'hidden', 'submit', 'button', 'file'].includes(type)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  const nameOf = (el) => el.getAttribute('name') || el.id || el.type;
`;

const FIELD_SELECTOR =
  'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=submit]):not([type=button]):not([type=file]), textarea';

async function measureNormal(page: Page): Promise<FieldReport[]> {
  return page.evaluate(`(() => { ${HELPERS}
    return fields.map((el) => {
      const cs = getComputedStyle(el);
      const fieldBg = paint(backgrounds(el));
      const text = ratio(paint([...backgrounds(el), cs.color]), fieldBg);
      const ph = el.getAttribute('placeholder') ? ratio(paint([...backgrounds(el), getComputedStyle(el, '::placeholder').color]), fieldBg) : null;
      const labelEl = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : el.closest('label');
      const label = labelEl ? ratio(paint([...backgrounds(labelEl), getComputedStyle(labelEl).color]), paint(backgrounds(labelEl))) : null;
      return { name: nameOf(el), bg: fieldBg, text, placeholder: ph, label };
    });
  })()`);
}

// Force Chrome's real :autofill state on every field, then read what the
// browser paints: the text-fill colour over the inset shadow (our fill) or,
// with no inset shadow, the field's own background (Chrome's light blue).
async function measureAutofill(page: Page): Promise<{ name: string; matches: boolean; bg: number[]; text: number }[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: FIELD_SELECTOR });
  for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] });
  try {
    return await page.evaluate(`(() => { ${HELPERS}
      return fields.map((el) => {
        const cs = getComputedStyle(el);
        const inset = /^(rgba?\([^)]*\))[^,]*inset/.exec(cs.boxShadow);
        const bgs = backgrounds(el);
        const fieldBg = paint(inset ? [...bgs, inset[1]] : bgs);
        const fg = cs.webkitTextFillColor || cs.color;
        return { name: nameOf(el), matches: el.matches(':autofill'), bg: fieldBg, text: ratio(paint([...(inset ? [...bgs, inset[1]] : bgs), fg]), fieldBg) };
      });
    })()`);
  } finally {
    for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    await cdp.detach();
  }
}

async function expectReadable(where: string, page: Page) {
  const reports = await measureNormal(page);
  expect(reports.length, `${where}: no fields found`).toBeGreaterThan(0);
  for (const r of reports) {
    expect(r.text, `${where} ${r.name}: typed text`).toBeGreaterThanOrEqual(4.5);
    if (r.placeholder !== null) expect(r.placeholder, `${where} ${r.name}: placeholder`).toBeGreaterThanOrEqual(4.5);
    if (r.label !== null) expect(r.label, `${where} ${r.name}: label`).toBeGreaterThanOrEqual(4.5);
  }
  const autofilled = await measureAutofill(page);
  expect(autofilled.length, `${where}: no autofill fields`).toBe(reports.length);
  for (const r of autofilled) {
    expect(r.matches, `${where} ${r.name}: :autofill forced`).toBe(true);
    expect(r.text, `${where} ${r.name}: autofilled text`).toBeGreaterThanOrEqual(4.5);
  }
  // Autofill keeps the field's own theme fill (not Chrome's light blue), so a
  // saved password looks like typed text on a dark or branded form.
  autofilled.forEach((r, i) => {
    const drift = Math.max(...r.bg.map((c, k) => Math.abs(c - reports[i].bg[k])));
    expect(drift, `${where} ${r.name}: autofill fill ${r.bg} vs field ${reports[i].bg}`).toBeLessThanOrEqual(4);
  });
}

const ADMIN_SCREENS = [
  '/platform/login',
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password?token=e2e-contrast',
  '/accept-invite?token=e2e-contrast',
];

for (const theme of ['light', 'dark'] as const) {
  test(`admin auth screens are readable, normal and autofilled (${theme} theme)`, async ({ page }) => {
    await page.addInitScript((t) => {
      try {
        localStorage.setItem('requital_theme', t);
      } catch {
        /* storage blocked: light default */
      }
    }, theme);
    for (const path of ADMIN_SCREENS) {
      await page.goto(`${ADMIN_URL}${path}`);
      await page.locator('input').first().waitFor({ timeout: 60_000 });
      await expectReadable(`${theme} ${path}`, page);
    }
  });
}

test('storefront account screens are readable, normal and autofilled, on a light and a dark shop theme', async ({ page }) => {
  const seed = readSeedState();
  for (const path of ['account/login', 'account/register', 'account/forgot-password', 'account/reset-password?token=e2e-contrast']) {
    await page.goto(`${STOREFRONT_URL}/${seed.subdomain}/${path}`);
    await page.locator('form input:not([type=hidden])').first().waitFor({ timeout: 60_000 });
    await expectReadable(`light ${path}`, page);
    // The reported failure was a light-text DARK theme: emulate one the way a
    // merchant's theme sets it (the root colour variables).
    await page.evaluate(() => {
      const s = document.documentElement.style;
      s.setProperty('--background', '#111418');
      s.setProperty('--foreground', '#eef1f4');
      s.setProperty('--color-accent', '#2dd4bf');
      document.body.style.backgroundColor = '#111418';
    });
    await expectReadable(`dark ${path}`, page);
  }
});
