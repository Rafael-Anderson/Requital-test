import { Module } from '@nestjs/common';
import { FeaturesModule } from '../features/features.module';
import { BuyingCoreService } from './buying-core.service';

// Apart from BuyingModule, because purchase orders and buying both need it.
@Module({
  imports: [FeaturesModule],
  providers: [BuyingCoreService],
  exports: [BuyingCoreService],
})
export class BuyingCoreModule {}
