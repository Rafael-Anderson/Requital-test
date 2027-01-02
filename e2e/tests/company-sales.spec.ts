import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL } from '../urls';
import { seedShopOnce, type SeedState } from '../seed';
import { localDb } from '../phone-seed';

// One sale to a company from the first word to the last payment, clicked through on a
// computer and on a phone. The rules behind it are in the backend's company-sales.e2e-spec;
// this proves the screens lead to them.
let shop: SeedState;
const ONE = Date.now() % 100_000;

test.beforeAll(async () => {
  test.setTimeout(150_000);
  shop = await seedShopOnce('plain');
  const db = await localDb();
  await db.query(
    `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) SELECT shopId, 'company_sales', 1 FROM outlet WHERE id = ?
     ON DUPLICATE KEY UPDATE enabled = 1`,
    [shop.outletId],
  );
  await db.end();
});

// The other files share this shop: they find it without Company sales.
test.afterAll(async () => {
  const db = await localDb();
  await db.query(`DELETE f FROM shopfeatureoverride f JOIN outlet o ON o.shopId = f.shopId WHERE o.id = ? AND f.featureKey = 'company_sales'`, [shop.outletId]);
  await db.end();
});

let shots = 0;
async function look(page: Page, name: string) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  const dir = process.env.COMPANY_SHOTS;
  if (dir) await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
  if (dir) await page.waitForTimeout(500);
  if (dir) await page.screenshot({ path: `${dir}/${page.viewportSize()!.width}-${String(++shots).padStart(2, '0')}-${name}.png` });
}

