import { Module } from '@nestjs/common';
import { CollectionsModule } from '../collections/collections.module';
import { FulfilmentLimitsModule } from '../fulfilment-limits/fulfilment-limits.module';
import { PaymentsModule } from '../payments/payments.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PublicModule } from '../public/public.module';
import { StorageModule } from '../storage/storage.module';
import { ReadyToSellController } from './ready-to-sell.controller';
import { ReadyToSellService } from './ready-to-sell.service';
import { UnpaidOrdersController } from './unpaid-orders.controller';
import { UnpaidOrdersService } from './unpaid-orders.service';
import { WebLook } from './web-look';

@Module({
  imports: [
    CollectionsModule,
    PublicModule,
    PaymentsModule,
    FulfilmentLimitsModule,
    StorageModule,
    PlatformAuthModule,
  ],
  controllers: [ReadyToSellController, UnpaidOrdersController],
  providers: [ReadyToSellService, UnpaidOrdersService, WebLook],
})
export class ReadyToSellModule {}
