import { Module } from '@nestjs/common';
import { PlatformAdminModule } from '../platform-admin/platform-admin.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { BillingModule } from './billing.module';
import { BillingPlatformController } from './billing-platform.controller';
import { BillingPlatformService } from './billing-platform.service';

// Apart from BillingModule because PlatformAdminModule already imports that one.
@Module({
  imports: [BillingModule, PlatformAdminModule, PlatformAuthModule],
  controllers: [BillingPlatformController],
  providers: [BillingPlatformService],
})
export class BillingPlatformModule {}
