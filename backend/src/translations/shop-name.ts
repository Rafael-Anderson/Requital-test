import type { RowDataPacket } from 'mysql2/promise';
import type { ShopperLanguage } from '../common/request-language';
import { sourceHash } from './translation-fields';

// The shop's name as the owner writes it in Arabic, for an email. One small query of its
// own, so a caller inside a transaction can run it on its own connection.
export async function shopNameIn(
  query: (sql: string, params: (string | number)[]) => Promise<RowDataPacket[]>,
  shopId: number,
  name: string,
  language: ShopperLanguage,
): Promise<string> {
  if (language !== 'ar') return name;
  const [row] = await query(
    `SELECT value FROM shopphrase WHERE shopId = ? AND sourceHash = ?`,
    [shopId, sourceHash(name)],
  );
  return (row?.value as string | undefined) ?? name;
}
