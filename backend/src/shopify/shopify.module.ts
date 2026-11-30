import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { ChannelsModule } from '../channels/channels.module';
import { CurrencyRatesModule } from '../currency-rates/currency-rates.module';
import { JobsModule } from '../jobs/jobs.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { ShopifyApiClient } from './shopify-api.client';
import { ShopifyAppController } from './shopify-app.controller';
import { ShopifyAppHomeService } from './shopify-app-home.service';
import { ShopifyBackfillService } from './shopify-backfill.service';
import { ShopifyController } from './shopify.controller';
import { ShopifyHttp } from './shopify-http';
import { ShopifyImportService } from './shopify-import.service';
import { ShopifyOAuthService } from './shopify-oauth.service';
import { ShopifyStoreService } from './shopify-store.service';
import { ShopifyWebhooksService } from './shopify-webhooks.service';
import { ShopifyWritebackService } from './shopify-writeback.service';

// Shopify integration (feature key shopify_integration, default OFF). Reuses the
// marketplace channel framework's tables and inbox; see shopify-import.service.ts.
@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    ChannelsModule,
    CurrencyRatesModule,
    JobsModule,
    OrderNotificationsModule,
    OrdersModule,
  ],
  controllers: [ShopifyController, ShopifyAppController],
  providers: [
    ShopifyHttp,
    ShopifyApiClient,
    ShopifyStoreService,
    ShopifyImportService,
    ShopifyOAuthService,
    ShopifyAppHomeService,
    ShopifyWebhooksService,
    ShopifyBackfillService,
    ShopifyWritebackService,
  ],
  exports: [ShopifyHttp],
})
export class ShopifyModule {}