// One sign-in for the whole file: a page may be given newer cookies, and the next one goes on with those.
let cookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];
test.afterEach(async ({ context }) => {
  cookies = await context.cookies(ADMIN_URL);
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

for (const [device, viewport] of [
  ['a computer', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const)
  test(`quote, yes, order, invoice and payment on ${device}`, async ({ page, browser }) => {
    test.setTimeout(150_000);
    page.setDefaultTimeout(12_000);
    await page.setViewportSize(viewport);
    await signIn(page);
    const visible = (name: string | RegExp) => page.getByRole('button', { name }).filter({ visible: true }).first();
    const dialog = page.getByRole('dialog');
    const HOTEL = `Hotel ${ONE} ${viewport.width}`;
    const item = async (name: string, quantity: string, price: string) => {
      await visible('Type an item').click();
      await page.getByLabel('Item', { exact: true }).last().fill(name);
      await page.getByLabel('Quantity').last().fill(quantity);
      await page.getByLabel('Price each').last().fill(price);
    };

    // Somebody new, and an empty quote for them.
    await page.goto(`${ADMIN_URL}/orders/company/quotes/new`);
    await visible('Somebody new').click();
    await dialog.getByLabel('Name', { exact: true }).fill(HOTEL);
    await dialog.getByLabel('Phone').fill('0501112233');
    await look(page, 'somebody-new');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByLabel('Company or person')).toHaveValue(HOTEL);
    await visible('Write the quote').click();

    await expect(page).toHaveURL(/\/quotes\/\d+\/edit$/);
    await page.getByLabel('Title the customer reads').fill('Lobby flowers');
    await item('Lobby arrangement', '2', '400');
    await item('Flowers for the desk', '1', '100');
    await visible(/^Words/).last();
    await page.getByRole('button', { name: /^Words/ }).last().click();
    await page.getByLabel(/^An extra/).check();
    await page.getByRole('button', { name: 'They pick it up' }).or(page.getByRole('radio', { name: 'They pick it up' })).first().click();
    await expect(page.getByText('800.00').filter({ visible: true }).first()).toBeVisible();
    await look(page, 'write');
    await visible(/^Save and send/).click();

    // The shop shares the link itself, and the customer opens it on another device.
    await dialog.getByText('I share the link').click();
    await look(page, 'send');
    await dialog.getByRole('button', { name: 'Open the link' }).click();
    await expect(visible('They said yes')).toBeVisible();
    await look(page, 'sent');
    const quoteUrl = page.url().split('?')[0];
    const href = await page.getByRole('link', { name: 'WhatsApp' }).first().getAttribute('href');
    const link = decodeURIComponent(href!).match(/https?:\/\/\S+\/quote\/\S+/)![0];
    const theirs = await browser.newContext({ viewport });
    const paper = await theirs.newPage();
    await paper.goto(`http://localhost:3002/${shop.subdomain}/quote/${link.split('/quote/')[1]}`);
    const refuse = paper.getByRole('button', { name: /Decline non/ });
    if (await refuse.isVisible({ timeout: 3000 }).catch(() => false)) await refuse.click();
    await paper.getByLabel(/Flowers for the desk/).check();
    await paper.getByLabel('Your full name').fill('Lina Al Suwaidi');
    await look(paper, 'customer');
    await paper.getByRole('button', { name: /Accept for/ }).click();
    await expect(paper.getByTestId('quote-signed')).toBeVisible();
    await theirs.close();

    // The yes made one normal order, with the extra on it.
    await page.goto(quoteUrl);
    await expect(page.getByText('900.00').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Open order #/ }).filter({ visible: true }).first()).toBeVisible();
    await look(page, 'accepted');

    await page.getByRole('link', { name: HOTEL }).first().click();
    await expect(page).toHaveURL(/\/companies\/\d+$/);
    const company = page.url().split('/').pop();
    await look(page, 'company');
    await page.goto(`${ADMIN_URL}/orders/company/invoices/new?company=${company}`);
    await page.getByLabel(/^Order #/).check();
    await expect(page.getByText('900.00').filter({ visible: true }).first()).toBeVisible();
    await look(page, 'new-invoice');
    await visible('Make the invoice').click();
    await expect(visible('They paid')).toBeVisible();

    await visible('They paid').click();
    await expect(dialog.getByLabel(/^Amount/)).toHaveValue('900');
    await dialog.getByLabel(/^Amount/).fill('500');
    await look(page, 'paid');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('400.00').filter({ visible: true }).first()).toBeVisible();
    await look(page, 'part-paid');

    // Part of it goes back with a credit note.
    await visible('More actions').click();
    await page.getByRole('menuitem', { name: 'Make a credit note' }).click();
    await look(page, 'credit');
    await dialog.getByText('Some pieces').click();
    await dialog.getByLabel(/^Lobby arrangement/).fill('1');
    await dialog.getByLabel('Why').fill('One came late');
    await dialog.getByRole('button', { name: 'Make the credit note' }).click();
    await expect(page.getByText('One came late').filter({ visible: true }).first()).toBeVisible();

    // The same flowers every week: written once, and each one confirmed.
    await page.goto(`${ADMIN_URL}/orders/company/repeating/new?company=${company}`);
    await page.getByLabel('Name of this order').fill(`Lobby ${HOTEL}`);
    for (const day of ['Monday', 'Friday']) {
      const box = page.getByLabel(day, { exact: true });
      if (!(await box.isChecked())) await page.locator('label', { hasText: day }).click();
    }
    await item('Lobby arrangement', '1', '400');
    await page.getByRole('button', { name: 'They pick it up' }).or(page.getByRole('radio', { name: 'They pick it up' })).first().click();
    await look(page, 'repeating');
    await visible('Save').click();
    await expect(page).toHaveURL(/\/repeating$/);
    const waiting = page.getByRole('listitem').filter({ hasText: `Lobby ${HOTEL}` }).filter({ has: page.getByRole('button', { name: 'Confirm' }) }).first();
    await waiting.getByRole('button', { name: 'Look' }).click();
    await expect(dialog.getByText('A change here is for this day only.')).toBeVisible();
    await look(page, 'one-day');
    await dialog.getByRole('button', { name: 'Confirm and make the order' }).click();
    await expect(page.getByRole('link', { name: /^Order #/ }).first()).toBeVisible();
    await look(page, 'confirmed');
  });

test('a shop without Company sales sees none of it', async ({ page }) => {
  const db = await localDb();
  await db.query(`UPDATE shopfeatureoverride f JOIN outlet o ON o.shopId = f.shopId SET f.enabled = 0 WHERE o.id = ? AND f.featureKey = 'company_sales'`, [shop.outletId]);
  await db.end();
  await signIn(page);
  await page.goto(`${ADMIN_URL}/orders`);
  await expect(page.getByRole('heading', { name: 'Orders' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Company sales/ })).toHaveCount(0);
  await page.goto(`${ADMIN_URL}/orders/company`);
  await expect(page.getByRole('link', { name: 'New quote' })).toHaveCount(0);
});
