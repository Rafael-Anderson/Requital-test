import { Module } from '@nestjs/common';
import { BillingAccessService } from './billing-access.service';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingTrialService } from './billing-trial.service';

// The small part of billing that signup needs, and that both sides share.
@Module({
  providers: [
    BillingAccessService,
    BillingLifecycleService,
    BillingSettingsService,
    BillingTrialService,
  ],
  exports: [
    BillingAccessService,
    BillingLifecycleService,
    BillingSettingsService,
    BillingTrialService,
  ],
})
export class BillingTrialModule {}
