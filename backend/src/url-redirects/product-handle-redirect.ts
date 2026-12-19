import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { MAX_REDIRECTS_PER_SHOP } from './redirect-rules';

// When a published product's handle changes, the old URL keeps working: a 301
// from /products/<old> to /products/<new>. A plain function on the caller's
// connection (not a service) so it commits or rolls back with the product
// update itself, and so ProductsModule needs no UrlRedirectsModule import.
//
// Handles are already canonical ([a-z0-9-], validated by the product DTO), so
// both paths are in the exact form the storefront proxy looks up.
//
// Chains are never created, matching the redirect rules:
//   1. rows that pointed at the old path now point at the new one (A to old
//      becomes A to new, one hop);
//   2. a row FROM the new path is removed (it is a real page again, and it
//      would loop back to the old one);
//   3. the old path redirects to the new one (an existing row is replaced).
// Returns false when the shop is at the redirect cap and has no row to reuse.
export async function redirectOldProductHandle(
  conn: PoolConnection,
  shopId: number,
  oldSlug: string,
  newSlug: string,
): Promise<boolean> {
  if (!oldSlug || !newSlug || oldSlug === newSlug) return false;
  const fromPath = `/products/${oldSlug}`;
  const toPath = `/products/${newSlug}`;
  const now = new Date();

  await conn.query(
    `UPDATE urlredirect SET toTarget = ?, updatedAt = ?
      WHERE shopId = ? AND toTarget = ?`,
    [toPath, now, shopId, fromPath],
  );
  await conn.query(
    `DELETE FROM urlredirect WHERE shopId = ? AND fromPath = ?`,
    [shopId, toPath],
  );

  const [existing] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM urlredirect WHERE shopId = ? AND fromPath = ? FOR UPDATE`,
    [shopId, fromPath],
  );
  if (existing.length === 0) {
    const [countRows] = await conn.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM urlredirect WHERE shopId = ?`,
      [shopId],
    );
    if (Number(countRows[0].c) >= MAX_REDIRECTS_PER_SHOP) return false;
  }
  await conn.query(
    `INSERT INTO urlredirect (shopId, fromPath, toTarget, statusCode, active, updatedAt)
     VALUES (?, ?, ?, 301, 1, ?)
     ON DUPLICATE KEY UPDATE toTarget = VALUES(toTarget), statusCode = 301,
       active = 1, updatedAt = VALUES(updatedAt)`,
    [shopId, fromPath, toPath, now],
  );
  return true;
}
