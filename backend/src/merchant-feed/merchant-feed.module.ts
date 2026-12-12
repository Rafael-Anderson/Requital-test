import { Module } from '@nestjs/common';
import { PublicModule } from '../public/public.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { CollectionsModule } from '../collections/collections.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { MerchantFeedService } from './merchant-feed.service';
import {
  MerchantFeedAdminController,
  MerchantFeedPublicController,
} from './merchant-feed.controller';

@Module({
  imports: [PublicModule, DiscountsModule, CollectionsModule, AuditLogModule],
  controllers: [MerchantFeedPublicController, MerchantFeedAdminController],
  providers: [MerchantFeedService],
})
export class MerchantFeedModule {}
