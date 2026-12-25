import { expect, test } from '@playwright/test';
import { ADMIN, adb, APP, bar, fresh, kept, page, setUp, sh, shot, signal, signIn, start, tapOn, takePicture, tidy, wait } from './phone';
import { offer, openShop, person, shop, sql, stateOf } from './people';

// A rider's whole day, with and without a signal.
test.describe.configure({ timeout: 300_000 });
test.beforeAll(async () => {
  await setUp();
  await openShop();
});
test.beforeEach(async () => {
  await fresh();
  await signIn(await person('rider'));
  await page.waitForURL('**/deliveries', { timeout: 60_000 });
  await online();
});
test.afterEach(({}, info) => tidy(info.title, info.status !== info.expectedStatus));

async function online() {
  await expect(page.getByText(/Waiting for new orders|You are offline/)).toBeVisible({ timeout: 60_000 });
  const go = page.getByRole('button', { name: 'Go online' });
  if (await go.isVisible()) await go.click();
  await expect(page.getByText('Waiting for new orders')).toBeVisible();
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const offered = () => page.getByRole('dialog', { name: /^New order/ });
// Only this order's rider: one that failed before may have left another on the road.
const moving = async (order: number) =>
  (await shop<{ name: string; place: { lat: number; lng: number } | null; orders: { orderId: number }[] }[]>('/order-offers/on-the-way')).filter((r) => r.orders.some((o) => o.orderId === order));
// Not its notification: Android shows that only to somebody who allowed notifications.
const tracking = () => sh(`dumpsys activity services ${APP} | grep -A40 TrackService || true`);
async function accept() {
  await expect(offered()).toBeVisible({ timeout: 60_000 });
  await button('Accept').click();
}
const picture = async (name?: string) => {
  await button('Take delivery photo').click();
  await takePicture(name);
  await expect(button('Photo saved. Take it again')).toBeVisible({ timeout: 60_000 });
};

test('offer, pick up, photo and cash with a signal; the shop sees the rider only while it lasts', async () => {
  adb('emu', 'geo', 'fix', '55.1393', '25.0772');
  const o = await offer(true);
  await expect(offered()).toBeVisible({ timeout: 60_000 });
  await shot('30-offer');
  await accept();
  await expect(button('I have picked it up')).toBeVisible();
  await shot('31-accepted');
  await button('I have picked it up').click();

  // Why, before the phone's own question.
  await expect(page.getByText('Show your shop where you are?')).toBeVisible();
  expect(await moving(o.id)).toMatchObject([{ place: null }]);
  await shot('32-location-why');
  await button('Share my location').click();
  await wait(1500);
  await shot('33-location-question');
  await tapOn(/permission_allow_foreground_only_button|^While using the app$/i);
  await expect(page.getByText('Your shop sees where you are until this delivery ends')).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => { adb('emu', 'geo', 'fix', '55.1393', '25.0772'); return (await moving(o.id))[0]?.place?.lat ?? 0; }, { timeout: 90_000, intervals: [3000] }).toBeCloseTo(25.0772, 2);
  await shot('34-on-the-way');
  // Also with the phone in a pocket.
  await sh('input keyevent KEYCODE_HOME');
  await expect.poll(async () => { adb('emu', 'geo', 'fix', '55.1500', '25.0900'); return (await moving(o.id))[0]?.place?.lat ?? 0; }, { timeout: 90_000, intervals: [3000] }).toBeCloseTo(25.09, 2);
  expect(await tracking()).toContain('isForeground=true');
  await sh('am start -n io.requital.app/.MainActivity');

  await button('Mark as delivered').click();
  await expect(page.getByText('Take a delivery photo first')).toBeVisible();
  await picture('35-camera');
  await shot('36-photo-saved');
  await button('Mark as delivered').click();
  await expect(page.getByText('Did you collect the cash?')).toBeVisible();
  await shot('37-cash');
  await button('Yes, all of it').click();
  await expect(page.getByText(`#${o.number} delivered`)).toBeVisible();
  expect(await stateOf(o.id)).toBe('delivered');
  // Over: nothing runs on the phone and nothing is kept at the shop.
  expect(await moving(o.id)).toEqual([]);
  await expect.poll(tracking, { timeout: 30_000 }).not.toContain('TrackService');
  await shot('38-delivered');
});

