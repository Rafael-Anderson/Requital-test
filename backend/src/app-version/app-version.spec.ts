import { AppVersionController } from './app-version.controller';
import { isOlder, storeUrlProblem } from './app-version';

const KEYS = [
  'APP_MIN_VERSION_ANDROID',
  'APP_MIN_VERSION_IOS',
  'APP_STORE_URL_ANDROID',
];

describe('phone app version', () => {
  const app = new AppVersionController();
  afterEach(() => KEYS.forEach((k) => delete process.env[k]));

  it('compares number by number, not as text', () => {
    expect(isOlder('1.9.0', '1.10.0')).toBe(true);
    expect(isOlder('1.10.0', '1.9.9')).toBe(false);
    expect(isOlder('2.0.0', '2.0.0')).toBe(false);
  });

  it('supports everything until a minimum is set', () => {
    expect(app.version('android', '0.0.1')).toEqual({
      supported: true,
      minVersion: null,
      storeUrl: null,
    });
  });

  it('refuses only an older version of the same platform', () => {
    process.env.APP_MIN_VERSION_ANDROID = '1.2.0';
    process.env.APP_STORE_URL_ANDROID =
      'https://play.google.com/store/apps/details?id=io.requital.app';
    expect(app.version('android', '1.1.9')).toEqual({
      supported: false,
      minVersion: '1.2.0',
      storeUrl: process.env.APP_STORE_URL_ANDROID,
    });
    expect(app.version('android', '1.2.0').supported).toBe(true);
    expect(app.version('ios', '1.1.9').supported).toBe(true);
  });

  it('never locks anyone out over a version it cannot read', () => {
    process.env.APP_MIN_VERSION_ANDROID = '9.0.0';
    for (const v of [undefined, '', 'dev', '1', ['1.0.0'] as never]) {
      expect(app.version('android', v).supported).toBe(true);
    }
    expect(app.version('windows', '1.0.0').supported).toBe(true);
  });

  it('accepts only the store itself as the place to update', () => {
    const play = 'play.google.com';
    expect(storeUrlProblem('https://play.google.com/x', play)).toBeNull();
    for (const bad of [
      'http://play.google.com/x',
      'https://play.google.com.evil.example/x',
      'javascript:alert(1)',
      'nothing',
    ]) {
      expect(storeUrlProblem(bad, play)).not.toBeNull();
    }
  });
});
