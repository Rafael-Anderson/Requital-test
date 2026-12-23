import type { RowDataPacket } from 'mysql2/promise';
import type { QueryParam } from '../database/database.service';

export const SEND_MODES = ['all', 'area', 'direct'] as const;
export type SendMode = (typeof SEND_MODES)[number];
export const IF_NOBODY = ['alert', 'again', 'all'] as const;
export const PROOFS = ['photo_or_otp', 'photo', 'otp', 'none'] as const;

export interface RiderSettings {
  defaultMode: SendMode;
  // Off = no offer: the order goes straight to the least busy rider asked.
  acceptEnabled: boolean;
  sendAutomatically: boolean;
  acceptSeconds: number;
  ifNobody: (typeof IF_NOBODY)[number];
  // How many more times to offer when ifNobody = 'again'.
  maxRounds: number;
  // 0 = no limit.
  maxActiveOrders: number;
  declineReasonRequired: boolean;
  canHandBack: boolean;
  proof: (typeof PROOFS)[number];
  // A scheduled order is sent this long before its slot starts.
  scheduledLeadMinutes: number;
}

export const RIDER_SETTING_DEFAULTS: RiderSettings = {
  defaultMode: 'all',
  acceptEnabled: true,
  sendAutomatically: false,
  acceptSeconds: 60,
  ifNobody: 'alert',
  maxRounds: 2,
  maxActiveOrders: 0,
  declineReasonRequired: false,
  canHandBack: true,
  proof: 'photo_or_otp',
  scheduledLeadMinutes: 60,
};
export const RIDER_SETTING_KEYS = Object.keys(
  RIDER_SETTING_DEFAULTS,
) as (keyof RiderSettings)[];

// Runs a SELECT on whatever the caller holds: the pool, or its transaction.
export type Query = (
  sql: string,
  params: QueryParam[],
) => Promise<RowDataPacket[]>;

const pick = (row: RowDataPacket | undefined): Partial<RiderSettings> => {
  const out: Record<string, unknown> = {};
  for (const key of RIDER_SETTING_KEYS) {
    const value = row?.[key] as unknown;
    if (value === null || value === undefined) continue;
    out[key] =
      typeof RIDER_SETTING_DEFAULTS[key] === 'boolean'
        ? Boolean(Number(value))
        : value;
  }
  return out;
};

// The shop's own choices and the branch's differences from them. `effective` is
// what an order of that branch uses.
export async function loadRiderSettings(
  query: Query,
  shopId: number,
  outletId?: number,
) {
  const rows = await query(
    `SELECT * FROM ridersetting WHERE shopId = ? AND scopeKey IN (0, ?)`,
    [shopId, outletId ?? 0],
  );
  const shop = pick(rows.find((r) => r.scopeKey === 0));
  const branch = outletId
    ? pick(rows.find((r) => r.scopeKey === outletId))
    : {};
  return {
    shop: { ...RIDER_SETTING_DEFAULTS, ...shop },
    branch,
    effective: { ...RIDER_SETTING_DEFAULTS, ...shop, ...branch },
  };
}
