import { platformEnv } from '../../../platform-config/platform-config.store';

// Which Deliveroo environment a call or a webhook belongs to. Hosts are VERIFIED
// from docs/authentication.md (AUTH_HOST table) and the Picking / Catalogue API
// reference `servers` lists (see docs/integrations/deliveroo-retail.md).
export type DeliverooEnv = 'sandbox' | 'production';

export const DELIVEROO_ENVS: readonly DeliverooEnv[] = [
  'sandbox',
  'production',
] as const;

export const DELIVEROO_HOSTS: Record<
  DeliverooEnv,
  { auth: string; api: string }
> = {
  sandbox: {
    auth: 'auth-sandbox.developers.deliveroo.com',
    api: 'api-sandbox.developers.deliveroo.com',
  },
  production: {
    auth: 'auth.developers.deliveroo.com',
    api: 'api.developers.deliveroo.com',
  },
};

export function isDeliverooEnv(v: unknown): v is DeliverooEnv {
  return v === 'sandbox' || v === 'production';
}

// The platform switch DELIVEROO_ENVIRONMENT (Platform admin > Settings). Anything
// but an explicit "production" is sandbox: until Requital goes live with
// Deliveroo, no shop may call production.
export function liveEnvironment(): DeliverooEnv {
  return platformEnv('DELIVEROO_ENVIRONMENT') === 'production'
    ? 'production'
    : 'sandbox';
}

// THE sandbox guard. A shop in Deliveroo sandbox mode (per-shop flag set by
// platform staff) uses the sandbox and only the sandbox. Every other shop uses
// production, and only once the platform switch says production; until then it
// has no Deliveroo environment at all (null = refuse). So a live merchant can
// never receive a sandbox order, and a test shop can never reach production.
export function shopEnvironment(sandboxMode: boolean): DeliverooEnv | null {
  if (sandboxMode) return 'sandbox';
  return liveEnvironment() === 'production' ? 'production' : null;
}

export interface DeliverooCredentials {
  clientId: string;
  clientSecret: string;
}

// Requital's own integrator credentials for an environment (Platform admin >
// Settings). Read per call so a rotation needs no restart. Never logged.
export function platformCredentialsFor(
  env: DeliverooEnv,
): DeliverooCredentials | null {
  const prefix =
    env === 'sandbox' ? 'DELIVEROO_SANDBOX' : 'DELIVEROO_PRODUCTION';
  const clientId = platformEnv(`${prefix}_CLIENT_ID`);
  const clientSecret = platformEnv(`${prefix}_CLIENT_SECRET`);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

// Every secret accepted on that environment's webhook addresses, by the name the
// Developer Portal gives it. Its "test" secret counts for sandbox addresses only
// and is optional.
export function webhookSecretsFor(
  env: DeliverooEnv,
): { label: 'sandbox' | 'test' | 'production'; secret: string }[] {
  const main = webhookSecretFor(env);
  const test =
    env === 'sandbox'
      ? platformEnv('DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET')
      : undefined;
  return [
    ...(main ? [{ label: env, secret: main }] : []),
    ...(test ? [{ label: 'test' as const, secret: test }] : []),
  ];
}

// The webhook secret the Developer Portal shows for that environment's webhooks.
export function webhookSecretFor(env: DeliverooEnv): string | null {
  return (
    platformEnv(
      env === 'sandbox'
        ? 'DELIVEROO_SANDBOX_WEBHOOK_SECRET'
        : 'DELIVEROO_PRODUCTION_WEBHOOK_SECRET',
    ) ?? null
  );
}
