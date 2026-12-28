import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL } from '../urls';
import { api, seedShopOnce, type SeedState } from '../seed';
import { localDb } from '../phone-seed';

// The till in a real browser: a sale with change, and what happens when the internet drops
// in the middle of a bill. Every rule about money is covered in backend/test/pos-till.
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.use({ actionTimeout: 20_000, viewport: { width: 1180, height: 820 } });

let shop: SeedState;
let item: string;

test.beforeAll(async () => {
  shop = await seedShopOnce('plain');
  item = `Till roses ${Date.now()}`;
  await api('/products', { method: 'POST', body: JSON.stringify({ name: item, price: 45, sku: `TILL-${Date.now()}`, status: 'Available', trackInventory: false, thumbnail: `${API_URL}/uploads/none.jpg`, collectionIds: [shop.collectionId] }) }, shop.session);
  const db = await localDb();
  const [[row]] = await db.query('SELECT shopId FROM outlet WHERE id = ?', [shop.outletId]);
  await db.query("INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'point_of_sale', 1) ON DUPLICATE KEY UPDATE enabled = 1", [row.shopId]);
  await db.end();
});

async function till(page: Page) {
  await page.context().addCookies(
    shop.session!.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), url: API_URL };
    }),
  );
  await page.goto(`${ADMIN_URL}/pos`);
  await page.getByPlaceholder('Search or barcode').filter({ visible: true }).fill(item);
  return page.getByTestId('till-products').getByRole('button', { name: new RegExp(`^${item}`) });
}

test('sells for cash and tells how much to give back', async ({ page }) => {
  const tile = await till(page);
  await tile.click();
  await tile.click();
  await page.getByTestId('till-pay').click();
  await page.getByRole('button', { name: '100', exact: true }).click();
  await page.getByTestId('till-take').click();
  const done = page.getByTestId('till-done');
  await expect(done).toContainText('90');
  await expect(done).toContainText('10');
  const { data } = await api<{ data: { source: string; total: string; status: string; paymentStatus: string }[] }>('/orders?sources=pos', {}, shop.session);
  // Newest first: a retried run already has one.
  expect(data.length).toBeGreaterThan(0);
  expect(data[0]).toMatchObject({ source: 'pos', status: 'delivered', paymentStatus: 'paid' });
  expect(Number(data[0].total)).toBe(90);
});

test('keeps the bill without internet, takes no payment, and sends everything once afterwards', async ({ page, context }) => {
  const tile = await till(page);
  await tile.click();
  await expect(page.getByTestId('till-pay')).toContainText('45');
  await context.setOffline(true);
  await tile.click();
  await tile.click();
  await expect(page.getByText('No internet.', { exact: false }).first()).toBeVisible();
  await expect(page.getByTestId('till-pay')).toContainText('3 items');
  await context.setOffline(false);
  await expect(page.getByText('No internet.', { exact: false })).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(async () => (await api<{ lines: { quantity: number }[]; total: string }[]>(`/pos/tabs?outletId=${shop.outletId}`, {}, shop.session)).map((t) => [t.lines.reduce((n, l) => n + l.quantity, 0), Number(t.total)]), { timeout: 30_000 })
    .toEqual([[3, 135]]);
  await page.reload();
  await expect(page.getByTestId('till-pay')).toContainText('135');
});
