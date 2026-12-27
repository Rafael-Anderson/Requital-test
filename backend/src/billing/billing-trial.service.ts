import { Injectable } from '@nestjs/common';
import type { PoolConnection } from 'mysql2/promise';
import { BillingAccessService } from './billing-access.service';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { BillingSettingsService } from './billing-settings.service';

// Called once, by signup, inside its transaction. While billing is off, or Stripe holds
// test keys, a new shop gets no row at all and is free like every shop before it.
@Injectable()
export class BillingTrialService {
  constructor(
    private readonly access: BillingAccessService,
    private readonly lifecycle: BillingLifecycleService,
    private readonly settings: BillingSettingsService,
  ) {}

  async startForNewShop(
    conn: PoolConnection,
    shopId: number,
    now = new Date(),
  ) {
    if ((await this.access.mode(conn)) !== 'live') return;
    const s = await this.settings.get(conn);
    if (!s.trialPlanId) return;
    await this.lifecycle.startTrial(
      conn,
      shopId,
      s.trialPlanId,
      s.trialDays,
      now,
    );
  }
}
