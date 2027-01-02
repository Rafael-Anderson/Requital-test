// For a cloud container with its own Chromium: same tests, that browser.
//   npx playwright test --config=playwright.local.config.ts --trace off <file>
import base from './playwright.config';
base.use = {
  ...base.use,
  deviceScaleFactor: Number(process.env.SHOT_SCALE) || 1,
  launchOptions: { executablePath: '/opt/pw-browsers/chromium' },
};
if (process.env.SHOT_SCALE) for (const p of base.projects ?? []) p.use = { ...p.use, deviceScaleFactor: Number(process.env.SHOT_SCALE) };
export default base;
