import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import { PAID_ONLINE_METHODS } from '../orders/unpaid-online';
import { MAPS_FIX, type PartCheck } from './health-checks';

const DAY = 86_400_000;

// What goes wrong at one shop and is Requital's to notice. Ready to sell shows it with
// the shop; the Health page and the problem emails take the same answer.
export interface ShopTrouble {
  shopId: number;
  key: 'nobody_pays' | 'map_address';
  part: string;
  title: string;
  detail: string;
  // The exact words to type somewhere, when there are any.
  lines?: string[];
}

// So many orders in a row that were to be paid online and were not, by so many
// different people: one person trying things out is not a pattern. A page that never
// opens is broken whoever tries it.
export const NOBODY_PAYS_AFTER = 5;
export const NOBODY_PAYS_SHOPPERS = 3;
const NOBODY_PAYS_DAYS = 30;
// Somebody may still be typing their card number.
const STILL_PAYING_MINUTES = 45;

const METHOD_NAMES: Record<string, string> = {
  card_online: 'by card',
  paypal: 'with PayPal',
  tabby: 'with Tabby',
  tamara: 'with Tamara',
};

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

// Shoppers keep choosing an online payment and nobody pays: counted per way to pay,
// since the last order that was paid that way.
export async function nobodyPays(
  db: DatabaseService,
  now: Date,
  shopId?: number,
): Promise<ShopTrouble[]> {
  const rows = await db.query<RowDataPacket[]>(
    `SELECT o.shopId, o.paymentMethod, COALESCE(s.displayName, s.name) AS shopName,
            COUNT(*) AS tries, COUNT(DISTINCT o.customerPhone) AS shoppers,
            SUM(o.paymentSessionId IS NULL) AS notOpened,
            MAX(p.lastPaidAt) AS lastPaidAt
       FROM \`order\` o
       JOIN shop s ON s.id = o.shopId AND s.published = 1 AND s.suspendedAt IS NULL
       LEFT JOIN (SELECT shopId, paymentMethod, MAX(id) AS lastPaid, MAX(createdAt) AS lastPaidAt
                    FROM \`order\`
                   WHERE paymentStatus <> 'unpaid' AND source = 'website'
                     AND paymentMethod IN (${PAID_ONLINE_METHODS.map(() => '?').join(', ')})
                   GROUP BY shopId, paymentMethod) p
              ON p.shopId = o.shopId AND p.paymentMethod = o.paymentMethod
      WHERE o.source = 'website' AND o.paymentStatus = 'unpaid'
        AND o.paymentMethod IN (${PAID_ONLINE_METHODS.map(() => '?').join(', ')})
        AND o.createdAt >= ? AND o.createdAt < ? AND o.id > COALESCE(p.lastPaid, 0)
        ${shopId === undefined ? '' : 'AND o.shopId = ?'}
      GROUP BY o.shopId, o.paymentMethod
     HAVING tries >= ? AND (shoppers >= ? OR notOpened = tries)
      ORDER BY o.shopId, o.paymentMethod`,
    [
      ...PAID_ONLINE_METHODS,
      ...PAID_ONLINE_METHODS,
      new Date(now.getTime() - NOBODY_PAYS_DAYS * DAY),
      new Date(now.getTime() - STILL_PAYING_MINUTES * 60_000),
      ...(shopId === undefined ? [] : [shopId]),
      NOBODY_PAYS_AFTER,
      NOBODY_PAYS_SHOPPERS,
    ],
  );
  return rows.map((r) => {
    const method = r.paymentMethod as string;
    const how = METHOD_NAMES[method] ?? 'online';
    const closed = Number(r.notOpened);
    const tries = Number(r.tries);
    return {
      shopId: r.shopId as number,
      key: 'nobody_pays',
      part: `shop:${r.shopId as number}:pays:${method}`,
      title: `Nobody pays ${how} at ${r.shopName as string}`,
      detail: [
        `The last ${tries} website orders ${how}, from ${count(Number(r.shoppers), 'shopper')}, were not paid.`,
        closed === tries
          ? 'The payment page did not open for any of them.'
          : closed
            ? `The payment page did not open for ${closed} of them.`
            : 'The payment page opened every time.',
        r.lastPaidAt
          ? `The last one that was paid came in on ${(r.lastPaidAt as Date).toISOString().slice(0, 10)}.`
          : 'No website order was ever paid this way.',
        "Look at the shop's account at the payment company: is it a live account, may it take payments, and does it refuse cards?",
      ].join(' '),
    };
  });
}

// The line Google Cloud needs for a shop's own web address.
export const mapsKeyLine = (host: string) => `https://${host}/*`;

// The Google Maps key only works on the addresses listed on it. A shop's own address is
// a problem until a map was drawn there, and again when Google refuses it later.
export async function mapsOnOwnAddress(
  db: DatabaseService,
  shopId?: number,
): Promise<ShopTrouble[]> {
  const rows = await db.query<RowDataPacket[]>(
    `SELECT s.id, COALESCE(s.displayName, s.name) AS shopName, LOWER(s.customDomain) AS host, w.lastOkAt,
            (SELECT e.code FROM mapserrorlog e
              WHERE e.shopId = s.id AND e.host = LOWER(s.customDomain) COLLATE utf8mb4_unicode_ci AND e.hitCount > 0
                AND (w.lastOkAt IS NULL OR (e.code = 'RefererNotAllowedMapError' AND e.lastSeenAt > w.lastOkAt))
              ORDER BY e.lastSeenAt DESC LIMIT 1) AS code
       FROM shop s
       LEFT JOIN mapsworking w ON w.shopId = s.id AND w.host = LOWER(s.customDomain) COLLATE utf8mb4_unicode_ci
      WHERE s.published = 1 AND s.suspendedAt IS NULL AND s.domainType = 'custom'
        AND s.customDomain IS NOT NULL AND s.customDomainStatus = 'verified'
        ${shopId === undefined ? '' : 'AND s.id = ?'}
      ORDER BY s.id`,
    shopId === undefined ? [] : [shopId],
  );
  return rows
    .filter((r) => !r.lastOkAt || r.code)
    .map((r) => {
      const host = r.host as string;
      const code = r.code as string | null;
      const line = mapsKeyLine(host);
      const why = code
        ? `Google refused it: ${MAPS_FIX[code] ?? 'it did not accept the key.'} (${code})`
        : 'No map has loaded there yet.';
      return {
        shopId: r.id as number,
        key: 'map_address' as const,
        part: `shop:${r.id as number}:map`,
        title: `The map at ${host}`,
        detail: [
          why,
          `In Google Cloud, open Google Maps Platform > Keys & Credentials > the Requital key > Websites, and check that this line is there: ${line}`,
          `Then open ${host}, put something in the cart and go to checkout. This goes away once the map has loaded there.`,
        ].join(' '),
        lines: [line],
      };
    });
}

export async function shopTroubles(
  db: DatabaseService,
  now: Date,
  shopId?: number,
): Promise<ShopTrouble[]> {
  return [
    ...(await nobodyPays(db, now, shopId)),
    ...(await mapsOnOwnAddress(db, shopId)),
  ];
}

// Each is its own part, so each starts and ends by itself.
export const asPart = (t: ShopTrouble): PartCheck => ({
  part: t.part,
  label: t.title.slice(0, 200),
  ok: false,
  text: t.detail,
  confirmations: 1,
});
