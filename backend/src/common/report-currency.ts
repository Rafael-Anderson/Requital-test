import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import {
  MARKETPLACE_ORDER_CHANNELS,
  OWN_SCREEN_PROVIDERS,
} from '../channels/marketplace-channels';
import { roundMoney } from './currency-minor-units';

// Two currencies are never added together. The headline figure of every report is in the
// shop's own currency; orders in any other are listed beside it, one line per currency.
export interface OtherCurrency {
  currency: string;
  revenue: number;
  orders: number;
}

export async function shopCurrencyOf(
  db: DatabaseService,
  shopId: number,
): Promise<string> {
  const rows = await db.query<RowDataPacket[]>(
    `SELECT currency FROM shop WHERE id = ?`,
    [shopId],
  );
  return rows[0]?.currency as string;
}

// `rows` are totals grouped by currency: { currency, revenue, orders }.
export function otherCurrencies(
  rows: RowDataPacket[],
  own: string,
): OtherCurrency[] {
  return rows
    .filter((r) => r.currency !== own)
    .map((r) => ({
      currency: r.currency as string,
      revenue: roundMoney(Number(r.revenue), r.currency as string),
      orders: Number(r.orders),
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

// orderitem.unitCost is what the goods cost the shop, in the shop's currency. An order that
// came in from elsewhere in another currency has a cost its price cannot be compared with, so
// that line counts as one without a recorded cost. (A shop that changed its own currency
// keeps its history: those orders and costs were both in the old one.) Channel names are
// constants of ours, never input.
const IMPORTED = [...MARKETPLACE_ORDER_CHANNELS, ...OWN_SCREEN_PROVIDERS]
  .map((c) => `'${c}'`)
  .join(', ');
export const COST_KNOWN_SQL = `(oi.unitCost IS NOT NULL AND NOT (COALESCE(o.channel, '') IN (${IMPORTED})
  AND o.currency <> (SELECT s.currency FROM shop s WHERE s.id = o.shopId)))`;
