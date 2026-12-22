import { deliverooBases, errorCodeOf } from './deliveroo-api.client';
import type { DeliverooEnv } from './deliveroo-environment';
import { outboundFetch } from '../../../common/outbound-guard';

// One OAuth2 client-credentials call to Deliveroo's token host for an
// environment, reported as ONE line that never contains a credential, a token
// or a response body: "OK (HTTP 200)", "FAIL (HTTP 401, invalid_client)",
// "FAIL (network: TimeoutError)" or "NOT CONFIGURED". Used by
// scripts/deliveroo-auth-check.ts from the deploy report.
export async function checkDeliverooAuth(
  env: DeliverooEnv,
  creds: { clientId: string; clientSecret: string } | null,
  fetchImpl: typeof fetch = outboundFetch('deliveroo'),
): Promise<string> {
  const prefix = `deliveroo ${env} auth:`;
  if (!creds?.clientId || !creds.clientSecret)
    return `${prefix} NOT CONFIGURED`;
  let res: Response;
  try {
    res = await fetchImpl(deliverooBases(env).tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: 'client_credentials',
      }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    const name =
      e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error';
    return `${prefix} FAIL (network: ${name})`;
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const token = (json as { access_token?: unknown } | null)?.access_token;
  if (res.status === 200 && typeof token === 'string' && token.length > 0)
    return `${prefix} OK (HTTP 200, token received)`;
  // OAuth errors are {"error": "invalid_client"}; Deliveroo's own are {"error":{"code"}}.
  const oauth = (json as { error?: unknown } | null)?.error;
  const code =
    typeof oauth === 'string' && /^[a-z_]{1,40}$/.test(oauth)
      ? oauth
      : errorCodeOf(json);
  return `${prefix} FAIL (HTTP ${res.status}${code ? `, ${code}` : ''})`;
}
