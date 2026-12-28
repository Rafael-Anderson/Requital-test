import { test, expect, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL, STOREFRONT_URL } from '../urls';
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
test.afterAll(async () => {
  await api('/pos/stations', { method: 'PUT', body: JSON.stringify({ stations: [] }) }, shop.session);
  await api('/pos/settings', { method: 'PUT', body: JSON.stringify({ mode: 'counter', serviceChargePercent: 0, guestOrders: 'off', kioskOn: false }) }, shop.session);
});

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

test('the kitchen gets what the waiter sends, marks it ready, and the waiter is told', async ({ page }) => {
  await api('/pos/stations', { method: 'PUT', body: JSON.stringify({ stations: [{ name: 'Kitchen', takesRest: true, collectionIds: [] }] }) }, shop.session);
  await page.setViewportSize({ width: 1180, height: 820 });
  await floor(page);
  const kitchen = await page.context().newPage();
  await kitchen.setViewportSize({ width: 390, height: 844 });
  await kitchen.goto(`${ADMIN_URL}/pos/kitchen`);
  await expect(kitchen.getByText('Nothing to make')).toBeVisible({ timeout: 60_000 });

  await table(page, '2').click();
  await page.getByTestId('till-products').getByRole('button', { name: new RegExp(`^${soup}`) }).click();
  await page.getByTestId('till-send').click();
  await expect(page.getByTestId('floor')).toBeVisible();
  const card = kitchen.getByTestId('ticket');
  await expect(card).toContainText('Table 2');
  await expect(card.getByRole('button', { name: new RegExp(soup) })).toBeVisible();

  // Marked without internet: it shows at once and goes out later.
  await kitchen.context().setOffline(true);
  await card.getByRole('button', { name: 'All ready' }).click();
  await expect(card).toHaveCount(0);
  await expect(kitchen.getByRole('status')).toContainText('No internet');
  await kitchen.context().setOffline(false);
  await page.getByRole('button', { name: /^Ready to bring, 1/ }).click();
  await expect(page.getByTestId('ready-ticket')).toContainText('Table 2');
  await page.getByRole('button', { name: 'Brought to the table' }).click();
  await expect(page.getByTestId('ready-ticket')).toHaveCount(0);

  // Taking off what was sent asks first, and the cook sees it.
  await page.keyboard.press('Escape');
  await table(page, '2').click();
  await page.getByTestId('till-products').getByRole('button', { name: new RegExp(`^${soup}`) }).click();
  await page.getByTestId('till-send').click();
  await expect(card).toContainText('Table 2');
  await table(page, '2').click();
  await page.getByRole('button', { name: new RegExp(`^One less ${soup}`) }).click();
  await page.getByRole('button', { name: 'Take off', exact: true }).click();
  await expect(card).toContainText('Changed');
  await card.getByRole('button', { name: 'Seen' }).click();
  await expect(card).toHaveCount(0);
});

// What guests do on their own phone and at a tablet. The rules are in backend/test/pos-guests.
const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;

test('guests at a table order from their phone, staff say yes, and it is on the bill', async ({ page, browser }) => {
  const call = <T,>(path: string, method: string, body: unknown) => api<T>(path, { method, body: JSON.stringify(body) }, shop.session);
  await call('/pos/settings', 'PUT', { guestOrders: 'ask', kioskOn: true });
  const codes = await call<{ tables: { name: string; url: string }[]; kiosk: string }>('/pos/codes', 'POST', { outletId: shop.outletId });
  await page.setViewportSize({ width: 1180, height: 820 });
  await floor(page);

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const guest = await phone.newPage();
  const address = `${STOREFRONT_URL}/${shop.subdomain}/table?token=${tokenOf(codes.tables.find((t) => t.name === '1')!.url)}`;
  await guest.goto(address);
  await expect(guest.getByRole('heading', { name: 'Table 1' })).toBeVisible({ timeout: 60_000 });
  await guest.getByTestId('guest-item').filter({ hasText: menu }).first().click();
  const add = guest.getByRole('dialog').getByRole('button', { name: /^Add/ });
  await expect(add).toBeDisabled();
  await guest.getByRole('button', { name: /^Fish/ }).click();
  await add.click();
  await guest.getByTestId('guest-basket').click();
  // No answer: said clearly, and the same order goes out again, once.
  await phone.setOffline(true);
  await guest.getByRole('button', { name: 'Send to the staff' }).click();
  await guest.keyboard.press('Escape');
  await expect(guest.getByRole('status')).toContainText('No answer');
  await phone.setOffline(false);
  await guest.reload();
  await guest.getByTestId('guest-basket').click();
  await guest.getByRole('button', { name: 'Send to the staff' }).click();
  await expect(guest.getByTestId('guest-sent')).toContainText('Waiting for the staff to say yes');

  await page.getByRole('button', { name: /^From the tables, 1/ }).click();
  await page.getByTestId('guest-request').getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByTestId('guest-request')).toHaveCount(0);
  await expect(guest.getByTestId('guest-sent')).toContainText('The kitchen has it', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(table(page, '1')).toHaveAttribute('data-state', 'ordered');
  await phone.close();
});

test('a kiosk order gets a number, and the kiosk forgets the guest', async ({ browser }) => {
  const codes = await api<{ kiosk: string }>('/pos/codes', { method: 'POST', body: JSON.stringify({ outletId: shop.outletId }) }, shop.session);
  const kiosk = await browser.newPage({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  await kiosk.goto(`${STOREFRONT_URL}/${shop.subdomain}/kiosk?token=${tokenOf(codes.kiosk)}`);
  await kiosk.getByRole('button', { name: 'Take away' }).click({ timeout: 60_000 });
  await kiosk.getByTestId('guest-item').filter({ hasText: soup }).first().click();
  await kiosk.getByRole('dialog').getByRole('button', { name: /^Add/ }).click();
  await kiosk.getByTestId('guest-basket').click();
  await kiosk.getByRole('button', { name: 'Send the order' }).click();
  await expect(kiosk.getByTestId('kiosk-done')).toContainText(/Your number\s*\d+/);
  await kiosk.getByRole('button', { name: 'Done' }).click();
  await kiosk.getByRole('button', { name: 'Take away' }).click();
  await expect(kiosk.getByTestId('guest-basket')).toHaveCount(0);
  await kiosk.close();
});

test('without a code, or with bookings off, there is no such page', async ({ request }) => {
  for (const path of ['table', 'kiosk', 'book-a-table']) expect((await request.get(`${STOREFRONT_URL}/${shop.subdomain}/${path}`)).status(), path).toBe(404);
});
