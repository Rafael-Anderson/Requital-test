import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL } from '../urls';
import { api, seedShopOnce, type AdminSession, type SeedState } from '../seed';

// Order-board card buttons never wrap (Part 4, 2026-12). Every card's action
// row is one 32px-high line: the primary action fills what is left, secondary
// actions are fixed 32px icon buttons, and each card label is chosen to fit the
// narrowest column the board allows (sm:min-w-64 = 16rem). Checked for every
// status that has a card action, at the narrowest column and the natural widest
// layout, in LTR and RTL. A 390px phone has its own cards, checked per tab.
test.describe.configure({ mode: 'serial' });
let seed: SeedState;
let session: AdminSession;

test.beforeAll(async () => {
  test.setTimeout(150_000);
  seed = await seedShopOnce('plain');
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

// No login: the session signup already returned (seed.session) is put into the
// browser, so this spec spends nothing of the per-IP login throttle (5 a
// minute) that later specs (password reset) rely on.
async function login(page: Page) {
  const cookies = session.cookie
    .split('; ')
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), url: API_URL };
    });
  await page.context().addCookies(cookies);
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

// One login for the whole file: the login route is throttled per IP (5 a
// minute) and later specs (password reset) need what is left of that window.
test('card buttons stay on one line at the narrowest and widest columns and on a 390px phone, LTR and RTL', async ({ page }) => {
  await login(page);
  for (const dir of ['ltr', 'rtl'] as const) {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${ADMIN_URL}/orders`);
    await page.evaluate((d) => document.documentElement.setAttribute('dir', d), dir);
    await check(page, `${dir} widest`);
    // The narrowest a column can be: its sm:min-w-64 floor.
    await page.addStyleTag({
      content:
        '[data-testid="kanban-column"]{flex:0 0 16rem !important;min-width:16rem !important;max-width:16rem !important}',
    });
    const width = await page.$eval('[data-testid="kanban-column"]', (el) => el.getBoundingClientRect().width);
    expect(Math.round(width)).toBe(256);
    await check(page, `${dir} narrowest (16rem)`);

    // A phone has tabs and one list instead of columns, with 48px buttons.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${ADMIN_URL}/orders`);
    await page.evaluate((d) => document.documentElement.setAttribute('dir', d), dir);
    for (const [tab, action] of [['New', 'Accept'], ['Prep', 'Start preparing'], ['Out', 'Cash collected']]) {
      await page.getByRole('tab', { name: tab }).click();
      const cards = page.getByTestId('phone-order-card');
      await expect(cards.getByRole('button', { name: action, exact: true }).first()).toBeVisible();
      const wrong = await cards.locator('button').evaluateAll((els) =>
        els.filter((el) => el.getBoundingClientRect().height < 44 || el.getBoundingClientRect().height > 60 || el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
      );
      expect(wrong, `${dir} 390px, ${tab}: buttons on one line, big enough to tap`).toEqual([]);
    }
  }
});
