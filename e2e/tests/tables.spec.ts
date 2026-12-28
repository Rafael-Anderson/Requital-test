import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL } from '../urls';
import { api, seedShopOnce, type SeedState } from '../seed';
import { localDb } from '../phone-seed';

// A restaurant in a real browser, on a tablet and on a phone: seat people, order a set menu,
// split the bill, pay. The money rules are in backend/test/pos-tables.
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.use({ actionTimeout: 20_000 });

let shop: SeedState;
let menu: string;
let soup: string;
let shopId: number;

test.beforeAll(async () => {
  shop = await seedShopOnce('plain');
  const call = <T,>(path: string, method: string, body: unknown) => api<T>(path, { method, body: JSON.stringify(body) }, shop.session);
  const db = await localDb();
  const [[row]] = await db.query('SELECT shopId FROM outlet WHERE id = ?', [shop.outletId]);
  shopId = Number(row.shopId);
  await db.query("INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'point_of_sale', 1) ON DUPLICATE KEY UPDATE enabled = 1", [shopId]);
  await db.query("UPDATE postab SET status = 'cancelled' WHERE outletId = ? AND status = 'open'", [shop.outletId]);
  await db.query('DELETE FROM posshift WHERE outletId = ?', [shop.outletId]);
  await db.end();
  const stamp = Date.now();
  menu = `Set menu ${stamp}`;
  soup = `Soup ${stamp}`;
  const product = (name: string, price: number, sku: string) =>
    call<{ id: number }>('/products', 'POST', { name, price, sku, status: 'Available', trackInventory: false, thumbnail: `${API_URL}/uploads/none.jpg`, collectionIds: [shop.collectionId] });
  const set = await product(menu, 100, `SET-${stamp}`);
  await product(soup, 20, `SOUP-${stamp}`);
  await call('/pos/settings', 'PUT', { mode: 'restaurant', serviceChargePercent: 10 });
  await call('/pos/choices', 'POST', { name: 'Choose a main', minPick: 1, maxPick: 1, choices: [{ name: 'Fish', extraPrice: 5 }, { name: 'Rice', extraPrice: 0 }], productIds: [set.id] });
  // A run before may have left its tables: they are free now, so the plan can be drawn anew.
  await call('/pos/plan', 'PUT', { outletId: shop.outletId, floors: [{ name: 'Inside', tables: [{ name: '1', seats: 4, shape: 'square', x: 0, y: 0, w: 3, h: 2 }, { name: '2', seats: 2, shape: 'round', x: 5, y: 0, w: 2, h: 2 }] }] });
});

// The other files that share this shop sell at a counter.
test.afterAll(() => api('/pos/settings', { method: 'PUT', body: JSON.stringify({ mode: 'counter', serviceChargePercent: 0 }) }, shop.session));

async function floor(page: Page) {
  await page.context().addCookies(
    shop.session!.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), url: API_URL };
    }),
  );
  await page.goto(`${ADMIN_URL}/pos`);
  await expect(page.getByTestId('open-till').or(page.getByTestId('floor')).first()).toBeVisible({ timeout: 60_000 });
  if (await page.getByTestId('open-till').count()) await page.getByTestId('open-till-go').click();
  await expect(page.getByTestId('floor')).toBeVisible();
}
const table = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^Table ${name},`) });

test('seats people, splits a set menu off the bill, and takes the money', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await floor(page);
  await table(page, '1').click();
  await page.getByRole('button', { name: '3', exact: true }).click();
  await page.getByRole('button', { name: 'Open the table' }).click();
  const products = page.getByTestId('till-products');
  await products.getByRole('button', { name: new RegExp(`^${menu}`) }).click();
  await page.getByRole('button', { name: /^Fish/ }).click();
  await page.getByRole('button', { name: /^Add/ }).last().click();
  await products.getByRole('button', { name: new RegExp(`^${soup}`) }).click();
  // 105 + 20, and 10% for the service.
  await expect(page.getByTestId('till-pay')).toContainText('137.5');

  await page.getByTestId('table-actions').click();
  await page.getByRole('button', { name: /^Split by item/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${menu}`) }).click();
  await page.getByRole('button', { name: /^New bill/ }).click();
  await expect(page.getByTestId('till-pay')).toContainText('115.5');
  await page.getByTestId('till-pay').click();
  await page.getByRole('radio', { name: 'Card machine' }).click();
  await page.getByTestId('till-take').click();
  await page.getByTestId('till-done').getByRole('button', { name: 'Back to the tables' }).click();

  // The rest is still at the table.
  await expect(table(page, '1')).toHaveAttribute('data-state', 'ordered');
  await expect(table(page, '2')).toHaveAttribute('data-state', 'free');
  const open = await api<{ total: string }[]>(`/pos/tabs?outletId=${shop.outletId}`, {}, shop.session);
  expect(open.map((t) => Number(t.total))).toEqual([22]);
  const { data } = await api<{ data: { total: string; paymentStatus: string }[] }>('/orders?sources=pos', {}, shop.session);
  expect(data[0]).toMatchObject({ paymentStatus: 'paid' });
  expect(Number(data[0].total)).toBe(115.5);
});

test('moves a table and takes an order on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await floor(page);
  await table(page, '1').click();
  await page.getByTestId('till-products').getByRole('button', { name: new RegExp(`^${soup}`) }).click();
  await page.getByTestId('till-open-bill').click();
  await expect(page.getByTestId('till-pay').filter({ visible: true })).toContainText('44');
  await page.getByTestId('table-actions').click();
  await page.getByRole('button', { name: /^Move, or/ }).click();
  await page.getByRole('button', { name: /^2\s*2 seats/ }).click();
  await page.getByRole('button', { name: 'Move to 2' }).click();
  await expect(page.getByTestId('table-actions')).toContainText('Table 2');
  await page.getByRole('button', { name: 'Tables', exact: true }).click();
  await expect(table(page, '2')).toHaveAttribute('data-state', 'ordered');
  await expect(table(page, '1')).toHaveAttribute('data-state', 'free');
});
