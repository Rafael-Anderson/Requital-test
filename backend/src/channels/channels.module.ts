import { Module, OnModuleInit } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { CurrencyRatesModule } from '../currency-rates/currency-rates.module';
import { JobsModule } from '../jobs/jobs.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { StorageModule } from '../storage/storage.module';
import { ChannelConnectionsService } from './channel-connections.service';
import { ChannelIngestionService } from './channel-ingestion.service';
import { ChannelMappingsService } from './channel-mappings.service';
import { ChannelOrdersService } from './channel-orders.service';
import { ChannelProviderRegistry } from './channel-provider.registry';
import { ChannelSweepService } from './channel-sweep.service';
import { ChannelsController } from './channels.controller';
import { PlatformAuditLogService } from '../platform-admin/platform-audit-log.service';
import { StubChannelProvider } from './providers/stub-channel.provider';
import { TalabatChannelProvider } from './providers/talabat/talabat-channel.provider';
import { TalabatSimulator } from './providers/talabat/talabat-simulator';
import { DeliverooChannelProvider } from './providers/deliveroo/deliveroo-channel.provider';
import { DeliverooWebhookController } from './providers/deliveroo/deliveroo-webhook.controller';
import { DeliverooImagesController } from './providers/deliveroo/deliveroo-images.controller';
import { DeliverooImagesService } from './providers/deliveroo/deliveroo-images.service';
import { DeliverooWebhookLogService } from './providers/deliveroo/deliveroo-webhook-log.service';
import { DeliverooPickingService } from './providers/deliveroo/deliveroo-picking.service';
import { DeliverooRetailController } from './providers/deliveroo/deliveroo-retail.controller';
import { DeliverooOrderSyncService } from './providers/deliveroo/deliveroo-order-sync.service';
import { DeliverooRetailService } from './providers/deliveroo/deliveroo-retail.service';

// E2 (Deliveroo) and E3 (Talabat) register their providers on
// ChannelProviderRegistry from their own modules and call
// ChannelIngestionService.receive() from their webhook controllers.
export function stubAllowed(): boolean {
  const env = process.env.NODE_ENV;
  return (
    env === 'test' ||
    env === 'development' ||
    process.env.ENABLE_STUB_CHANNEL === '1'
  );
}

@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    CurrencyRatesModule,
    JobsModule,
    OrderNotificationsModule,
    OrdersModule,
    ProductsModule,
    StorageModule,
  ],
  controllers: [
    ChannelsController,
    DeliverooImagesController,
    DeliverooWebhookController,
    DeliverooRetailController,
  ],
  providers: [
    ChannelProviderRegistry,
    ChannelConnectionsService,
    ChannelIngestionService,
    ChannelMappingsService,
    ChannelOrdersService,
    ChannelSweepService,
    StubChannelProvider,
    TalabatSimulator,
    TalabatChannelProvider,
    DeliverooChannelProvider,
    DeliverooImagesService,
    DeliverooOrderSyncService,
    DeliverooRetailService,
    DeliverooPickingService,
    DeliverooWebhookLogService,
    PlatformAuditLogService,
  ],
  exports: [
    ChannelProviderRegistry,
    ChannelIngestionService,
    ChannelConnectionsService,
    ChannelMappingsService,
    DeliverooPickingService,
    DeliverooWebhookLogService,
  ],
})
export class ChannelsModule implements OnModuleInit {
  constructor(
    private readonly registry: ChannelProviderRegistry,
    private readonly stub: StubChannelProvider,
    private readonly talabat: TalabatChannelProvider,
    private readonly deliveroo: DeliverooChannelProvider,
  ) {}

  onModuleInit(): void {
    // Deliveroo. Registered everywhere; nothing happens until a shop has the
    // marketplace_channels flag, a connection, staff verification of its
    // location, enabled = 1, and a Deliveroo environment (sandbox mode set by
    // platform staff, or DELIVEROO_ENVIRONMENT=production for a live shop).
    this.registry.register(this.deliveroo);
    // The stub claims a merchant-bound location proof, so it must never exist
    // in production (or staging with an unset NODE_ENV): allow-list, not
    // deny-list.
    if (stubAllowed()) {
      this.registry.register(this.stub);
      // Talabat exists only as a simulator: same gate as the stub, so it is
      // never registered (and a connection to it can never be created) in
      // production unless ENABLE_STUB_CHANNEL=1 is set on purpose.
      this.registry.register(this.talabat);
    }
  }
}
