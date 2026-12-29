import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL } from '../urls';
import { api, seedShopOnce, type SeedState } from '../seed';
import { localDb } from '../phone-seed';

// One purchase from the first price to the last payment, clicked through like an owner
// does it, on a computer and on a phone. The rules behind it are in the backend's
// buying.e2e-spec; this proves the screens lead to them.
let shop: SeedState;
const ONE = Date.now() % 100_000;
const ROSE = `Buying rose ${ONE}`;
const FARM = `Buying farm ${ONE}`;

const call = <T = { id: number }>(path: string, method = 'GET', body?: unknown) =>
  api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, shop.session!);

test.beforeAll(async () => {
  test.setTimeout(150_000);
  shop = await seedShopOnce('plain');
  const db = await localDb();
  try {
    await db.query(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) SELECT shopId, 'buying_plus', 1 FROM outlet WHERE id = ?
       ON DUPLICATE KEY UPDATE enabled = 1`,
      [shop.outletId],
    );
  } finally {
    await db.end();
  }
  const farm = await call('/suppliers', 'POST', { name: FARM, currency: 'AED', leadTimeDays: 2 });
  const rose = await call('/shop/ingredients', 'POST', { name: ROSE, unit: 'stem', costPerUnit: 4, trackInventory: true });
  const { units } = await call<{ units: { id: number }[] }>(`/buying/items/${rose.id}/units`, 'POST', { name: 'Box', factor: 25 });
  await call(`/buying/suppliers/${farm.id}/prices`, 'POST', { ingredientId: rose.id, unitId: units[0].id, minQuantity: 1, price: 80, currency: 'AED' });
});

// The other files share this shop: they find it without Buying.
test.afterAll(async () => {
  const db = await localDb();
  await db.query(`DELETE f FROM shopfeatureoverride f JOIN outlet o ON o.shopId = f.shopId WHERE o.id = ? AND f.featureKey = 'buying_plus'`, [shop.outletId]);
  await db.end();
});

let shots = 0;
async function look(page: Page, name: string) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  const dir = process.env.BUYING_SHOTS;
  if (dir) await page.waitForTimeout(500);
  if (dir) await page.screenshot({ path: `${dir}/${page.viewportSize()!.width}-${String(++shots).padStart(2, '0')}-${name}.png` });
}

// One sign-in for the whole file: a page may be given newer cookies, and the next one goes on with those.
let cookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];
test.afterEach(async ({ context }) => {
  cookies = await context.cookies();
});
async function signIn(page: Page) {
  if (cookies.length) return page.context().addCookies(cookies);
  await page.context().addCookies(
    shop.session!.cookie.split('; ').map((pair) => {
      const at = pair.indexOf('=');
      return { name: pair.slice(0, at), value: pair.slice(at + 1), domain: 'localhost', path: '/', sameSite: 'Lax' as const };
    }),
  );
}

async function pick(page: Page, label: string, text: string) {
  const field = page.getByRole('combobox', { name: label }).last();
  await field.click();
  // A phone picks from a sheet, a computer types in the field itself.
  if (await field.evaluate((e) => e.tagName === 'INPUT')) await field.fill(text);
  await page.getByRole('option', { name: text }).first().click();
}

for (const [device, viewport] of [
  ['a computer', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const)
  test(`order, receive, bill and pay on ${device}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await signIn(page);
    const visible = (name: string | RegExp) => page.getByRole('button', { name }).filter({ visible: true }).first();
    const dialog = page.getByRole('dialog');

    await page.goto(`${ADMIN_URL}/buying/orders/new`);
    await pick(page, 'Supplier', FARM);
    await pick(page, 'Item', ROSE);
    await page.getByLabel('Quantity').fill('4');
    await page.getByLabel('Tax %').fill('5');
    await expect(page.getByText('336.00').first()).toBeVisible();
    await look(page, 'new-order');
    await visible('Save order').click();

    await expect(page.getByText('Send the order to the supplier.')).toBeVisible();
    await visible('Send order').click();
    await look(page, 'send');
    await dialog.getByText('Print or share').click();
    // The paper opens beside the page; only the order matters here.
    page.context().on('page', (p) => void p.close());
    await dialog.getByRole('button', { name: /mark as sent/ }).click();
    await expect(page.getByText('Receive the goods when they arrive.')).toBeVisible();

    await visible('Receive goods').click();
    await expect(dialog.getByText(/one Box is 25/)).toBeVisible();
    await look(page, 'receive');
    await dialog.getByRole('button', { name: /^Receive/ }).last().click();
    await expect(page.getByText("Add the supplier's bill.")).toBeVisible();

    await visible('Add bill').click();
    await expect(page.getByLabel('As written on the bill')).toHaveValue(ROSE);
    await page.getByLabel('Number on the bill').fill(`INV-${ONE}-${viewport.width}`);
    // Two dirhams more than agreed for one box.
    await page.getByLabel('Price each').fill('82');
    await look(page, 'bill');
    await visible('Save and confirm').click();
    await expect(page.getByText('The price is higher than on the order.')).toBeVisible();
    await look(page, 'needs-a-look');

    await visible('Record payment').click();
    await dialog.getByLabel(/^Amount/).fill('100');
    await look(page, 'pay');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('Not the same as the order')).toBeVisible();
    await look(page, 'pay-anyway');
    await page.getByRole('button', { name: 'Pay it anyway' }).click();
    await expect(page.getByText('Payment recorded')).toBeVisible();
    await expect(page.getByText('244.40').first()).toBeVisible();

    // The whole purchase on one page, with what is left to do.
    await page.goto(`${ADMIN_URL}/buying/orders`);
    await page.getByRole('link', { name: /PO-/ }).filter({ visible: true }).first().click();
    await expect(page.getByText(/244\.40 AED left to pay/)).toBeVisible();
    await look(page, 'purchase');
  });

test('the old addresses lead to Buying, and Inventory keeps the rest', async ({ page }) => {
  await signIn(page);
  await page.goto(`${ADMIN_URL}/inventory/purchase-orders`);
  await expect(page).toHaveURL(/\/buying\/orders$/);
  await page.goto(`${ADMIN_URL}/inventory`);
  await expect(page.getByRole('link', { name: 'Reorder' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Purchase Orders' })).toHaveCount(0);
});
