import { IntegrationsModule } from '../integrations/integrations.module';
import { Module } from '@nestjs/common';
import { PlatformAdminController } from './platform-admin.controller';
import { PlatformAdminService } from './platform-admin.service';
import { PlatformAuditLogService } from './platform-audit-log.service';
import { DeliveryProvidersModule } from '../delivery-providers/delivery-providers.module';
import { AuthModule } from '../auth/auth.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { WebhookLogModule } from '../webhook-log/webhook-log.module';
import { JobsModule } from '../jobs/jobs.module';
import { ChannelsModule } from '../channels/channels.module';
import { BillingModule } from '../billing/billing.module';
import { CurrencyRatesModule } from '../currency-rates/currency-rates.module';
import { ScanAiUsageService } from '../scan/scan-ai-usage.service';

@Module({
  imports: [
    DeliveryProvidersModule,
    AuthModule,
    PlatformAuthModule,
    WebhookLogModule,
    CurrencyRatesModule,
    JobsModule,
    ChannelsModule,
    BillingModule,
    IntegrationsModule,
  ],
  controllers: [PlatformAdminController],
  providers: [
    PlatformAdminService,
    PlatformAuditLogService,
    ScanAiUsageService,
  ],
  // PlatformConfigModule reuses this instance (one audit writer per module graph).
  exports: [PlatformAuditLogService],
})
export class PlatformAdminModule {}
