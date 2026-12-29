import { Module } from '@nestjs/common';
import { FeaturesModule } from '../features/features.module';
import { CompanyCoreService } from './company-core.service';

@Module({
  imports: [FeaturesModule],
  providers: [CompanyCoreService],
  exports: [CompanyCoreService],
})
export class CompanyCoreModule {}
