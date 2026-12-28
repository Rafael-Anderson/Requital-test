import { Module } from '@nestjs/common';
import {
  PayController,
  PaymentLinkController,
  PaymentsWebhookController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { ShopModule } from '../shop/shop.module';
import { PaymentProviderRegistry } from './payment-provider.registry';
import { StripePaymentProvider } from './providers/stripe-payment.provider';
import { TelrPaymentProvider } from './providers/telr-payment.provider';
import { PayTabsPaymentProvider } from './providers/paytabs-payment.provider';
import { TabbyPaymentProvider } from './providers/tabby-payment.provider';
import { TamaraPaymentProvider } from './providers/tamara-payment.provider';
import { NomodPaymentProvider } from './providers/nomod-payment.provider';
import { NomodClient } from './nomod/nomod-client';
import { NomodPaymentService } from './nomod/nomod-payment.service';
import { NomodConfirmService } from './nomod/nomod-confirm.service';
import { NomodWebhookService } from './nomod/nomod-webhook.service';
import { NomodAdminService } from './nomod/nomod-admin.service';
import { NomodSettingsController } from './nomod/nomod-settings.controller';
import { PayPalPaymentProvider } from './providers/paypal-payment.provider';
import { PaymentSettingsController } from './payment-settings.controller';
import { PaymentSettingsService } from './payment-settings.service';
import { CredentialHealthService } from './credential-health.service';
import { AffiliateModule } from '../affiliate/affiliate.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { OrdersModule } from '../orders/orders.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { WebhookLogModule } from '../webhook-log/webhook-log.module';
import { JobsModule } from '../jobs/jobs.module';
import { ShopAnalyticsModule } from '../shop-analytics/shop-analytics.module';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { UnpaidOrdersService } from './unpaid-orders.service';
import { AbandonedCartsModule } from '../abandoned-carts/abandoned-carts.module';

// Every implemented gateway is registered up front — which one a given shop
// actually uses is a per-shop runtime choice (shop.paymentGateway for the
// card-processor slot, shoppaymentprovider.enabled for the independent
// ones), resolved against this registry at call time by
// PaymentsService/PublicService, not a single app-wide env-selected
// instance like before merchant-facing gateway choice existed. Telr/PayTabs
// stay registered (existing, untouched) even though the new Payment
// Gateways settings page doesn't surface them — the task's provider list
// (Nomod/Stripe/PayPal/Tabby/Tamara/COD) replaces what's *offered in the
// UI*, not what's registered; nothing currently depends on de-registering them.
function paymentProviderRegistryFactory(
  nomod: NomodPaymentService,
  client: NomodClient,
): PaymentProviderRegistry {
  const registry = new PaymentProviderRegistry();
  registry.register(new StripePaymentProvider());
  registry.register(new TelrPaymentProvider());
  registry.register(new PayTabsPaymentProvider());
  registry.register(new TabbyPaymentProvider());
  registry.register(new TamaraPaymentProvider());
  registry.register(new NomodPaymentProvider(nomod, client));
  registry.register(new PayPalPaymentProvider());
  return registry;
}

import { FulfilmentLimitsModule } from '../fulfilment-limits/fulfilment-limits.module';

@Module({
  imports: [
    JobsModule,
    ShopModule,
    AffiliateModule,
    BranchRolesModule,
    OrdersModule,
    OrderNotificationsModule,
    GiftCardsModule,
    WebhookLogModule,
    ShopAnalyticsModule,
    FulfilmentLimitsModule,
    AbandonedCartsModule,
  ],
  controllers: [
    PaymentLinkController,
    PayController,
    PaymentsWebhookController,
    PaymentSettingsController,
    NomodSettingsController,
  ],
  providers: [
    PaymentReconciliationService,
    UnpaidOrdersService,
    PaymentsService,
    PaymentSettingsService,
    CredentialHealthService,
    { provide: NomodClient, useFactory: () => new NomodClient() },
    NomodPaymentService,
    NomodConfirmService,
    NomodWebhookService,
    NomodAdminService,
    {
      provide: PaymentProviderRegistry,
      useFactory: paymentProviderRegistryFactory,
      inject: [NomodPaymentService, NomodClient],
    },
  ],
  // PublicModule (storefront checkout) needs the same registry to create a
  // gateway checkout session directly from order creation, without going
  // through the merchant-generated payment-link flow. It also needs
  // PaymentSettingsService, to resolve per-shop credentials and check
  // whether the shop's active card processor is actually enabled.
  // PaymentsService itself is needed by DraftOrdersModule, which reuses
  // generateLink() verbatim for "send invoice" rather than building a
  // second payment-link mechanism.
  exports: [
    PaymentProviderRegistry,
    PaymentSettingsService,
    PaymentsService,
    NomodConfirmService,
    UnpaidOrdersService,
  ],
})
export class PaymentsModule {}
