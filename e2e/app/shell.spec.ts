import { execFileSync } from 'child_process';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { _android, expect, test, type AndroidDevice, type Page } from '@playwright/test';
import { api, type AdminSession } from '../seed';
import { readSeedState } from '../state';

const APP = 'io.requital.app';
const ADMIN = 'http://10.0.2.2:3001'; // this machine, seen from the emulator
const TOKEN = 'req-staff-rt';
const SHOTS = join(__dirname, '..', 'test-results', 'app-shots');

const seed = readSeedState();
let phone: AndroidDevice;
let page: Page;

const sh = async (command: string) => (await phone.shell(command)).toString().trim();
const back = () => sh('input keyevent KEYCODE_BACK');
const shot = async (name: string) => {
  await new Promise((r) => setTimeout(r, 2500));
  await phone.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const backend = (...args: string[]) => execFileSync('bash', [join(__dirname, 'backend.sh'), ...args], { stdio: 'inherit' });
const airplane = (on: boolean) => sh(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`);
const inFront = async () => (await sh('dumpsys activity activities | grep -m1 topResumedActivity')).includes(APP);
// What the app keeps on the phone, as only the app itself can read it.
const vault = () => sh(`run-as ${APP} cat shared_prefs/requital_vault.xml`).catch(() => '');
const cookieFile = () => sh(`run-as ${APP} sh -c 'cat app_webview/Default/Cookies* 2>/dev/null | grep -ac ${TOKEN}'`);

async function attach(): Promise<Page> {
  const view = await phone.webView({ pkg: APP }, { timeout: 60_000 });
  page = await view.page();
  return page;
}
async function start(command = `am start -W -n ${APP}/.MainActivity`) {
  await sh(`am force-stop ${APP}`);
  await sh(command);
  return attach();
}
async function signIn() {
  if (!page.url().startsWith(ADMIN)) await page.waitForURL(`${ADMIN}/**`, { timeout: 60_000 });
  await expect(page.getByLabel('Email or phone').or(page.getByRole('navigation', { name: 'Main' }))).toBeVisible({ timeout: 60_000 });
  if (!(await page.getByLabel('Email or phone').isVisible())) return;
  await page.getByLabel('Email or phone').fill(seed.adminEmail);
  await page.getByLabel('Password').fill(seed.adminPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
// Android's web view has no browser contexts, so page.context().cookies() does not work.
async function cookies(): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { cookies: all } = (await cdp.send('Network.getCookies', { urls: ['http://10.0.2.2:3000/', 'http://10.0.2.2:3000/auth/refresh'] })) as { cookies: { name: string }[] };
  await cdp.detach();
  return all.map((c) => c.name);
}
const bar = () => page.getByRole('navigation', { name: 'Main' });
const orderTitle = () => page.getByText(seed.customerName).first();

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  [phone] = await _android.devices();
  phone.setDefaultTimeout(60_000);
  await sh('settings put secure show_ime_with_hard_keyboard 1');
  await airplane(false);
  await sh('cmd uimode night no');
});
test.beforeEach(async () => {
  await start();
});
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await shot(`FAILED-${info.title.replace(/\W+/g, '-').slice(0, 60)}`).catch(() => undefined);
  await airplane(false);
  await sh('cmd uimode night no');
});

test('opens to the login, and the keyboard never covers what is typed', async () => {
  await expect(page.getByLabel('Email or phone')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Create one' })).toHaveCount(0);
  await shot('01-login');
  const full = await page.evaluate(() => innerHeight);
  const box = (await page.getByLabel('Password').boundingBox())!;
  const ratio = await page.evaluate(() => devicePixelRatio);
  // The page starts under the clock: ask Android where it put the web view.
  const screen = await sh('uiautomator dump /sdcard/screen.xml >/dev/null; cat /sdcard/screen.xml');
  const top = Number(/class="android.webkit.WebView"[^>]*bounds="\[\d+,(\d+)\]/.exec(screen)![1]);
  await sh(`input tap ${Math.round((box.x + box.width / 2) * ratio)} ${Math.round((box.y + box.height / 2) * ratio + top)}`);
  await expect.poll(() => sh('dumpsys input_method | grep -o "mInputShown=[a-z]*"')).toContain('mInputShown=true');
  await expect.poll(() => page.evaluate(() => (visualViewport?.height ?? innerHeight))).toBeLessThan(full - 100);
  await expect.poll(() => page.evaluate(() => document.activeElement!.getBoundingClientRect().bottom <= visualViewport!.height + visualViewport!.offsetTop)).toBe(true);
  await shot('02-keyboard');
});

test('stays signed in, with the long-lived token only in the secure storage', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  await shot('03-home');
  await expect.poll(cookies).not.toContain(TOKEN);
  expect(await vault()).toMatch(/name="session">[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+</);

  // The phone was off for a day: the short-lived cookie is gone, only the vault is left.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.deleteCookies', { name: 'req-staff-at', domain: '10.0.2.2', path: '/' });
  await start();
  await expect(bar()).toBeVisible({ timeout: 60_000 });
  expect(page.url()).toBe(`${ADMIN}/`);
  await expect.poll(cookies).not.toContain(TOKEN);
  await new Promise((r) => setTimeout(r, 35_000)); // the browser writes its cookie file every 30 seconds
  expect(await cookieFile()).toBe('0');
});

test('the back button closes, goes back, and leaves from home', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  await bar().getByRole('link', { name: 'Orders' }).click();
  await page.waitForURL('**/orders');
  await page.goto(`${ADMIN}/orders/${seed.seededOrderId}`);
  await expect(orderTitle()).toBeVisible();
  await back();
  await page.waitForURL('**/orders');
  await expect(bar()).toBeVisible();
  await shot('04-orders');
  await back();
  await page.waitForURL(`${ADMIN}/`);
  await expect(bar()).toBeVisible();

  await page.getByRole('button', { name: 'Your account' }).click();
  const open = page.locator('[role="dialog"],[role="menu"]').first();
  await expect(open).toBeVisible();
  await shot('05-menu');
  await back();
  await expect(open).toHaveCount(0);
  expect(page.url()).toBe(`${ADMIN}/`);

  expect(await inFront()).toBe(true);
  await back();
  await expect.poll(inFront).toBe(false);
});

