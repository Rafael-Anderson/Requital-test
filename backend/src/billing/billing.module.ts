import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { JobsModule } from '../jobs/jobs.module';
import { TwoFactorModule } from '../two-factor/two-factor.module';
import { BillingCheckService } from './billing-check.service';
import { BillingController } from './billing.controller';
import { BillingNoticesService } from './billing-notices.service';
import { BillingOwnerService } from './billing-owner.service';
import { BillingPricesService } from './billing-prices.service';
import { BillingService } from './billing.service';
import { BillingStripeService } from './billing-stripe.service';
import { BillingSweepService } from './billing-sweep.service';
import { BillingSyncService } from './billing-sync.service';
import { BillingTrialModule } from './billing-trial.module';
import { BillingWebhookService } from './billing-webhook.service';

// Requital charging merchants (docs/reference/billing.md). FeaturesModule,
// DatabaseModule and PlatformSwitchesModule are @Global. Deliberately NOT imported by
// PublicModule, OrdersModule or DraftOrdersModule: taking an order never touches billing
// (tools/check-billing-isolation.js).
@Module({
  imports: [AuditLogModule, JobsModule, TwoFactorModule, BillingTrialModule],
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingCheckService,
    BillingNoticesService,
    BillingOwnerService,
    BillingPricesService,
    BillingStripeService,
    BillingSweepService,
    BillingSyncService,
    BillingWebhookService,
  ],
  exports: [BillingService, BillingTrialModule, BillingCheckService],
})
export class BillingModule {}
