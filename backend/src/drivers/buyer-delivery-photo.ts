import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import {
  LEGACY_TRACKING_TOKEN_LENGTH,
  TRACKING_TOKEN_SHAPE,
} from '../common/token-hash';

// The ONE rule for "may the buyer see this order's delivery photo", used by the
// tracking page, the photo itself and the delivered message, and read again on
// every request: switching the setting off, hiding the photo, deleting it or
// anonymising the customer (the last two clear proofPhotoKey) stops all of them.
const BUYER_MAY_SEE = `s.sendDeliveryPhotoToCustomer = 1
    AND o.status = 'delivered' AND o.deliveryPhotoHiddenAt IS NULL
    AND st.status = 'delivered' AND st.proofPhotoKey IS NOT NULL`;

const FROM = `FROM \`order\` o
    JOIN shop s ON s.id = o.shopId
    JOIN deliveryrunstop st ON st.orderId = o.id AND st.shopId = o.shopId`;

type Db = Pick<DatabaseService, 'query'>;

export async function buyerMaySeeDeliveryPhoto(
  db: Db,
  shopId: number,
  orderId: number,
): Promise<boolean> {
  const rows = await db.query<RowDataPacket[]>(
    `SELECT 1 ${FROM} WHERE o.id = ? AND o.shopId = ? AND ${BUYER_MAY_SEE} LIMIT 1`,
    [orderId, shopId],
  );
  return rows.length > 0;
}

// The file behind an order's own secure link. The shop's slug must match, so a
// link does not open through another shop, and an old short tracking code (40
// bits) never opens a photo. null = one and the same 404 for every miss.
export async function findBuyerDeliveryPhoto(
  db: Db,
  token: unknown,
  shopSlug: unknown,
): Promise<{ shopId: number; key: string } | null> {
  if (typeof token !== 'string' || typeof shopSlug !== 'string') return null;
  if (
    !TRACKING_TOKEN_SHAPE.test(token) ||
    token.length === LEGACY_TRACKING_TOKEN_LENGTH
  ) {
    return null;
  }
  const rows = await db.query<RowDataPacket[]>(
    `SELECT o.shopId, st.proofPhotoKey ${FROM}
      WHERE o.trackingToken = ? AND s.subdomain = ? AND ${BUYER_MAY_SEE}
      ORDER BY st.id DESC LIMIT 1`,
    [token, shopSlug],
  );
  return rows[0]
    ? {
        shopId: rows[0].shopId as number,
        key: rows[0].proofPhotoKey as string,
      }
    : null;
}
