import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL, API_URL, STOREFRONT_URL } from '../urls';
import { seedShopOnce, type SeedState } from '../seed';

// The theme builder in a real browser: one panel with two lists (Sections and Design), a preview that
// opens the same panels when it is tapped, search, the menu editor, templates and earlier versions that
// are looked at before anything changes, and all of it by touch on a phone. What each single setting
// does to the shop is theme-settings.spec.ts. Its own throwaway shop with a published theme.
test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

let seed: SeedState;
let themeId = 0;
let csrf: Record<string, string> = {};

test.beforeAll(async () => {
  // seedShop waits out the per-IP signup and verify-email limits (bounded); the
  // hook gets its own timeout, the file-level one is not it.
  test.setTimeout(150_000);
  // Its own shop: the shared fixture's admin password is changed by password-reset.spec.ts.
  seed = await seedShopOnce('theme-builder');
});

// Signed in once (the API allows ten logins a minute) and the session is shared by every test.
let cookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];
async function loginAdmin(page: Page): Promise<void> {
  if (cookies.length) return page.context().addCookies(cookies);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await page.request.post(`${API_URL}/auth/login`, { data: { email: seed.adminEmail, password: seed.adminPassword } });
    if (res.ok()) {
      csrf = { 'X-CSRF-Token': res.headers()['x-csrf-token'] ?? '' };
      cookies = await page.context().cookies();
      return;
    }
    if (res.status() !== 429) throw new Error(`admin login failed: ${res.status()}`);
    await page.waitForTimeout(62_000);
  }
  throw new Error('admin login stayed throttled');
}

interface DraftSection {
  id: string;
  type: string;
  visible: boolean;
  order: number;
}

async function draftConfig(page: Page): Promise<{ sections: DraftSection[]; header: { settings: Record<string, unknown> } }> {
  const res = await page.request.get(`${API_URL}/themes/${themeId}`);
  expect(res.ok(), `get theme: ${res.status()}`).toBe(true);
  return ((await res.json()) as { config: { sections: DraftSection[]; header: { settings: Record<string, unknown> } } }).config;
}

async function sectionIdOf(page: Page, type: string): Promise<string> {
  const section = (await draftConfig(page)).sections.find((s) => s.type === type);
  if (!section) throw new Error(`no ${type} section`);
  return section.id;
}

// The selected section's outline is drawn inside the preview, exactly over the section (an overlay,
// so it never moves the layout), with the section's name in the chip.
async function expectOutlineAround(page: Page, sectionId: string, label: string) {
  const frame = page.frameLocator('iframe');
  const outline = frame.getByTestId('preview-section-outline');
  await expect(outline).toHaveAttribute('data-section-id', sectionId);
  await expect(frame.getByTestId('preview-section-chip')).toHaveText(label);
  // The outline follows the section once a frame, so poll until it has caught up.
  await expect
    .poll(async () => {
      const [o, sec] = await Promise.all([outline.boundingBox(), frame.locator(`[data-requital-section-id="${sectionId}"]`).boundingBox()]);
      if (!o || !sec) return Infinity;
      return Math.max(...(['x', 'y', 'width', 'height'] as const).map((k) => Math.abs(o[k] - sec[k])));
    }, { message: 'outline sits exactly over the section' })
    .toBeLessThanOrEqual(2);
}

async function openBuilder(page: Page, query = '') {
  await page.goto(`${ADMIN_URL}/theme/${themeId}/builder${query}`);
  await expect(page.getByTestId('save-state')).toBeVisible({ timeout: 90_000 });
  // The preview mounts its storefront; let it finish loading before interacting.
  await expect(page.frameLocator('iframe').locator('header').first()).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(1500);
}

const drillIn = (page: Page) => page.getByTestId('builder-drill-in');
const title = (page: Page) => page.getByTestId('builder-drill-title');
const back = (page: Page) => page.getByRole('button', { name: 'Back to the list' });
const sectionsList = (page: Page) => page.getByTestId('builder-list-sections');
const designList = (page: Page) => page.getByTestId('builder-list-design');
const row = (page: Page, type: string) => sectionsList(page).locator(`[data-section-row="${type}"]`);
const preview = (page: Page) => page.frameLocator('iframe');
const saveState = (page: Page) => page.getByTestId('save-state');

const rowOrder = (page: Page) => sectionsList(page).locator('[data-section-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-section-row')));
const publicHome = async (page: Page) => (await page.request.get(`${API_URL}/public/shops/${seed.subdomain}`)).text();

