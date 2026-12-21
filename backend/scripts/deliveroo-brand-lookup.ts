// Calls Deliveroo's Get Site Brand ID ONCE for one site with Requital's platform
// credentials for one environment and prints a single line (FOUND brand <id> /
// NOT FOUND / FAIL with the HTTP status / NOT CONFIGURED). Read-only on both
// sides: one token request and one GET; never prints a credential, the token or
// a body. Credentials come from Platform admin > Settings (decrypted here) and
// fall back to backend/.env, exactly as the running backend reads them.
//
// Usage: npx ts-node -r tsconfig-paths/register scripts/deliveroo-brand-lookup.ts sandbox 101
import 'dotenv/config';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import { decrypt } from '../src/common/crypto';
import { sanitizeCredentialValue } from '../src/common/credential-sanitize';
import { DeliverooApiClient } from '../src/channels/providers/deliveroo/deliveroo-api.client';
import {
  lookupSiteBrand,
  siteBrandReportLine,
} from '../src/channels/providers/deliveroo/deliveroo-site-brand';

async function main() {
  const env = process.argv[2] === 'production' ? 'production' : 'sandbox';
  const siteId = process.argv[3] ?? '';
  const prefix =
    env === 'sandbox' ? 'DELIVEROO_SANDBOX' : 'DELIVEROO_PRODUCTION';
  const names = [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`];
  const values = new Map<string, string>();
  const pool = createPool({
    uri: process.env.DATABASE_URL,
    connectionLimit: 1,
  });
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT name, valueEnc FROM platformsetting WHERE name IN (?, ?) AND valueEnc IS NOT NULL`,
      names,
    );
    for (const r of rows) {
      try {
        values.set(
          String(r.name),
          sanitizeCredentialValue(decrypt(String(r.valueEnc))),
        );
      } catch {
        // undecryptable: fall back to .env below
      }
    }
  } finally {
    await pool.end();
  }
  const read = (n: string) =>
    values.get(n) || sanitizeCredentialValue(process.env[n] ?? '') || '';
  const clientId = read(names[0]);
  const clientSecret = read(names[1]);
  const result =
    clientId && clientSecret
      ? await lookupSiteBrand(
          new DeliverooApiClient(),
          env,
          { clientId, clientSecret },
          siteId,
        )
      : null;
  console.log(siteBrandReportLine(env, siteId, result));
}

main().catch((e: unknown) => {
  console.log(
    `deliveroo brand lookup: FAIL (${e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error'})`,
  );
});
