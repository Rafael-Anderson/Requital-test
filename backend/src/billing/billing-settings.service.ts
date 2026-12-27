import { Injectable } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';

export interface BillingSettings {
  trialPlanId: number | null;
  trialDays: number;
  // Days a finished trial stays online while the owner decides.
  trialGraceDays: number;
  // Days between a failed payment and going offline.
  paymentGraceDays: number;
  // Days offline before the subscription is cancelled for good.
  cancelAfterDays: number;
  vatPercent: number;
}

// The proposed defaults of docs/plans/phase3-billing.md section 23. A platform admin
// changes them in Platform admin > Billing. There is no default price anywhere.
export const DEFAULT_BILLING_SETTINGS: Omit<BillingSettings, 'trialPlanId'> = {
  trialDays: 14,
  trialGraceDays: 7,
  paymentGraceDays: 14,
  cancelAfterDays: 16,
  vatPercent: 5,
};
const DEFAULT_TRIAL_PLAN_CODE = 'tier2';

@Injectable()
export class BillingSettingsService {
  constructor(private readonly db: DatabaseService) {}

  async get(conn?: PoolConnection): Promise<BillingSettings> {
    const sql = `SELECT b.*, (SELECT id FROM plan WHERE code = ?) AS defaultTrialPlanId
                   FROM (SELECT 1 AS one) x LEFT JOIN billingsetting b ON b.id = 1`;
    const params = [DEFAULT_TRIAL_PLAN_CODE];
    const rows = conn
      ? (await conn.query<RowDataPacket[]>(sql, params))[0]
      : await this.db.query<RowDataPacket[]>(sql, params);
    const r = rows[0];
    const saved = r.id != null;
    return {
      trialPlanId: (r.trialPlanId ?? r.defaultTrialPlanId ?? null) as
        number | null,
      ...DEFAULT_BILLING_SETTINGS,
      ...(saved
        ? {
            trialDays: r.trialDays as number,
            trialGraceDays: r.trialGraceDays as number,
            paymentGraceDays: r.paymentGraceDays as number,
            cancelAfterDays: r.cancelAfterDays as number,
            vatPercent: Number(r.vatPercent),
          }
        : {}),
    };
  }

  async write(conn: PoolConnection, s: BillingSettings) {
    await conn.query(
      `REPLACE INTO billingsetting (id, trialPlanId, trialDays, trialGraceDays, paymentGraceDays, cancelAfterDays, vatPercent)
       VALUES (1, ?, ?, ?, ?, ?, ?)`,
      [
        s.trialPlanId,
        s.trialDays,
        s.trialGraceDays,
        s.paymentGraceDays,
        s.cancelAfterDays,
        s.vatPercent,
      ],
    );
  }
}
