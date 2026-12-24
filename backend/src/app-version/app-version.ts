// Versions of the Requital phone app are plain "1.2.3".
export const APP_VERSION_RE = /^\d{1,4}(\.\d{1,4}){2}$/;

export type AppPlatform = 'android' | 'ios';

// True when `version` is older than `min`. Both already match APP_VERSION_RE.
export function isOlder(version: string, min: string): boolean {
  const a = version.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

// Where "Update now" may lead. The value is typed by staff and opened on every
// phone, so only the two stores are accepted.
export function storeUrlProblem(value: string, host: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.host === host) return null;
  } catch {
    // Falls through to the message.
  }
  return `Enter the app's page on ${host}, starting with https://.`;
}
