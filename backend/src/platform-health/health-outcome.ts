import { HttpException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { PaymentProviderNotConfiguredException } from '../payments/payment-provider-not-configured.exception';

const logger = createLogger('HealthOutcome');

export const CHECKOUT_PART = 'checkout';
export const paymentPart = (provider: string) => `payment:${provider}`;

// Notes whether a checkout or a payment provider worked, for the health check. Never
// throws and is never waited for longer than the insert: bookkeeping must not cost
// anyone an order.
export async function recordHealthOutcome(
  db: Pick<DatabaseService, 'execute'>,
  part: string,
  shopId: number,
  ok: boolean,
): Promise<void> {
  try {
    await db.execute(
      `INSERT INTO healthoutcome (part, shopId, ok) VALUES (?, ?, ?)`,
      [part, shopId, ok ? 1 : 0],
    );
  } catch (err) {
    logger.warn('outcome not recorded', {
      part,
      error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
    });
  }
}

// A refusal with a reason (sold out, a wrong code) is checkout working. Only an answer
// of ours in the 500s is checkout failing.
export function isServerFailure(err: unknown): boolean {
  return !(err instanceof HttpException) || err.getStatus() >= 500;
}

// A shop that never finished its settings says nothing about the provider.
export function isSetupProblem(err: unknown): boolean {
  return err instanceof PaymentProviderNotConfiguredException;
}
