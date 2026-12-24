import { expect, test } from '@playwright/test';
import { ADMIN, alertsOn, APP, attach, backend, bar, close, find, fresh, inFront, kept, message, page, running, seed, setUp, sh, shot, shown, signIn, start, tapOn, tidy, wait } from './phone';
import { openShop, order, shop, sql } from './people';

// Google's part is faked on the phone itself (see message()): with the app closed, a
// message wakes it the same way. Force stopped apps get nothing on Android, by design.
test.beforeAll(async () => {
  await setUp();
  await openShop();
});
test.afterEach(({}, info) => tidy(info.title, info.status !== info.expectedStatus));

const alert = (id: number, number: number, over: Record<string, string> = {}) => ({
  id: `order-${id}-${Date.now()}`, topic: 'orders', title: `New order #${number}`, body: '1 item, delivery', url: `/orders?orderId=${id}`, tag: `order-${id}`, ttl: '1800', ...over,
});

test('with the app closed and the phone locked it rings, says nothing private, and opens that order', async () => {
  const o = await order(true);
  await alertsOn(true);
  await start();
  await signIn();
  await expect(bar()).toBeVisible();
  await close();
  await sh('locksettings set-disabled false; input keyevent KEYCODE_SLEEP');
  await wait(6000);
  expect(await sh('dumpsys window policy | grep -m1 showing=')).toMatch(/true/i);

  const a = alert(o.id, o.number);
  await message(a);
  await expect.poll(shown, { timeout: 30_000 }).toContain(a.title);
  const record = await shown();
  // The channel with our own loud sound, shown whole on a locked phone, as urgent as a call.
  expect(record).toContain('channel=ring1');
  expect(record).toContain('category=call');
  expect(record).not.toMatch(/Layla|0501112233|Villa 12/);
  expect(await sh(`dumpsys notification | grep -A3 "mId='ring1'"`)).toMatch(/mImportance=4[\s\S]*raw|raw[\s\S]*mImportance=4|android\.resource:\/\/io\.requital\.app/);
  await sh('input keyevent KEYCODE_WAKEUP');
  await shot('20-alert-locked');

  // Google sends again when an answer was lost: still one.
  await message(a);
  await wait(1500);
  expect((await shown()).split(`android.title=String (${a.title})`).length - 1).toBe(1);

  await sh('wm dismiss-keyguard');
  await expect.poll(() => sh('dumpsys window policy | grep -m1 showing=')).toMatch(/false/i);
  await wait(2000);
  await sh('cmd statusbar expand-notifications');
  await tapOn(new RegExp(`^${a.title}$`));
  await expect.poll(inFront, { timeout: 30_000 }).toBe(true);
  await attach();
  await page.waitForURL(`**/orders/${o.id}`, { timeout: 60_000 });
  await expect(page.getByText('Layla Hassan').first()).toBeVisible();
  await shot('21-alert-opened');
  // Read: the phone does not keep it.
  await expect.poll(shown).not.toContain(a.title);
});

test('a marketplace order that still needs its items opens on its own card', async () => {
  const [{ shopId }] = await sql('SELECT shopId FROM outlet WHERE id = ?', [seed.outletId]);
  await sql(`INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'marketplace_channels', 1) ON DUPLICATE KEY UPDATE enabled = 1`, [shopId]);
  await sql(`INSERT INTO channelconnection (shopId, outletId, provider) VALUES (?, ?, 'talabat')`, [shopId, seed.outletId]);
  const [{ id: connection }] = await sql(`SELECT MAX(id) AS id FROM channelconnection WHERE shopId = ?`, [shopId]);
  await sql(
    `INSERT INTO channelorder (shopId, connectionId, outletId, provider, externalOrderId, displayId, state, externalStatus, currency, payloadHash, acceptBy, receivedAt, staffPushedAt)
     VALUES (?, ?, ?, 'talabat', ?, 'T-1042', 'needs_mapping', 'placed', 'AED', REPEAT('a', 64), ?, NOW(3), NOW(3))`,
    [shopId, connection, seed.outletId, `app-${Date.now()}`, new Date(Date.now() + 7 * 60_000)],
  );
  const [{ id }] = await sql(`SELECT MAX(id) AS id FROM channelorder WHERE shopId = ?`, [shopId]);
  await alertsOn(true);
  await start();
  await signIn();
  await expect(bar()).toBeVisible();
  await close();
  await message({ id: `m-${id}`, topic: 'marketplace', title: 'New Talabat order needs you', body: 'Match its items to accept it, 7 min left', url: `/orders/marketplace?order=${id}`, tag: `marketplace-${id}`, ttl: '1800' });
  await expect.poll(shown, { timeout: 30_000 }).toContain('New Talabat order needs you');
  await sh('cmd statusbar expand-notifications');
  await wait(1500);
  await shot('22-alert-marketplace');
  await tapOn(/^New Talabat order needs you$/);
  await attach();
  await page.waitForURL(`**/orders/marketplace?order=${id}`, { timeout: 60_000 });
  await expect(page.locator(`#channel-order-${id}`)).toBeInViewport();
  await shot('23-marketplace-order');
});

