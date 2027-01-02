import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL } from '../urls';
import { seedShopOnce, type SeedState } from '../seed';
import { localDb } from '../phone-seed';

// The books from the first day on, clicked through: start them, write down a cost, read the
// profit, type an entry, lock a day. Which figure belongs where is proved in the backend's
// books*.e2e-spec; this proves the screens lead there.
let shop: SeedState;
test.describe.configure({ mode: 'serial' });

const flag = async (sql: string) => {
  const db = await localDb();
  await db.query(sql, [shop.outletId]);
  await db.end();
};
test.beforeAll(async () => {
  test.setTimeout(150_000);
  shop = await seedShopOnce('plain');
});
// The other files share this shop: they find it without the books.
test.afterAll(() => flag(`DELETE f FROM shopfeatureoverride f JOIN outlet o ON o.shopId = f.shopId WHERE o.id = ? AND f.featureKey = 'books'`));

let shots = 0;
async function look(page: Page, name: string) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  const dir = process.env.MONEY_SHOTS;
  if (!dir) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${dir}/${page.viewportSize()!.width}-${String(++shots).padStart(2, '0')}-${name}.png` });
}

// One sign-in for the whole file: a page may be given newer cookies, and the next one goes on with those.
let cookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];
test.afterEach(async ({ context }) => {
  cookies = await context.cookies(ADMIN_URL);
});
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  if (cookies.length) return page.context().addCookies(cookies);
  await page.context().addCookies(
    shop.session!.cookie.split('; ').map((pair) => {
      const at = pair.indexOf('=');
      return { name: pair.slice(0, at), value: pair.slice(at + 1), domain: 'localhost', path: '/', sameSite: 'Lax' as const };
    }),
  );
});
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true }).first();

test('a shop without the books sees nothing of them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${ADMIN_URL}/more`);
  await expect(page.getByRole('link', { name: /^Orders/ }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator('a[href^="/money"]')).toHaveCount(0);
  await page.goto(`${ADMIN_URL}/money`);
  await expect(page.getByText('not switched on for your shop')).toBeVisible();
});

test('start the books, write down a cost and read the profit on a computer', async ({ page }) => {
  await flag(`INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) SELECT shopId, 'books', 1 FROM outlet WHERE id = ? ON DUPLICATE KEY UPDATE enabled = 1`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ADMIN_URL}/money`);
  const begun = page.getByText('You have', { exact: true });
  await expect(begun.or(button(page, 'Next'))).toBeVisible();
  // A second try of this file finds them started: that happens once in a shop's life.
  if (!(await begun.isVisible())) {
    await look(page, 'first-day');
    await button(page, 'Next').click();
    await page.getByLabel('Money in the bank').fill('20000');
    await page.getByLabel('Money the owner put in').fill('15000');
    await look(page, 'what-you-had');
    await button(page, 'Look at it').click();
    await expect(page.getByText('20,000.00').first()).toBeVisible();
    await look(page, 'check');
    await button(page, 'Start the books').click();
    const sure = page.getByRole('dialog');
    if (await sure.isVisible({ timeout: 2_000 }).catch(() => false)) await sure.getByRole('button').last().click();
  }

  await expect(begun).toBeVisible({ timeout: 30_000 });
  await page.goto(`${ADMIN_URL}/money/costs/new`);
  await page.getByLabel('What for').selectOption({ label: 'Rent' });
  await page.getByLabel('Paid, with VAT').fill('5250');
  await button(page, 'Save the cost').click();
  await expect(page.getByText(/VAT/).filter({ visible: true }).first()).toBeVisible();
  await page.getByLabel('VAT on the receipt').selectOption({ index: 1 });
  await button(page, 'Save the cost').click();
  await expect(page).toHaveURL(/\/money\/costs(\/\d+)?$/);

  // The job puts it in the books a moment later.
  await expect(async () => {
    await page.goto(`${ADMIN_URL}/money/profit`);
    await expect(page.getByText('Rent', { exact: true })).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByText('5,000.00').first()).toBeVisible();
  await look(page, 'profit');
});

test('an accountant types an entry from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ADMIN_URL}/money/settings`);
  await page.getByRole('switch', { name: 'Accountant view' }).click();
  await page.goto(`${ADMIN_URL}/money/entries/new`);
  await page.getByLabel('What is it for').fill('Interest the bank paid us');
  const account = async (i: number, words: string) => {
    await page.getByRole('combobox', { name: 'Account' }).nth(i).fill(words);
    await page.getByRole('option').first().click();
  };
  await account(0, 'Bank');
  await page.getByLabel(/^Debit/).first().fill('40');
  await expect(page.getByRole('status').filter({ hasText: 'missing in credit' })).toBeVisible();
  await account(1, 'Other income');
  await page.getByLabel(/^Credit/).nth(1).fill('30');
  await page.getByLabel(/^Credit/).nth(1).press('Enter');
  // What is missing stands in the new line already.
  await expect(page.getByLabel(/^Credit/).nth(2)).toHaveValue('10');
  await account(2, 'Other income');
  await look(page, 'entry');
  await button(page, 'Save the entry').click();
  await expect(page).toHaveURL(/\/money\/entries$/);
  await expect(page.getByRole('heading', { name: 'Interest the bank paid us' })).toBeVisible();
  await button(page, 'Turn round').click();
  await page.getByRole('dialog').getByLabel('Why').fill('Typed for a test');
  await page.getByRole('dialog').getByRole('button', { name: 'Turn round' }).click();
  await expect(page.getByText(/^Turned round by/)).toBeVisible();
  await page.goto(`${ADMIN_URL}/money/accounts`);
  await expect(page.getByRole('row', { name: /^Together/ })).toBeVisible();
});

test('a cost and a locked day on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${ADMIN_URL}/money/costs/new`);
  await page.getByLabel('What for').selectOption({ label: 'Fuel' });
  await page.getByLabel('Paid, with VAT').fill('105');
  await page.getByLabel('VAT on the receipt').selectOption({ index: 1 });
  await look(page, 'cost');
  await button(page, 'Save the cost').click();
  await expect(page).toHaveURL(/\/money\/costs(\/\d+)?$/);

  await page.goto(`${ADMIN_URL}/money/settings`);
  // The books of this shop start this month: on its first day no day is over yet.
  const day = page.getByLabel('Everything: lock up to');
  const last = await day.getAttribute('max');
  if (last! >= (await day.getAttribute('min'))!) {
    await day.fill(last!);
    await page.getByRole('button', { name: 'Save', exact: true }).last().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Lock' }).click();
    await expect(page.getByText(/^Everything: locked up to/)).toBeVisible();
    await look(page, 'locked');
    await button(page, 'Open all').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open' }).click();
    await expect(page.getByText('Everything: open')).toBeVisible();
  }
});
