import { Module } from '@nestjs/common';
import { FulfilmentLimitsModule } from '../fulfilment-limits/fulfilment-limits.module';
import { PaymentsModule } from '../payments/payments.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PublicModule } from '../public/public.module';
import { StorageModule } from '../storage/storage.module';
import { ReadyToSellController } from './ready-to-sell.controller';
import { ReadyToSellService } from './ready-to-sell.service';
import { WebLook } from './web-look';

@Module({
  imports: [
    PublicModule,
    PaymentsModule,
    FulfilmentLimitsModule,
    StorageModule,
    PlatformAuthModule,
  ],
  controllers: [ReadyToSellController],
  providers: [ReadyToSellService, WebLook],
})
export class ReadyToSellModule {}
