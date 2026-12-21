// Runs the Retail "Turn on" connection test ONCE for one Deliveroo site with
// Requital's platform credentials: one token request plus Get Site Brand ID
// (GET /site/v1/restaurant_locations/{site}), and a comparison with the brand id
// saved on a Retail connection for that site, if there is one. Prints a single
// line: OK or FAIL with the HTTP status (and Deliveroo's short code), or NOT
// CONFIGURED. Read-only on both sides; never prints a credential, the token or
// a body. Credentials come from Platform admin > Settings (decrypted here) and
// fall back to backend/.env, exactly as the running backend reads them.
//
// Usage: npx ts-node -r tsconfig-paths/register scripts/deliveroo-connection-test.ts sandbox 101
import 'dotenv/config';
import { createPool, type RowDataPacket } from 'mysql2/promise';
import { decrypt } from '../src/common/crypto';
import { sanitizeCredentialValue } from '../src/common/credential-sanitize';
import { DeliverooApiClient } from '../src/channels/providers/deliveroo/deliveroo-api.client';
import {
  connectionTestReportLine,
  retailConnectionCheck,
} from '../src/channels/providers/deliveroo/deliveroo-site-brand';

async function main() {
  const env = process.argv[2] === 'production' ? 'production' : 'sandbox';
  const siteId = process.argv[3] ?? '';
  const prefix =
    env === 'sandbox' ? 'DELIVEROO_SANDBOX' : 'DELIVEROO_PRODUCTION';
  const names = [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`];
  const values = new Map<string, string>();
  let expectedBrand: string | null = null;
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
    const [conns] = await pool.query<RowDataPacket[]>(
      `SELECT externalBrandId FROM channelconnection
        WHERE provider = 'deliveroo' AND apiSuite = 'retail'
          AND COALESCE(externalSiteId, externalLocationId) = ?
        ORDER BY id LIMIT 1`,
      [siteId],
    );
    expectedBrand =
      typeof conns[0]?.externalBrandId === 'string'
        ? String(conns[0].externalBrandId)
        : null;
  } finally {
    await pool.end();
  }
  const read = (n: string) =>
    values.get(n) || sanitizeCredentialValue(process.env[n] ?? '') || '';
  const clientId = read(names[0]);
  const clientSecret = read(names[1]);
  const result =
    clientId && clientSecret
      ? await retailConnectionCheck(
          new DeliverooApiClient(),
          env,
          { clientId, clientSecret },
          siteId,
          expectedBrand,
        )
      : null;
  console.log(connectionTestReportLine(env, siteId, result));
}

main().catch((e: unknown) => {
  console.log(
    `deliveroo connection test: FAIL (${e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error'})`,
  );
});