test('a link opens the right order: app open, app closed, and signed out', async () => {
  const link = `am start -W -a android.intent.action.VIEW -d requital://orders/${seed.seededOrderId}`;
  await signIn();
  await expect(bar()).toBeVisible();
  await sh(link);
  await page.waitForURL(`**/orders/${seed.seededOrderId}`);
  await expect(orderTitle()).toBeVisible();
  await shot('06-order');

  await start(link);
  await page.waitForURL(`**/orders/${seed.seededOrderId}`, { timeout: 60_000 });
  await expect(orderTitle()).toBeVisible();

  await sh(`am force-stop ${APP}`);
  await sh(`pm clear ${APP}`);
  await start(link);
  await signIn();
  await page.waitForURL(`**/orders/${seed.seededOrderId}`, { timeout: 60_000 });
  await expect(orderTitle()).toBeVisible();
});

test('follows the phone into dark mode, start screen and pages', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  const dark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));
  expect(await dark()).toBe(false);
  await sh('cmd uimode night yes');
  await expect.poll(dark).toBe(true);
  await shot('07-dark');
  // Opened again while the phone is dark: dark from the first page on.
  await start();
  await expect(bar()).toBeVisible({ timeout: 60_000 });
  expect(await dark()).toBe(true);
  await sh('cmd uimode night no');
  await expect.poll(dark).toBe(false);
});

test('losing the connection shows a clear screen and recovers by itself', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  await airplane(true);
  await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible({ timeout: 40_000 });
  await shot('08-offline');
  await page.getByRole('button', { name: 'Keep reading this page' }).click();
  await expect(page.getByText('What you see may be out of date')).toBeVisible();
  await shot('09-offline-reading');
  await airplane(false);
  await expect(page.getByText('What you see may be out of date')).toHaveCount(0, { timeout: 60_000 });
  await expect(bar()).toBeVisible();

  // Opened without a connection: the app's own screen, then the shop, still signed in.
  await airplane(true);
  await start();
  await expect(page.locator('#title')).toHaveText('No connection', { timeout: 40_000 });
  await shot('10-start-offline');
  await airplane(false);
  await page.waitForURL(`${ADMIN}/`, { timeout: 90_000 });
  await expect(bar()).toBeVisible({ timeout: 60_000 });
});

test('a server that is down signs nobody out', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  backend('stop');
  try {
    await expect(page.getByRole('heading', { name: /No connection|not answering/ })).toBeVisible({ timeout: 60_000 });
    await shot('11-server-down');
  } finally {
    backend('start');
  }
  await expect(page.getByRole('heading', { name: /No connection|not answering/ })).toHaveCount(0, { timeout: 60_000 });
  await expect(bar()).toBeVisible();
});

test('a version that is too old asks for the update', async () => {
  backend('start', 'APP_MIN_VERSION_ANDROID=9.0.0', `APP_STORE_URL_ANDROID=https://play.google.com/store/apps/details?id=${APP}`);
  try {
    await start();
    await expect(page.locator('#title')).toHaveText('Update Requital', { timeout: 60_000 });
    await expect(page.locator('#action')).toHaveText('Update now');
    await shot('12-update');
  } finally {
    backend('start');
  }
});

test('signing out leaves nothing on the phone and ends the session on the server', async () => {
  await signIn();
  await expect(bar()).toBeVisible();
  const res = await fetch('http://localhost:3000/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: seed.adminEmail, password: seed.adminPassword }),
  });
  const session: AdminSession = { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrfToken: res.headers.get('x-csrf-token') ?? '' };
  const sessions = async () => (await api<unknown[]>('/auth/sessions', {}, session)).length;
  const before = await sessions();

  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByText(/^(Log|Sign) out$/).first().click();
  await expect(page.getByLabel('Email or phone')).toBeVisible();
  expect(await sessions()).toBe(before - 1);
  expect(await vault()).not.toContain('name="session"');
  expect(await cookies()).not.toContain('req-staff-at');
  await start();
  await expect(page.getByLabel('Email or phone')).toBeVisible({ timeout: 60_000 });
});