test('an open app shows the order itself instead of ringing twice, and signing out stops it for good', async () => {
  await alertsOn(true);
  await start();
  await signIn();
  await expect(bar()).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { heard: unknown[] };
    w.heard = [];
    window.addEventListener('requital:alert', (e) => w.heard.push((e as CustomEvent).detail));
  });
  const o = await order(false);
  await message(alert(o.id, o.number));
  await expect.poll(() => page.evaluate(() => (window as unknown as { heard: unknown[] }).heard)).toEqual([{ url: `/orders?orderId=${o.id}`, topic: 'orders' }]);
  expect(await shown()).not.toContain('New order');

  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByText(/^(Log|Sign) out$/).first().click();
  await expect(page.getByLabel('Email or phone')).toBeVisible();
  expect(await kept('requital_alerts')).toContain('name="on" value="false"');
  await close();
  await message(alert(o.id, o.number, { id: 'after-sign-out' }));
  await wait(4000);
  expect(await shown()).not.toContain('New order');
});

test('says that Requital is still setting alerts up, and shows the way out when the phone blocks them', async () => {
  await fresh();
  await signIn();
  await expect(bar()).toBeVisible();
  await page.goto(`${ADMIN}/settings/notifications`);
  await expect(page.getByText('Requital is still setting this up', { exact: false })).toBeVisible();
  await shot('24-alerts-not-set-up');

  // With a (made up) project. The answer to the phone's question is always no here, so
  // nothing is ever registered with Google.
  const google = { project_info: { project_id: 'fake-project', project_number: '100000000001' }, client: [{ client_info: { mobilesdk_app_id: '1:100000000001:android:0123456789abcdef', android_client_info: { package_name: APP } }, api_key: [{ current_key: 'AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-FAKE-FAK' }] }] };
  const { generateKeyPairSync } = await import('crypto');
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  backend('start', `FIREBASE_ANDROID_CONFIG=${JSON.stringify(google)}`, `FIREBASE_SERVICE_ACCOUNT=${JSON.stringify({ type: 'service_account', project_id: 'fake-project', client_email: 'fake@fake-project.iam.gserviceaccount.com', private_key: key })}`);
  try {
    await page.goto(`${ADMIN}/`);
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await wait(1500);
    await shot('25-alerts-question');
    await tapOn(/permission_deny_button|^Don.t allow$/i);
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await tapOn(/permission_deny|^Don.t allow$/i);
    await expect(page.getByText('This phone blocks new order alerts')).toBeVisible();
    await shot('26-alerts-blocked');
    await page.goto(`${ADMIN}/settings/notifications`);
    await expect(page.getByRole('button', { name: "Open the phone's settings" })).toBeVisible();
    await shot('27-alerts-blocked-steps');
    await page.getByRole('button', { name: "Open the phone's settings" }).click();
    await expect.poll(inFront).toBe(false);
    await wait(1500);
    expect(await find(/notifications/i)).not.toBeNull();
    await shot('28-phone-settings');
  } finally {
    backend('start');
  }
  expect(await running()).not.toBe('');
  expect((await shop<{ id: number }[]>('/outlets')).length).toBeGreaterThan(0);
});
