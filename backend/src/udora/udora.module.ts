import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { ChannelsModule } from '../channels/channels.module';
import { CurrencyRatesModule } from '../currency-rates/currency-rates.module';
import { JobsModule } from '../jobs/jobs.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { StorageModule } from '../storage/storage.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { UdoraApiClient } from './udora-api.client';
import { UdoraController, UdoraPlatformController } from './udora.controller';
import { UdoraHttp } from './udora-http';
import { UdoraImportService } from './udora-import.service';
import { UdoraOrdersService } from './udora-orders.service';
import { UdoraConnectionsService } from './udora-connections.service';
import { UdoraPreviewService } from './udora-preview.service';
import { UdoraSyncService } from './udora-sync.service';
import { UdoraWebhooksService } from './udora-webhooks.service';
import { UdoraWritebackService } from './udora-writeback.service';

// Udora (Flowwow seller API) integration, feature key udora_integration, default
// OFF. Reuses the marketplace channel framework's tables, inbox, item mappings
// and "still waiting" alert; see udora-import.service.ts and the migration
// 20261215100000_udora_integration; several Udora shops per Requital shop and
// the read-only Preview since 20261216100000_udora_multishop.
@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    ChannelsModule,
    CurrencyRatesModule,
    JobsModule,
    OrderNotificationsModule,
    OrdersModule,
    StorageModule,
    PlatformAuthModule,
  ],
  controllers: [UdoraController, UdoraPlatformController],
  providers: [
    UdoraHttp,
    UdoraApiClient,
    UdoraConnectionsService,
    UdoraPreviewService,
    UdoraImportService,
    UdoraWebhooksService,
    UdoraSyncService,
    UdoraWritebackService,
    UdoraOrdersService,
  ],
  exports: [UdoraHttp],
})
export class UdoraModule {}
