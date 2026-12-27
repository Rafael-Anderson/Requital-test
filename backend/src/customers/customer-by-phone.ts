import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import type { CustomerRow } from '../db/types';

// Whose record an order goes to when all we know is a phone number: the shop's guest
// record for it, or an account that PROVED the number with a code. An account that
// only typed the number is never matched, so nobody can receive another person's
// orders by registering with their number. The one place this rule lives.
export async function findCustomerByPhone(
  db: Pick<DatabaseService, 'query'>,
  shopId: number,
  phone: string,
): Promise<(CustomerRow & RowDataPacket) | undefined> {
  const rows = await db.query<(CustomerRow & RowDataPacket)[]>(
    `SELECT * FROM customer
      WHERE shopId = ? AND phone = ? AND (passwordHash IS NULL OR phoneVerifiedAt IS NOT NULL)
      ORDER BY (phoneVerifiedAt IS NOT NULL) DESC, id ASC LIMIT 1`,
    [shopId, phone],
  );
  return rows[0];
}
