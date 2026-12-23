import { createECDH } from 'node:crypto';

const KEY = /^[A-Za-z0-9_-]{43}$/;

// The browser needs the public half to subscribe. It is derived, so one key is
// stored and the two can never disagree. null = not a usable P-256 private key.
export function vapidPublicKey(privateKey: string | undefined): string | null {
  if (!privateKey || !KEY.test(privateKey)) return null;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return ecdh.getPublicKey().toString('base64url');
  } catch {
    return null;
  }
}

// The push services of the browsers we support. The address comes from the
// client, so anything else would let a signed-in user aim our server at a host.
const HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    HOSTS.some((h) => h.test(url.hostname))
  );
}