test('every step without a signal waits, says so, survives a restart and is sent once', async () => {
  const o = await offer(true);
  await expect(offered()).toBeVisible({ timeout: 60_000 });
  await signal(false);
  await button('Accept').click();
  await expect(page.getByText('Not confirmed yet').first()).toBeVisible({ timeout: 40_000 });
  await shot('40-not-confirmed');
  expect(await sql('SELECT status FROM orderoffer WHERE orderId = ? ORDER BY id DESC LIMIT 1', [o.id])).not.toMatchObject([{ status: 'accepted' }]);
  await button('OK').click();
  await expect(page.getByText('Not confirmed yet. Do not go to the shop for it')).toBeVisible();
  await shot('41-waiting-yes');
  await signal(true);
  // Only now is it theirs, and the phone says so.
  await expect(button('Open the delivery')).toBeVisible({ timeout: 60_000 });
  await shot('42-it-is-yours');
  await button('Open the delivery').click();
  await expect(button('I have picked it up')).toBeVisible();

  await signal(false);
  await button('I have picked it up').click();
  await expect(page.getByText('The shop does not have your last step yet', { exact: false })).toBeVisible({ timeout: 40_000 });
  const later = page.getByText('Show your shop where you are?');
  if (await later.isVisible()) await button('Not now').click();
  await picture();
  await button('Mark as delivered').click();
  await button('Yes, all of it').click();
  await expect(page.getByText('Waiting to be sent')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Not sent yet').first()).toBeVisible();
  await shot('43-waiting-to-be-sent');
  expect(await stateOf(o.id)).not.toBe('delivered');

  // The phone was switched off meanwhile, and there is still no signal.
  await start();
  await expect(page.getByText('Not sent yet').first()).toBeVisible({ timeout: 60_000 });
  await signal(true);
  await expect.poll(() => stateOf(o.id), { timeout: 90_000 }).toBe('delivered');
  await expect(page.getByText('Waiting to be sent')).toHaveCount(0, { timeout: 30_000 });
  // Once: one delivery, one photo, the cash one time.
  const stops = await sql('SELECT status, cashCollectedAmount, codExpected FROM deliveryrunstop WHERE orderId = ?', [o.id]);
  expect(stops).toHaveLength(1);
  expect(stops[0].cashCollectedAmount).toBe(stops[0].codExpected);
});

test('opened from closed with no signal: the deliveries as last saved, and the rider carries on', async () => {
  const o = await offer(true);
  await accept();
  await button('I have picked it up').click();
  await button('Not now').click();
  await expect(button('Mark as delivered')).toBeVisible();
  await expect.poll(() => kept('requital_vault'), { timeout: 60_000 }).toContain('name="riderOpens" value="true"');
  const vault = await kept('requital_vault');
  expect(vault).toMatch(/name="rider">[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+</);
  expect(vault).not.toMatch(/Layla|Jumeirah/);

  await signal(false);
  await start();
  await expect(page.getByText(/No connection\. Deliveries as saved/)).toBeVisible({ timeout: 60_000 });
  await shot('47-opened-with-no-signal');
  await page.getByRole('link', { name: new RegExp(`#${o.number}`) }).click();
  await expect(button('Mark as delivered')).toBeVisible();
  await shot('48-saved-delivery');
  await picture();
  await button('Mark as delivered').click();
  await button('Yes, all of it').click();
  await expect(page.getByText('Not sent yet').first()).toBeVisible({ timeout: 40_000 });
  await signal(true);
  await expect.poll(() => stateOf(o.id), { timeout: 90_000 }).toBe('delivered');
  await expect(page.getByText(/as saved/)).toHaveCount(0, { timeout: 30_000 });

  // Signed out: nothing of it is left on the phone.
  await bar().getByRole('link', { name: 'Me' }).click();
  await page.getByText('Sign out').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email or phone')).toBeVisible({ timeout: 60_000 });
  expect(await kept('requital_vault')).not.toContain('rider');
});

test('refusing the location holds nothing up; an order the shop took back is told, not overwritten', async () => {
  const o = await offer(false);
  await accept();
  await button('I have picked it up').click();
  await expect(page.getByText('Show your shop where you are?')).toBeVisible();
  await button('Not now').click();
  await expect(button('Mark as delivered')).toBeVisible();
  await picture();
  await signal(false);
  await button('Mark as delivered').click();
  await expect(page.getByText('Waiting to be sent')).toBeVisible({ timeout: 40_000 });
  await shop(`/orders/${o.id}/status`, 'PATCH', { status: 'cancelled' });
  await signal(true);
  const said = page.getByRole('alertdialog');
  await expect(said).toBeVisible({ timeout: 60_000 });
  await shot('44-order-changed');
  expect(await stateOf(o.id)).toBe('cancelled');
  await button('I have read it').click();
  await expect(said).toHaveCount(0);
  expect(await moving(o.id)).toEqual([]);
});

test('signing out with steps still waiting asks first', async () => {
  await offer(false);
  await accept();
  await expect(button('I have picked it up')).toBeVisible();
  await signal(false);
  await button('I have picked it up').click();
  await expect(page.getByText('The shop does not have your last step yet', { exact: false })).toBeVisible({ timeout: 40_000 });
  // The question about the phone's place waits for a signal.
  await expect(page.getByText('Show your shop where you are?')).toHaveCount(0);
  await button('Back').click();
  await bar().getByRole('link', { name: 'Me' }).click();
  await shot('45-rider-me');
  await page.getByText('Sign out').first().click();
  await expect(page.getByText('Sign out and lose them?')).toBeVisible();
  await shot('46-sign-out-waiting');
  expect(page.url()).toBe(`${ADMIN}/deliveries/me`);
});
