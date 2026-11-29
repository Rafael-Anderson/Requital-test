// In-memory view of the platform settings (platformsetting), shared by the whole
// process. PlatformConfigService fills it at boot, refreshes it every ~60s (so a
// second process picks up a change within a minute) and replaces it the moment
// this process saves or clears a value.
//
// platformEnv(name) is the ONLY way to read a managed platform key: the platform
// value if one is set, else the server .env value, else undefined. Both are run
// through the credential sanitiser on use. Synchronous on purpose: many readers
// (providers, module-scope helpers) are synchronous and must not wait on the DB.
// Never log what this returns.

import { sanitizeCredentialValue } from '../common/credential-sanitize';

let platformValues = new Map<string, string>();

export function replacePlatformValues(values: Map<string, string>): void {
  platformValues = new Map(values);
}

export function platformEnv(name: string): string | undefined {
  const fromPlatform = platformValues.get(name);
  if (fromPlatform) return fromPlatform;
  const raw = process.env[name];
  if (typeof raw !== 'string') return undefined;
  const clean = sanitizeCredentialValue(raw);
  return clean === '' ? undefined : clean;
}

export type PlatformKeySource = 'platform' | 'env' | 'none';

export function platformEnvSource(name: string): PlatformKeySource {
  if (platformValues.get(name)) return 'platform';
  const raw = process.env[name];
  return typeof raw === 'string' && sanitizeCredentialValue(raw) !== ''
    ? 'env'
    : 'none';
}

// Whether the Requital WhatsApp account that alerts merchants is set up at all.
// When it is not, merchant alerts go by email (see the merchant alert handler).
export function platformWhatsAppConfigured(): boolean {
  return !!(
    platformEnv('PLATFORM_WHATSAPP_PHONE_NUMBER_ID') &&
    platformEnv('PLATFORM_WHATSAPP_ACCESS_TOKEN')
  );
}