test('set up: a published Sections theme', async ({ page }) => {
  await loginAdmin(page);
  const created = await page.request.post(`${API_URL}/themes`, { data: { name: 'Builder e2e', fromTemplate: 'atelier' }, headers: csrf });
  expect(created.ok(), `create theme: ${created.status()}`).toBe(true);
  themeId = ((await created.json()) as { id: number }).id;
  // A published Sections theme is what puts the storefront in Sections mode.
  const published = await page.request.post(`${API_URL}/themes/${themeId}/publish`, { data: {}, headers: csrf });
  expect(published.ok(), `publish theme: ${published.status()}`).toBe(true);
});

test('a section opens in the same panel from the list, from a click in the preview and from search', async ({ page }) => {
  await loginAdmin(page);
  await openBuilder(page);
  const textId = await sectionIdOf(page, 'rich_text');

  // 1. From the list.
  await row(page, 'rich_text').getByTestId('section-row').click();
  await expect(title(page)).toHaveText('Text');
  await expect(page).toHaveURL(new RegExp(`node=${textId}`));
  await expectOutlineAround(page, textId, 'Text');
  await back(page).click();
  await expect(drillIn(page)).toHaveCount(0);
  await expect(preview(page).getByTestId('preview-section-outline')).toHaveCount(0);

  // 2. From a click on the section in the preview, away from its words.
  const target = preview(page).locator(`[data-requital-section-id="${textId}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('the text section is not in the preview');
  await target.click({ position: { x: box.width - 12, y: 12 } });
  await expect(title(page)).toHaveText('Text');
  await expectOutlineAround(page, textId, 'Text');
  await back(page).click();

  // A click on the words themselves opens that part.
  await target.locator('[data-requital-editable="true"]').first().click();
  await expect(title(page)).toHaveText('Text');
  await expect(drillIn(page).locator('[data-part] [aria-expanded="true"]')).toHaveCount(1);
  await back(page).click();

  // 3. From the search.
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Find a setting' });
  await expect(search).toBeFocused();
  await search.fill('show the bar');
  await search.press('Enter');
  await expect(title(page)).toHaveText('Announcement bar');
});

test('the outline follows the preview size and right-to-left, and shoppers never get it', async ({ page }) => {
  await loginAdmin(page);
  const textId = await sectionIdOf(page, 'rich_text');
  await openBuilder(page, `?panel=sections&node=${textId}`);
  await expectOutlineAround(page, textId, 'Text');
  for (const device of ['Tablet', 'Phone', 'Computer']) {
    await page.getByRole('group', { name: 'Preview size' }).getByRole('button', { name: device }).click();
    await preview(page).locator(`[data-requital-section-id="${textId}"]`).scrollIntoViewIfNeeded();
    await expectOutlineAround(page, textId, 'Text');
  }

  // Right to left: the chip moves to the start (right) edge of the outline.
  await page.frames().find((f) => f.url().includes('preview'))!.evaluate(() => {
    document.documentElement.dir = 'rtl';
  });
  await expectOutlineAround(page, textId, 'Text');
  await expect
    .poll(async () => {
      const [o, chip] = await Promise.all([preview(page).getByTestId('preview-section-outline').boundingBox(), preview(page).getByTestId('preview-section-chip').boundingBox()]);
      return o && chip ? Math.abs(o.x + o.width - (chip.x + chip.width)) : Infinity;
    }, { message: 'chip at the start (right) edge in RTL' })
    .toBeLessThanOrEqual(2);

  const shopPage = await page.context().newPage();
  await shopPage.goto(`${STOREFRONT_URL}/${seed.subdomain}`);
  await expect(shopPage.locator('header').first()).toBeVisible({ timeout: 120_000 });
  await expect(shopPage.getByTestId('preview-section-outline')).toHaveCount(0);
  await expect(shopPage.locator('[data-requital-section-id]')).toHaveCount(0);
  await shopPage.close();
});

test('the browser back button returns to the list where it was', async ({ page }) => {
  await loginAdmin(page);
  await page.setViewportSize({ width: 1440, height: 420 });
  await openBuilder(page);
  const scroll = () => sectionsList(page).evaluate((el) => el.closest('.overflow-y-auto')!.scrollTop);
  await page.getByTestId('footer-row').scrollIntoViewIfNeeded();
  await expect.poll(scroll).toBeGreaterThan(50);
  const before = await scroll();
  for (const leave of [() => back(page).click(), () => page.goBack()]) {
    await page.getByTestId('footer-row').click();
    await expect(title(page)).toHaveText('Footer');
    await expectOutlineAround(page, '__footer__', 'Footer');
    await leave();
    await expect(drillIn(page)).toHaveCount(0);
    await expect.poll(scroll).toBe(before);
  }
});

test('hide, move, undo and redo a section: the draft is saved by itself and the live shop stays as it was', async ({ page }) => {
  await loginAdmin(page);
  await openBuilder(page);
  const live = await publicHome(page);
  const heroId = await sectionIdOf(page, 'hero');
  const inPreview = preview(page).locator(`[data-requital-section-id="${heroId}"]`);
  await expect(inPreview).toHaveCount(1);

  await row(page, 'hero').getByRole('button', { name: /^Hide / }).click();
  await expect(inPreview).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(inPreview).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(inPreview).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();

  const order = await rowOrder(page);
  const at = order.indexOf('hero');
  await row(page, 'hero').getByRole('button', { name: /^Move / }).focus();
  // dnd-kit measures between keyboard steps: give it a moment after each one.
  for (const key of ['Space', 'ArrowDown', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(300);
  }
  await expect.poll(async () => (await rowOrder(page)).indexOf('hero')).toBe(at + 1);
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
  await page.reload();
  await expect.poll(async () => (await rowOrder(page)).indexOf('hero'), { timeout: 90_000 }).toBe(at + 1);
  expect(await publicHome(page), 'a draft changes nothing for shoppers').toBe(live);

  // Back to what shoppers see, after a question.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Go back to the published version' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click();
  await expect.poll(async () => (await rowOrder(page)).indexOf('hero')).toBe(at);
  await expect(saveState(page)).toHaveText('Published', { timeout: 15_000 });
});

test('the announcement bar can be switched on, moved and published', async ({ page }) => {
  await loginAdmin(page);
  await openBuilder(page);
  await page.getByTestId('announcement-row').click();
  await expect(title(page)).toHaveText('Announcement bar');
  const toggle = (name: string) => drillIn(page).getByRole('switch', { name });
  if ((await toggle('Show the bar').getAttribute('aria-checked')) !== 'true') await toggle('Show the bar').click();
  await toggle('Keep moving').click();
  await drillIn(page).getByRole('slider', { name: 'Speed' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(saveState(page)).toHaveText('Published', { timeout: 20_000 });
  expect((await draftConfig(page)).header.settings.announcementBar).toMatchObject({ enabled: true, scrolling: true, marqueeSpeed: 41, managed: true });
});

test('the menu editor opens from the Design list and a mega menu comes back as it was saved', async ({ page }) => {
  await loginAdmin(page);
  await openBuilder(page, '?panel=design&open=menu');
  await expect(title(page)).toHaveText('Menu links');
  await drillIn(page).getByRole('button', { name: 'Change the menu links' }).click();
  const modal = page.getByRole('dialog', { name: 'Menu' });
  await expect(modal).toBeVisible();

  await modal.getByRole('button', { name: 'Add item' }).click();
  await modal.getByLabel('Label', { exact: true }).fill('Shop');
  await modal.getByRole('button', { name: 'Mega menu', exact: true }).click();
  await modal.getByRole('button', { name: 'Add column' }).click();
  await modal.getByLabel('Column title').fill('Flowers');
  await modal.getByRole('button', { name: 'Add link' }).click();
  await modal.getByLabel('Link label').fill('Sale');
  await modal.getByRole('button', { name: 'Custom URL', exact: true }).click();
  await modal.getByLabel('Custom URL').fill('https://example.com/sale');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(modal.getByText('Mega menu · 1 column')).toBeVisible({ timeout: 15_000 });

  const saved = await page.request.get(`${API_URL}/menu-items`);
  expect(saved.ok()).toBe(true);
  const items = (await saved.json()) as { label: string; type: string; columns: { title: string; links: { label: string; customUrl: string | null }[] }[] }[];
  const shop = items.find((i) => i.label === 'Shop');
  expect(shop?.type).toBe('MEGA');
  expect(shop?.columns[0].title).toBe('Flowers');
  expect(shop?.columns[0].links[0]).toMatchObject({ label: 'Sale', customUrl: 'https://example.com/sale' });

  await modal.getByRole('button', { name: /^Shop/ }).click();
  await expect(modal.getByLabel('Column title')).toHaveValue('Flowers');
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await modal.getByRole('button', { name: 'Close' }).last().click();
  await expect(modal).toHaveCount(0);
  await expect(preview(page).getByText('Shop', { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
});

test('another template is looked at first, keeps the words of the shop, and can be undone', async ({ page }) => {
  await loginAdmin(page);
  const textId = await sectionIdOf(page, 'rich_text');
  await openBuilder(page, `?panel=sections&node=${textId}`);
  const words = `My own words ${seed.runId}`;
  await drillIn(page).locator('[data-part] button').first().click();
  await drillIn(page).getByRole('textbox').first().fill(words);
  await expect(preview(page).getByText(words)).toBeVisible();
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
  await back(page).click();
  const mine = JSON.stringify(await draftConfig(page));

  await page.getByRole('tab', { name: 'Design' }).click();
  for (const answer of ['Keep mine', 'Use this look']) {
    await designList(page).getByRole('button', { name: 'Look at Market' }).click();
    await expect(page.getByText('This is your shop with Market.')).toBeVisible();
    await expect(preview(page).getByText(words)).toHaveCount(1);
    await page.waitForTimeout(1500);
    expect(JSON.stringify(await draftConfig(page)), 'only looking saves nothing').toBe(mine);
    await page.getByRole('button', { name: answer }).click();
    await expect(page.getByText('This is your shop with Market.')).toHaveCount(0);
  }
  await expect.poll(async () => JSON.stringify(await draftConfig(page)) !== mine, { timeout: 15_000 }).toBe(true);
  expect(JSON.stringify(await draftConfig(page))).toContain(words);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => JSON.stringify(await draftConfig(page)), { timeout: 15_000 }).toBe(mine);
});

test('an earlier published version can be looked at and brought back into the draft', async ({ page }) => {
  await loginAdmin(page);
  await openBuilder(page);
  const count = (await rowOrder(page)).length;
  await sectionsList(page).getByRole('button', { name: 'Add section', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add a section' }).getByRole('button', { name: /^Newsletter sign-up/ }).click();
  await back(page).click();
  await expect.poll(async () => (await rowOrder(page)).length).toBe(count + 1);
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(saveState(page)).toHaveText('Published', { timeout: 20_000 });

  await page.getByRole('button', { name: 'Earlier versions' }).click();
  const versions = page.getByRole('dialog', { name: 'Earlier versions' }).getByRole('listitem');
  await expect(versions.first()).toContainText('Live now');
  await versions.nth(1).getByRole('button', { name: 'Look at it' }).click();
  await expect(page.getByText(/^This is the version of /)).toBeVisible();
  await page.getByRole('button', { name: 'Bring it back' }).click();
  await expect.poll(async () => (await rowOrder(page)).length).toBe(count);
  // Brought back into the draft only: shoppers keep the present one until Publish.
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
});

test('on a phone: add, change, move and look at a section by touch', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await loginAdmin(page);
  await openBuilder(page);
  const nav = page.getByRole('navigation', { name: 'Theme builder' });

  // A tap in the preview opens that section with the preview still in view.
  const heroId = await sectionIdOf(page, 'hero');
  await preview(page).locator(`[data-requital-section-id="${heroId}"]`).tap({ position: { x: 8, y: 160 } });
  await expect(title(page)).toBeVisible();
  await expect.poll(async () => (await page.getByTestId('builder-panel').boundingBox())!.y).toBeGreaterThan(250);
  await back(page).tap();

  await nav.getByRole('button', { name: 'Sections' }).tap();
  await sectionsList(page).getByRole('button', { name: 'Add section', exact: true }).tap();
  await page.getByRole('dialog', { name: 'Add a section' }).getByRole('button', { name: /^Text/ }).first().tap();
  await expect(title(page)).toHaveText('Text');
  const words = `By touch ${seed.runId}`;
  const part = drillIn(page).locator('[data-part] button').first();
  if ((await part.getAttribute('aria-expanded')) !== 'true') await part.tap();
  await drillIn(page).getByRole('textbox').first().fill(words);
  await expect(preview(page).getByText(words)).toBeInViewport();
  await page.getByRole('button', { name: 'Move section up' }).tap();
  await expect(saveState(page)).toHaveText('Draft saved', { timeout: 15_000 });
  const sorted = (await draftConfig(page)).sections.sort((a, b) => a.order - b.order);
  expect(JSON.stringify(sorted.at(-2))).toContain(words);

  await nav.getByRole('button', { name: 'Preview' }).tap();
  await expect(drillIn(page)).toBeHidden();
  await context.close();
});
