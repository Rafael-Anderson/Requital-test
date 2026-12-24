import { execFileSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { _android, expect, type AndroidDevice, type Page } from '@playwright/test';
import { readSeedState } from '../state';

// The virtual phone, and what a hand can do with it.
export const APP = 'io.requital.app';
// `adb reverse` gives the phone this machine's ports as its own. A page there may use the
// camera like a real https page.
export const ADMIN = 'http://127.0.0.1:3001';
export const TOKEN = 'req-staff-rt';
const SHOTS = join(__dirname, '..', 'test-results', 'app-shots');

export const seed = readSeedState();
export let phone: AndroidDevice;
export let page: Page;

export const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8', timeout: 60_000 });
export const sh = async (command: string) => (await phone.shell(command)).toString().trim();
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const back = () => sh('input keyevent KEYCODE_BACK');
export const shot = async (name: string) => {
  await wait(2500);
  await phone.screenshot({ path: join(SHOTS, `${name}.png`) });
};
export const backend = (...args: string[]) => execFileSync('bash', [join(__dirname, 'backend.sh'), ...args], { stdio: 'inherit' });

// Flight mode does not touch the phone's own address, so that is closed as well: also for
// connections that are open already, as when a real signal goes.
export async function signal(on: boolean) {
  const rule = 'OUTPUT -p tcp -d 127.0.0.1 -m multiport --dports 3000,3001 -j REJECT --reject-with tcp-reset';
  await sh(`while iptables -D ${rule} 2>/dev/null; do true; done`);
  if (!on) await sh(`iptables -I ${rule}`);
  else for (const p of ['tcp:3000', 'tcp:3001']) adb('reverse', p, p);
  await sh(`cmd connectivity airplane-mode ${on ? 'disable' : 'enable'}`);
}

export const inFront = async () => (await sh('dumpsys activity activities | grep -m1 topResumedActivity')).includes(APP);
export const running = () => sh(`pidof ${APP} || true`);
// What the app keeps on the phone, as only the app itself can read it.
export const kept = (file: string) => sh(`run-as ${APP} cat shared_prefs/${file}.xml`).catch(() => '');

export async function setUp() {
  mkdirSync(SHOTS, { recursive: true });
  [phone] = await _android.devices();
  phone.setDefaultTimeout(60_000);
  await sh('settings put secure show_ime_with_hard_keyboard 1');
  await signal(true);
  await sh('cmd uimode night no');
}
export async function tidy(title: string, failed: boolean) {
  if (failed) {
    const name = `FAILED-${title.replace(/\W+/g, '-').slice(0, 60)}`;
    await shot(name).catch(() => undefined);
    const about = await sh(`dumpsys activity services ${APP}; dumpsys location | head -120; iptables -S OUTPUT | head`).catch(String);
    writeFileSync(join(SHOTS, `${name}.txt`), [...said, about].join('\n'));
  }
  await sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; cmd statusbar collapse');
  await signal(true);
  await sh('cmd uimode night no');
}

// For a test that failed: what the page was refused, and what it complained about.
const said: string[] = [];
export async function attach(): Promise<Page> {
  const view = await phone.webView({ pkg: APP }, { timeout: 60_000 });
  page = await view.page();
  page.on('response', (r) => {
    if (r.status() >= 400 || r.url().includes('/rider/location')) said.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`);
  });
  page.on('console', (m) => m.type() === 'error' && said.push(`console: ${m.text().slice(0, 300)}`));
  return page;
}
export async function start(command = `timeout 40 am start -W -n ${APP}/.MainActivity`) {
  await sh(`am force-stop ${APP}`);
  await sh(command);
  return attach();
}
/** The app as on the day it was installed: nobody signed in, nothing allowed. */
export async function fresh() {
  await sh(`pm clear ${APP}`);
  return start();
}
/** The app is not running at all. Not "force stopped": Android then holds back every message, for any app. */
export async function close() {
  await sh('input keyevent KEYCODE_HOME');
  await wait(1500);
  await sh(`kill -9 $(pidof ${APP}) 2>/dev/null; true`);
  await expect.poll(running).toBe('');
}

export const bar = () => page.getByRole('navigation', { name: /^(Main|Rider)$/ });
export async function signIn(who: { login: string; password: string } = { login: seed.adminEmail, password: seed.adminPassword }) {
  if (!page.url().startsWith(ADMIN)) await page.waitForURL(`${ADMIN}/**`, { timeout: 60_000 });
  await expect(page.getByLabel('Email or phone').or(bar())).toBeVisible({ timeout: 60_000 });
  if (!(await page.getByLabel('Email or phone').isVisible())) return;
  await page.getByLabel('Email or phone').fill(who.login);
  await page.getByLabel('Password').fill(who.password);
  // Everybody here signs in from one address, and that is limited to ten a minute.
  for (let i = 0; i < 8; i++) {
    await page.getByRole('button', { name: 'Sign in' }).click();
    const busy = page.getByText('Too many attempts', { exact: false });
    await expect(busy.or(bar())).toBeVisible({ timeout: 60_000 });
    if (!(await busy.isVisible())) return;
    await wait(10_000);
  }
}

// --- the phone's own screens: not a page, so Playwright cannot see them ---
const screen = async () => sh('uiautomator dump /sdcard/screen.xml >/dev/null 2>&1; cat /sdcard/screen.xml').catch(() => '');
/** Where something with this text, description or id is on the screen, or null. */
export async function find(what: RegExp): Promise<{ x: number; y: number } | null> {
  for (const [node] of (await screen()).matchAll(/<node [^>]*>/g)) {
    const said = ['text', 'content-desc', 'resource-id'].map((a) => new RegExp(` ${a}="([^"]*)"`).exec(node)?.[1] ?? '');
    if (!said.some((s) => s && what.test(s))) continue;
    const at = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (at) return { x: (Number(at[1]) + Number(at[3])) / 2, y: (Number(at[2]) + Number(at[4])) / 2 };
  }
  return null;
}
export async function tapOn(what: RegExp, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const at = await find(what);
    if (at) return void (await sh(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`));
    if (Date.now() > end) throw new Error(`${what} is not on the phone's screen`);
    await wait(700);
  }
}

/** Takes a picture with the phone's camera app, after the page opened it. */
export async function takePicture(name?: string) {
  await expect.poll(inFront, { timeout: 30_000 }).toBe(false);
  await wait(3000);
  // The camera app's own first-time questions.
  for (let i = 0; i < 4; i++) {
    const q = await find(/^(while using the app|next|got it|ok|no thanks|deny|don.t allow)$/i);
    if (!q) break;
    await sh(`input tap ${Math.round(q.x)} ${Math.round(q.y)}`);
    await wait(1500);
  }
  if (name) await shot(name);
  await tapOn(/shutter_button|^Shutter$/i);
  await tapOn(/done_button|^(Done|OK)$/i);
  await expect.poll(inFront, { timeout: 30_000 }).toBe(true);
}

/**
 * A message as Google's service on the phone hands it to an app. Nothing leaves this
 * machine: the backend's half (what it sends, and to whom) has its own tests.
 */
export async function message(data: Record<string, string>) {
  const all = { from: '100000000001', 'google.message_id': `0:${Date.now()}%${data.id}`, ...data };
  const extras = Object.entries(all).map(([k, v]) => `--es '${k}' '${v}'`).join(' ');
  // 0x10000000: urgent, like every alert that rings.
  await sh(`am broadcast -f 0x10000000 -a com.google.android.c2dm.intent.RECEIVE -n ${APP}/com.google.firebase.iid.FirebaseInstanceIdReceiver ${extras}`);
}
/** As the app writes it when somebody turns alerts on, without asking Google for an address. */
export async function alertsOn(on: boolean) {
  const xml = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><boolean name="on" value="${on}" /><string name="project">fake-project</string><string name="app">1:100000000001:android:0123456789abcdef</string><string name="key">AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-FAKE-FAK</string><string name="sender">100000000001</string></map>`;
  await sh(`am force-stop ${APP}`);
  await sh(`run-as ${APP} sh -c "mkdir -p shared_prefs; echo '${xml.replace(/"/g, '\\"')}' > shared_prefs/requital_alerts.xml"`);
  if (on) await sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
}
/** What the phone shows for the app right now, as Android lists it. */
export const shown = async () => {
  const all = await sh('dumpsys notification --noredact');
  return all
    .split(/NotificationRecord\(/)
    .slice(1)
    .filter((r) => r.includes(`pkg=${APP}`))
    .join('\n');
};
