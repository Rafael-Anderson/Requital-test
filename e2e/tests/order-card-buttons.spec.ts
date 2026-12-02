import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL } from '../urls';
import { api, seedShop, type AdminSession, type SeedState } from '../seed';

// Order-board card buttons never wrap (Part 4, 2026-12). Every card's action
// row is one 32px-high line: the primary action fills what is left, secondary
// actions are fixed 32px icon buttons, and each card label is chosen to fit the
// narrowest column the board allows (sm:min-w-64 = 16rem). Checked for every
// status that has a card action, at the narrowest column, the natural widest
// layout and a 390px phone, in LTR and RTL.
test.describe.configure({ mode: 'serial' });
let seed: SeedState;
let session: AdminSession;

test.beforeAll(async () => {
  test.setTimeout(150_000);
  seed = await seedShop();
  session = seed.session!;
  // Delivery orders paid in cash on delivery carry the most buttons (advance,
  // cash collected, cancel): the hardest row to fit.
  await api(
    `/outlets/${seed.outletId}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ deliveryEnabled: true, latitude: 25.2048, longitude: 55.2708, deliveryRadiusKm: 30 }),
    },
    session,
  );
  const flow = ['confirmed', 'preparing', 'out_for_delivery'];
  for (let target = 0; target <= flow.length; target += 1) {
    const created = await api<{ order: { id: number } }>(`/public/${seed.subdomain}/orders`, {
      method: 'POST',
      body: JSON.stringify({
        outletId: seed.outletId,
        orderType: 'delivery',
        paymentMethod: 'cash_on_delivery',
        customerName: 'Card Button Customer with a rather long name',
        customerPhone: '0501234567',
        customerAddress: '1 Sheikh Zayed Rd',
        latitude: 25.2048,
        longitude: 55.2708,
        items: [{ productId: seed.simpleProduct.id, quantity: 1 }],
      }),
    });
    for (const status of flow.slice(0, target)) {
      await api(`/orders/${created.order.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }, session);
    }
  }
});

test.setTimeout(150_000);

async function login(page: Page) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await page.request.post(`${API_URL}/auth/login`, {
      data: { email: seed.adminEmail, password: seed.adminPassword },
    });
    if (res.ok()) return;
    if (res.status() !== 429) throw new Error(`admin login failed: ${res.status()}`);
    await page.waitForTimeout(62_000);
  }
  throw new Error('admin login stayed throttled');
}

interface Measured {
  text: string;
  label: string;
  height: number;
  lines: number;
  clipped: boolean;
}

async function measure(page: Page): Promise<{ rows: number[]; buttons: Measured[] }> {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="card-actions"]'));
    const buttons: Measured[] = [];
    for (const row of rows) {
      for (const el of Array.from(row.children) as HTMLElement[]) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tops = new Set(
          Array.from(range.getClientRects())
            .filter((r) => r.width > 0 && r.height > 0)
            .map((r) => Math.round(r.top)),
        );
        // Cut text: the text's own box must sit inside the button's content
        // box. scrollWidth alone misses it: a centred label that is too wide
        // overflows on both sides and only the end side counts there.
        const box = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const text = range.getBoundingClientRect();
        const inner = {
          left: box.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth),
          right: box.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth),
        };
        buttons.push({
          text: (el.textContent ?? '').trim(),
          label: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim(),
          height: Math.round(box.height),
          lines: tops.size,
          clipped:
            el.scrollWidth > el.clientWidth + 1 ||
            (text.width > 0 && (text.left < inner.left - 0.5 || text.right > inner.right + 0.5)),
        });
      }
    }
    return { rows: rows.map((r) => Math.round(r.getBoundingClientRect().height)), buttons };
  });
}

const LABELS = ['Accept', 'Start preparing', 'Out for delivery', 'Mark delivered'];

async function check(page: Page, label: string) {
  await page.waitForSelector('[data-testid="card-actions"]');
  await page.waitForTimeout(300);
  const { rows, buttons } = await measure(page);
  const texts = new Set(buttons.map((b) => b.text));
  for (const l of LABELS) expect(texts.has(l), `${label}: a card shows "${l}"`).toBe(true);
  expect(buttons.some((b) => b.label === 'Mark cash collected'), `${label}: cash button present`).toBe(true);
  for (const h of rows) expect(h, `${label}: every action row is one 32px line`).toBe(32);
  for (const b of buttons) {
    expect(b.height, `${label}: "${b.label}" is 32px high`).toBe(32);
    expect(b.lines, `${label}: "${b.label}" text is on one line`).toBeLessThanOrEqual(1);
    expect(b.clipped, `${label}: "${b.label}" text is not cut`).toBe(false);
  }
}

for (const dir of ['ltr', 'rtl'] as const) {
  test(`card buttons stay on one line at the narrowest and widest columns (${dir})`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await login(page);
    await page.goto(`${ADMIN_URL}/orders`);
    await page.evaluate((d) => document.documentElement.setAttribute('dir', d), dir);
    await check(page, `${dir} widest`);
    // The narrowest a column can be: its sm:min-w-64 floor.
    await page.addStyleTag({ content: '[data-testid="kanban-column"]{flex:0 0 16rem !important;min-width:16rem !important;max-width:16rem !important}' });
    const width = await page.$eval('[data-testid="kanban-column"]', (el) => el.getBoundingClientRect().width);
    expect(Math.round(width)).toBe(256);
    await check(page, `${dir} narrowest (16rem)`);
  });

  test(`card buttons stay on one line on a 390px phone (${dir})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await login(page);
    await page.goto(`${ADMIN_URL}/orders`);
    await page.evaluate((d) => document.documentElement.setAttribute('dir', d), dir);
    // A phone shows one column at a time; every column's cards are measured.
    await check(page, `${dir} 390px`);
    await context.close();
  });
}
