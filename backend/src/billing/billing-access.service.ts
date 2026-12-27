import { Injectable, NotFoundException } from '@nestjs/common';
import type { PoolConnection } from 'mysql2/promise';
import { FeaturesService } from '../features/features.service';
import { platformEnv } from '../platform-config/platform-config.store';
import { PlatformSwitchesService } from '../platform-switches/platform-switches.service';
import { modeOfKey, type BillingMode } from './billing-rules';

export const billingSecretKey = () => platformEnv('BILLING_STRIPE_SECRET_KEY');
export const billingWebhookSecret = () =>
  platformEnv('BILLING_STRIPE_WEBHOOK_SECRET');
export const billingMode = (): BillingMode | null =>
  modeOfKey(billingSecretKey());

// The one gate in front of everything billing does. Closed means: no owner sees billing,
// no trial starts, no sweep acts and nothing calls Stripe.
@Injectable()
export class BillingAccessService {
  constructor(
    private readonly switches: PlatformSwitchesService,
    private readonly features: FeaturesService,
  ) {}

  // The Stripe mode in use, or null while billing is switched off or has no key.
  async mode(conn?: PoolConnection): Promise<BillingMode | null> {
    const mode = billingMode();
    if (!mode) return null;
    return (await this.switches.isOn('merchant_billing', conn)) ? mode : null;
  }

  // With TEST keys only a shop that Requital marked for testing sees billing, so no real
  // owner can ever "pay" with a test card.
  async forShop(
    shopId: number,
    conn?: PoolConnection,
  ): Promise<BillingMode | null> {
    const mode = await this.mode(conn);
    if (mode !== 'test') return mode;
    return (await this.features.isEnabled(shopId, 'billing_test', conn))
      ? mode
      : null;
  }

  async require(shopId: number): Promise<BillingMode> {
    const mode = await this.forShop(shopId);
    if (!mode) {
      throw new NotFoundException({
        statusCode: 404,
        code: 'billing_off',
        message: 'Plans and billing are not available yet.',
      });
    }
    return mode;
  }
}
