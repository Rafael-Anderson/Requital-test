import { expect, test } from '@playwright/test';
import { ADMIN, adb, APP, bar, find, fresh, inFront, page, seed, setUp, sh, shot, signIn, start, tapOn, takePicture, tidy, wait } from './phone';
import { openShop, person, ROLES } from './people';

test.beforeAll(async () => {
  await setUp();
  await openShop();
});
test.afterEach(({}, info) => tidy(info.title, info.status !== info.expectedStatus));

test.describe('the first screen of each role', () => {
  for (const role of ['owner', ...ROLES] as const) {
    test(role, async () => {
      const who = role === 'owner' ? undefined : await person(role);
      await fresh();
      await signIn(who);
      await expect(bar()).toBeVisible({ timeout: 60_000 });
      expect(new URL(page.url()).pathname).toBe(role === 'rider' ? '/deliveries' : '/');
      await expect(page.getByRole('heading', { name: /not allowed|no access|went wrong|not found/i })).toHaveCount(0);
      await wait(2000);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(wide).toBeLessThanOrEqual(0);
      await shot(`50-first-${role}`);
    });
  }
});

test('a product photo comes straight from the camera, made small before it is sent', async () => {
  await sh(`pm grant ${APP} android.permission.CAMERA`);
  await fresh();
  await sh(`pm grant ${APP} android.permission.CAMERA`);
  await signIn();
  await expect(bar()).toBeVisible();
  await page.goto(`${ADMIN}/products/new`);
  const take = page.getByRole('button', { name: 'Take photo' }).first();
  await take.scrollIntoViewIfNeeded();
  await expect(take).toBeVisible();
  await shot('60-product-photo');
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /upload/.test(r.url()), { timeout: 90_000 });
  await take.click();
  await takePicture();
  expect((await sent).url()).toContain(':3000/');
  expect((await (await sent).response())!.status()).toBeLessThan(300);
  await wait(1500);
  await shot('61-product-photo-taken');
});

test('the camera reads a barcode and finds the product', async () => {
  await fresh();
  await sh(`pm grant ${APP} android.permission.CAMERA`);
  await signIn();
  await expect(bar()).toBeVisible();
  await page.goto(`${ADMIN}/products`);
  const scan = page.getByRole('button', { name: 'Find a product by its barcode' });
  await scan.click();
  // The phone's own camera, looking at the emulator's test picture.
  await expect(page.getByText('Hold the barcode inside the frame')).toBeVisible({ timeout: 40_000 });
  await shot('62-scan');
  await page.getByRole('button', { name: 'Close the camera' }).click();

  // There is no barcode in front of a virtual phone, so the camera is given a drawn one.
  await page.evaluate(() => {
    const digits = '6281100012345';
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(digits[i]) * (i % 2 ? 3 : 1);
    const code = digits.slice(0, 12) + ((10 - (sum % 10)) % 10);
    (window as unknown as { code: string }).code = code;
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const G = L.map((l) => [...l].reverse().map((b) => (b === '1' ? '0' : '1')).join(''));
    const R = L.map((l) => [...l].map((b) => (b === '1' ? '0' : '1')).join(''));
    const side = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][Number(code[0])];
    const bars = '101' + [...side].map((s, i) => (s === 'L' ? L : G)[Number(code[i + 1])]).join('') + '01010' + [...code.slice(7)].map((d) => R[Number(d)]).join('') + '101';
    const c = document.createElement('canvas');
    c.width = 720;
    c.height = 1280;
    const draw = () => {
      const x = c.getContext('2d')!;
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 720, 1280);
      x.fillStyle = '#000';
      [...bars].forEach((b, i) => b === '1' && x.fillRect(122 + i * 5, 540, 5, 200));
    };
    setInterval(draw, 100);
    draw();
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(15);
  });
  await scan.click();
  const code = await page.evaluate(() => (window as unknown as { code: string }).code);
  await expect(page.getByPlaceholder(/search/i).first()).toHaveValue(code, { timeout: 40_000 });
});

test('fingerprint: off by default, turned on in the settings, asked at the next start, with the password as the way round', async () => {
  test.setTimeout(480_000);
  await fresh();
  await signIn();
  await expect(bar()).toBeVisible();
  await page.goto(`${ADMIN}/settings/security`);
  const row = page.getByRole('switch', { name: 'Fingerprint or face to open the app' });
  await expect(row).toBeDisabled();
  await expect(row).not.toBeChecked();
  await row.scrollIntoViewIfNeeded();
  await shot('70-lock-none-set-up');

  // Set one up on the phone: a PIN first, then the finger.
  const touch = async () => { adb('emu', 'finger', 'touch', '1'); await wait(900); adb('emu', 'finger', 'remove'); await wait(900); };
  await sh('locksettings set-pin 1111');
  try {
    await sh('am start -a android.settings.FINGERPRINT_ENROLL');
    await expect.poll(() => find(/pin/i), { timeout: 40_000 }).not.toBeNull();
    await wait(1000);
    await sh('input text 1111; input keyevent KEYCODE_ENTER');
    await wait(2000);
    for (const end = Date.now() + 150_000; Date.now() < end; ) {
      const next = await find(/^(more|i agree|agree|next|start|continue)$/i);
      if (next) await sh(`input tap ${Math.round(next.x)} ${Math.round(next.y)}`);
      else await touch();
      await wait(700);
      if (await find(/^done$/i)) break;
    }
    await shot('71-finger-set-up');
    await tapOn(/^done$/i);
    await sh('am start -n io.requital.app/.MainActivity');
    await expect.poll(inFront).toBe(true);
    await expect(row).toBeEnabled({ timeout: 40_000 });
    await row.click();
    await wait(2000);
    await touch();
    await expect(row).toBeChecked();
    await shot('72-lock-on');

    await start();
    let lock = page.getByRole('dialog', { name: 'Requital is locked' });
    await expect(lock).toBeVisible({ timeout: 60_000 });
    await wait(1500);
    await shot('73-lock-question');
    await tapOn(/use password/i);
    await page.getByLabel('Your Requital password').fill('not the password');
    await page.getByLabel('Your Requital password').press('Enter');
    await expect(lock.getByRole('alert')).toBeVisible();
    await page.getByLabel('Your Requital password').fill(seed.adminPassword);
    await shot('74-lock-password');
    await page.getByLabel('Your Requital password').press('Enter');
    await expect(lock).toHaveCount(0);

    await start();
    lock = page.getByRole('dialog', { name: 'Requital is locked' });
    await expect(lock).toBeVisible({ timeout: 60_000 });
    await wait(1500);
    await touch();
    await expect(lock).toHaveCount(0);
  } finally {
    await sh('locksettings clear --old 1111');
  }
});
