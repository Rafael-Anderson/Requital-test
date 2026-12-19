import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { ChannelsModule } from '../channels/channels.module';
import { FeaturesModule } from '../features/features.module';
import { JobsModule } from '../jobs/jobs.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { NoonApiClient } from './noon-api.client';
import { NoonCatalogService } from './noon-catalog.service';
import { NoonConnectionsService } from './noon-connections.service';
import { NoonController } from './noon.controller';
import { NoonHttp } from './noon-http';
import { NoonOrdersService } from './noon-orders.service';
import { NoonSweepService } from './noon-sweep.service';

// noon.com marketplace (FBPI). Shipped OFF: the platform switch
// NOON_MARKETPLACE_ENABLED and the per-shop feature noon_marketplace must both
// be on. docs/integrations/noon-marketplace.md.
@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    ChannelsModule,
    FeaturesModule,
    JobsModule,
    OrderNotificationsModule,
    OrdersModule,
    ProductsModule,
  ],
  controllers: [NoonController],
  providers: [
    NoonHttp,
    NoonApiClient,
    NoonConnectionsService,
    NoonCatalogService,
    NoonOrdersService,
    NoonSweepService,
  ],
  exports: [NoonHttp, NoonApiClient],
})
export class NoonModule {}
