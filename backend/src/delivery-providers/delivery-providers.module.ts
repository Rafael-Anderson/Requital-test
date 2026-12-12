import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { OutletsModule } from '../outlets/outlets.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { ExternalDeliveriesModule } from '../external-deliveries/external-deliveries.module';
import { JobsModule } from '../jobs/jobs.module';
import { WebhookLogModule } from '../webhook-log/webhook-log.module';
import { SliderDeliveryProvider } from './slider/slider-delivery.provider';
import { SliderSettingsService } from './slider-settings.service';
import { SliderSettingsController } from './slider-settings.controller';
import { SliderDeliveryService } from './slider-delivery.service';
import { SliderDeliveryController } from './slider-delivery.controller';
import { SliderWebhookController } from './slider-webhook.controller';
import { SliderWebhookJobHandler } from './slider-webhook.handler';
import { SliderTrackingService } from './slider-tracking.service';
import { SliderPollService } from './slider-poll.service';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { AuditLogModule } from '../audit-log/audit-log.module';

// Platform-level Slider credentials (SLIDER_API_KEY/SLIDER_ENVIRONMENT/
// SLIDER_WEBHOOK_TOKEN) are platform settings, resolved directly by
// SliderSettingsService and the webhook controller. Status updates arrive by
// webhook and, as a fallback, by SliderPollService. No provider registry (unlike
// PaymentProviderRegistry) — one courier integration exists, see
// slider-delivery.interface.ts's own note.
@Module({
  imports: [
    OrdersModule,
    OutletsModule,
    BranchRolesModule,
    ExternalDeliveriesModule,
    JobsModule,
    WebhookLogModule,
    OrderNotificationsModule,
    AuditLogModule,
  ],
  controllers: [
    SliderSettingsController,
    SliderDeliveryController,
    SliderWebhookController,
  ],
  providers: [
    SliderDeliveryProvider,
    SliderSettingsService,
    SliderDeliveryService,
    SliderWebhookJobHandler,
    SliderTrackingService,
    SliderPollService,
  ],
  // SliderSettingsService and SliderDeliveryProvider are needed by
  // PlatformAdminModule (setting a shop's sliderAccountId, and the "Test
  // dispatch" action's direct getQuote call) — everything else here stays
  // private to this module.
  exports: [SliderSettingsService, SliderDeliveryProvider],
})
export class DeliveryProvidersModule {}
