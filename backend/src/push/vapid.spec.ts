import { generateVAPIDKeys } from 'web-push';
import { isPushEndpoint, vapidPublicKey } from './vapid';

describe('web push keys and addresses', () => {
  it('derives the public key from the private one', () => {
    const pair = generateVAPIDKeys();
    expect(vapidPublicKey(pair.privateKey)).toBe(pair.publicKey);
  });

  it('refuses what is not a private key', () => {
    for (const v of [undefined, '', 'nope', 'A'.repeat(43), '_'.repeat(43)]) {
      expect(vapidPublicKey(v)).toBeNull();
    }
  });

  it('accepts only the browsers own push services', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ])
      expect(isPushEndpoint(ok)).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://fcm.googleapis.com.evil.test/x',
      'https://evil.test/fcm.googleapis.com',
      'https://user@web.push.apple.com/x',
      'https://evilpush.apple.com/x',
      'https://169.254.169.254/latest',
      'not a url',
    ])
      expect(isPushEndpoint(bad)).toBe(false);
  });
});
