import type { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';

const logger = createLogger('SliderWebhookCalls');

export type SliderCallOutcome = 'accepted' | 'rejected' | 'ignored' | 'parked';

export interface SliderCallRecord {
  outcome: SliderCallOutcome;
  reason: string | null;
  tokenHeader?: string | null;
  shopId?: number | null;
  orderId?: number | null;
  sliderOrderNumber?: number | null;
  reportedStatus?: string | null;
}

// One sliderwebhookcall row per call to POST /slider/webhook (no customer
// data, see the migration). Never throws: evidence must not break the webhook.
export async function recordSliderCall(
  db: DatabaseService,
  r: SliderCallRecord,
): Promise<number | null> {
  try {
    const res = await db.execute(
      `INSERT INTO sliderwebhookcall (outcome, reason, tokenHeader, shopId, orderId, sliderOrderNumber, reportedStatus)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        r.outcome,
        r.reason?.slice(0, 64) ?? null,
        r.tokenHeader ?? null,
        r.shopId ?? null,
        r.orderId ?? null,
        r.sliderOrderNumber ?? null,
        r.reportedStatus?.slice(0, 64) ?? null,
      ],
    );
    return res.insertId;
  } catch (error) {
    logger.warn('Slider webhook call could not be recorded', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

// The final outcome of a call that was queued, once the job processed it.
export async function finishSliderCall(
  db: DatabaseService,
  callId: number | null | undefined,
  outcome: SliderCallOutcome,
  reason: string,
): Promise<void> {
  if (!callId) return;
  try {
    await db.execute(
      `UPDATE sliderwebhookcall SET outcome = ?, reason = ? WHERE id = ?`,
      [outcome, reason.slice(0, 64), callId],
    );
  } catch {
    // Evidence only.
  }
}
