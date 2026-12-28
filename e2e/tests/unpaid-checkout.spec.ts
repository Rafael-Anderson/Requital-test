import { test, expect, type Page } from '@playwright/test';
import type { Server } from 'node:http';
import { ADMIN_URL, API_URL, STOREFRONT_URL } from '../urls';
import { api, seedShop, type SeedState } from '../seed';
import { startFakeStripe, type FakeSession } from '../fake-stripe';

// An online order is an order once it is paid. Until then staff find it under Abandoned
// carts, and the shopper is never told it was received. The payment company is a local
// fake (../fake-stripe.ts); every method's paths are covered in backend/test/unpaid-orders.
test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);
test.use({ actionTimeout: 20_000 });

let shop: SeedState;
let fake: { server: Server; sessions: FakeSession[] } | null = null;
const SHOTS = process.env.E2E_SHOTS;

test.beforeAll(async () => {
  test.skip(!process.env.E2E_FAKE_STRIPE_URL, 'needs the backend started with E2E_FAKE_STRIPE_URL');
  test.setTimeout(150_000);
  fake = await startFakeStripe();
  shop = await seedShop();
  await api('/payment-settings/stripe', { method: 'PATCH', body: JSON.stringify({ enabled: true }) }, shop.session);
});
test.afterAll(async () => {
  await new Promise<void>((r) => (fake ? fake.server.close(() => r()) : r()));
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const field = (page: Page, label: string) =>
  page.locator('div').filter({ hasText: new RegExp(`^${label}$`) }).locator('input');

async function fillCheckout(page: Page, name: string, phone: string, method: string) {
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible({ timeout: 30_000 });
  const pickup = page.getByRole('button', { name: 'Pickup', exact: true });
  if (await pickup.isVisible()) await pickup.click();
  await field(page, 'Name').fill(name);
  await field(page, 'Phone').fill(phone);
  await page.getByRole('button', { name: method }).click();
}
async function toCheckout(page: Page) {
  await page.goto(`${STOREFRONT_URL}/${shop.subdomain}/products/${shop.variantProduct.slug}`);
  await page.getByRole('button', { name: shop.variantProduct.variants[0].label, exact: true }).click();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('button', { name: 'Added' })).toBeVisible();
  await page.goto(`${STOREFRONT_URL}/${shop.subdomain}/checkout`);
}
const orders = async (name: string) =>
  (
    await api<{ data: { id: number; status: string; paymentStatus: string; paymentMethod: string }[] }>(
      `/orders?search=${encodeURIComponent(name)}`,
      {},
      shop.session,
    )
  ).data;
async function staff(page: Page) {
  await page.context().addCookies(
    shop.session!.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), url: API_URL };
    }),
  );
  await page.goto(`${ADMIN_URL}/orders/abandoned-carts`);
}

test('closing the payment page leaves a cart, not an order; paying cash afterwards leaves one order', async ({ browser }) => {
  const customer = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await customer.newPage();
  await toCheckout(page);
  await fillCheckout(page, 'Mona Unpaid', '0501230001', 'Pay online (card)');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page.waitForURL(/\/gateway\//, { timeout: 30_000 });
  const first = fake!.sessions.at(-1)!;

  await page.getByRole('link', { name: 'Back to shop' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'No order has been placed yet' })).toBeVisible({ timeout: 30_000 });
  await shot(page, 'shopper-back');
  expect(await orders('Mona Unpaid')).toHaveLength(0);

  // Staff see it as a cart, and cannot chase someone who may still be paying.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const admin = await desk.newPage();
  await staff(admin);
  const row = admin.getByRole('row').filter({ hasText: 'Mona Unpaid' });
  await expect(row).toContainText('Did not finish paying, Card (online)', { timeout: 30_000 });
  await expect(row).toContainText(shop.variantProduct.name);
  await shot(admin, 'carts-desktop');
  await row.getByRole('button', { name: 'Send on WhatsApp' }).click();
  await expect(admin.getByText('They may still be paying.', { exact: false })).toBeVisible();

  // Another tab, this time cash: the payment page is closed first, one order remains.
  const second = await customer.newPage();
  await second.goto(`${STOREFRONT_URL}/${shop.subdomain}/checkout`);
  await fillCheckout(second, 'Mona Unpaid', '0501230001', 'Cash on pickup');
  await second.getByRole('button', { name: 'Place order' }).click();
  await second.waitForURL(/\/orders\/[0-9A-Fa-f]{32}$/, { timeout: 30_000 });
  await expect(second.getByRole('heading', { name: 'Thank you for your order' })).toBeVisible();
  expect(first.status).toBe('expired');
  const placed = await orders('Mona Unpaid');
  expect(placed).toHaveLength(1);
  expect(placed[0].paymentMethod).toBe('cash_on_pickup');

  // The payment page's own return address does not read like an order.
  await page.goto(first.successUrl);
  await expect(page.getByRole('heading', { name: 'Your payment is not finished' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('no order was placed', { exact: false })).toBeVisible();
  await shot(page, 'shopper-ended');

  await admin.reload();
  await expect(row).toContainText(/Yes \(#\d+\)/, { timeout: 30_000 });
  await expect(row).not.toContainText('Did not finish paying');
  await customer.close();
  await desk.close();
});

test('a paid checkout becomes one order, without a webhook and with a second try in between', async ({ browser }) => {
  const customer = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await customer.newPage();
  await toCheckout(page);
  await fillCheckout(page, 'Omar Paid', '0501230002', 'Pay online (card)');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page.waitForURL(/\/gateway\//, { timeout: 30_000 });
  const session = fake!.sessions.at(-1)!;

  // Paid, but the shopper pressed Back and tried again before anything told the server.
  session.status = 'complete';
  const count = fake!.sessions.length;
  const again = await customer.newPage();
  await again.goto(`${STOREFRONT_URL}/${shop.subdomain}/checkout`);
  await fillCheckout(again, 'Omar Paid', '0501230002', 'Cash on pickup');
  await again.getByRole('button', { name: 'Place order' }).click();
  await again.waitForURL(/\/orders\/[0-9A-Fa-f]{32}$/, { timeout: 30_000 });
  await expect(again.getByText('Payment received.')).toBeVisible({ timeout: 20_000 });
  await shot(again, 'shopper-paid');
  expect(fake!.sessions).toHaveLength(count);

  await page.getByRole('link', { name: 'Complete payment' }).click();
  await page.waitForURL(/\/orders\/[0-9A-Fa-f]{32}/, { timeout: 30_000 });
  await expect(page.getByText('Payment received.')).toBeVisible({ timeout: 20_000 });
  const placed = await orders('Omar Paid');
  expect(placed).toHaveLength(1);
  expect(placed[0].paymentStatus).toBe('paid');
  await customer.close();
});
