import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import { ArabicContentService } from '../translations/arabic-content.service';
import type { DraftSnapshot } from './draft-orders.service';

// The names on a custom order's payment page and email, in Arabic where the shop has it. The
// snapshot itself stays as it was agreed: only what is shown changes, never a figure.
export async function draftInArabic(
  db: Pick<DatabaseService, 'query'>,
  shopId: number,
  snapshot: DraftSnapshot,
): Promise<DraftSnapshot> {
  const { bill, fulfilment: f } = snapshot;
  const [names, outlets, regions] = await Promise.all([
    ArabicContentService.on(db).orderLineNames(
      shopId,
      bill.lines.map((l) => ({
        productId: l.custom ? null : l.productId,
        productName: l.name,
        variantLabel: l.variantLabel,
      })),
    ),
    db.query<RowDataPacket[]>(
      `SELECT nameAr FROM outlet WHERE shopId = ? AND name = ? LIMIT 1`,
      [shopId, f.outletName],
    ),
    f.regionName
      ? db.query<RowDataPacket[]>(
          `SELECT nameAr FROM region WHERE nameEn = ? LIMIT 1`,
          [f.regionName],
        )
      : Promise.resolve([] as RowDataPacket[]),
  ]);
  return {
    ...snapshot,
    bill: {
      ...bill,
      lines: bill.lines.map((l, i) => ({
        ...l,
        name: names[i].productName,
        variantLabel: names[i].variantLabel,
      })),
    },
    fulfilment: {
      ...f,
      outletName: (outlets[0]?.nameAr as string | null) || f.outletName,
      regionName: (regions[0]?.nameAr as string | null) ?? f.regionName,
    },
  };
}
