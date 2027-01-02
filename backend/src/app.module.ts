import {
  MiddlewareConsumer,
  Module,
  NestModule,
  OnModuleInit,
  RequestMethod,
} from '@nestjs/common';
import { HideCostsInterceptor } from './common/hide-costs.interceptor';
import { APP_FILTER, APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';
import type { Express, Request } from 'express';
import { parseTrustProxy } from './common/trust-proxy';
import cookieParser from 'cookie-parser';
import { RequestContextMiddleware } from './common/logging/request-context.middleware';
import { platformCsrf } from './platform-auth/platform-auth.constants';
import { staffCsrf } from './auth/auth.constants';
import { customerCsrf } from './customer-auth/customer-auth.constants';
import { AllExceptionsFilter } from './common/error-tracking/all-exceptions.filter';
import { resolveErrorTrackingProvider } from './common/error-tracking/error-tracking.provider';
import { AppVersionModule } from './app-version/app-version.module';
import { HealthModule } from './health/health.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { FeaturesModule } from './features/features.module';
import { BillingModule } from './billing/billing.module';
import { BillingPlatformModule } from './billing/billing-platform.module';
import { AuthModule } from './auth/auth.module';
import { OutletsModule } from './outlets/outlets.module';
import { ProductsModule } from './products/products.module';
import { OrdersModule } from './orders/orders.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { PaymentsModule } from './payments/payments.module';
import { CollectionsModule } from './collections/collections.module';
import { BrandsModule } from './brands/brands.module';
import { UrlRedirectsModule } from './url-redirects/url-redirects.module';
import { MapsHealthModule } from './maps-health/maps-health.module';
import { ReviewsModule } from './reviews/reviews.module';
import { TaxClassesModule } from './tax-classes/tax-classes.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module';
import { BooksModule } from './books/books.module';
import { BuyingModule } from './buying/buying.module';
import { CompanySalesModule } from './company-sales/company-sales.module';
import { DriversModule } from './drivers/drivers.module';
import { RidersModule } from './riders/riders.module';
import { MetafieldsModule } from './metafields/metafields.module';
import { ShopAnalyticsModule } from './shop-analytics/shop-analytics.module';
import { ShopModule } from './shop/shop.module';
import { SendingDomainsModule } from './sending-domains/sending-domains.module';
import { DeliveryZonesModule } from './delivery-zones/delivery-zones.module';
import { RegionsModule } from './regions/regions.module';
import { PublicModule } from './public/public.module';
import { MerchantFeedModule } from './merchant-feed/merchant-feed.module';
import { CustomersModule } from './customers/customers.module';
import { CustomerCrmModule } from './customer-crm/customer-crm.module';
import { CustomerSegmentsModule } from './customer-segments/customer-segments.module';
import { StoreCreditModule } from './store-credit/store-credit.module';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { CustomerMergeModule } from './customer-merge/customer-merge.module';
import { ReportsModule } from './reports/reports.module';
import { ExternalDeliveriesModule } from './external-deliveries/external-deliveries.module';
import { ThemeModule } from './theme/theme.module';
import { ThemesModule } from './themes/themes.module';
import { SeoModule } from './seo/seo.module';
import { AffiliateModule } from './affiliate/affiliate.module';
import { BioLinksModule } from './bio-links/bio-links.module';
import { DiscountsModule } from './discounts/discounts.module';
import { DraftOrdersModule } from './draft-orders/draft-orders.module';
import { PosModule } from './pos/pos.module';
import { SearchModule } from './search/search.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { CustomerDataAccessModule } from './customer-data-access/customer-data-access.module';
import { WhatsAppModule } from './whatsapp/whatsapp.module';
import { IngredientsModule } from './ingredients/ingredients.module';
import { IngredientCategoriesModule } from './ingredient-categories/ingredient-categories.module';
import { TemplatesModule } from './templates/templates.module';
import { MenuModule } from './menu/menu.module';
import { ReturnsModule } from './returns/returns.module';
import { ScanModule } from './scan/scan.module';
import { CustomerAuthModule } from './customer-auth/customer-auth.module';
import { CustomerAccountModule } from './customer-account/customer-account.module';
import { AbandonedCartsModule } from './abandoned-carts/abandoned-carts.module';
import { GiftCardsModule } from './gift-cards/gift-cards.module';
import { PolicyPagesModule } from './policy-pages/policy-pages.module';
import { BranchRolesModule } from './branch-roles/branch-roles.module';
import { InvoicesModule } from './invoices/invoices.module';
import { NotifySubscriptionsModule } from './notify-subscriptions/notify-subscriptions.module';
import { StorefrontSearchModule } from './storefront-search/storefront-search.module';
import { JobsModule } from './jobs/jobs.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { ExportsModule } from './exports/exports.module';
import { StorageModule } from './storage/storage.module';
import { DomainsModule } from './domains/domains.module';
import { DeliveryProvidersModule } from './delivery-providers/delivery-providers.module';
import { WebhookLogModule } from './webhook-log/webhook-log.module';
import { NewsletterModule } from './newsletter/newsletter.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { PlatformAuthModule } from './platform-auth/platform-auth.module';
import { PlatformAdminModule } from './platform-admin/platform-admin.module';
import { PlatformSwitchesModule } from './platform-switches/platform-switches.module';
import { PlatformHealthModule } from './platform-health/platform-health.module';
import { ReadyToSellModule } from './ready-to-sell/ready-to-sell.module';
import { PlatformConfigModule } from './platform-config/platform-config.module';
import { ChannelsModule } from './channels/channels.module';
import { DeliverooWebhookLogService } from './channels/providers/deliveroo/deliveroo-webhook-log.service';
import { ShopifyModule } from './shopify/shopify.module';
import { UdoraModule } from './udora/udora.module';
import { NoonModule } from './noon/noon.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { PasswordPolicyModule } from './common/password-policy/password-policy.service';
import { RequestLanguageMiddleware } from './common/request-language';
import { TranslationsModule } from './translations/translations.module';
import { skipThrottling } from './common/throttle-env';

// What scopes `signupHourly` to the one route it is meant for. Matches on
// originalUrl rather than req.path for the same reason skipCsrfProtection
// does (see common/csrf.ts): under a global mount, req.path is not the route.
function isSignupRequest(context: ExecutionContext): boolean {
  if (context.getType() !== 'http') return false;
  const request = context.switchToHttp().getRequest<Request>();
  const path = (request.originalUrl ?? request.url ?? '').split('?')[0];
  return request.method === 'POST' && path === '/auth/signup';
}

@Module({
  imports: [
    // Powers @Cron() in LowStockDigestService and AbandonedCartsService —
    // one registration for the whole app, same as every other *Module.forRoot()
    // singleton (DatabaseModule, etc.).
    ScheduleModule.forRoot(),
    // Global per-IP default — generous enough not to affect normal admin/
    // storefront polling (orders list polls every 20s, per admin/AGENTS.md).
    // Individual auth/checkout endpoints override this with a much tighter
    // limit via @Throttle(...) — see auth.controller.ts, customer-auth.
    // controller.ts, and public.controller.ts.
    //
    // `signupHourly` is a second, longer window for POST /auth/signup:
    // 5/min stops a burst, 20/hour stops a script patiently creating shops
    // all day just under the per-minute limit.
    //
    // **Every throttler in this array applies to EVERY route.** @Throttle on
    // a handler only overrides a named throttler's numbers there; it does not
    // scope the throttler to that handler. Declaring `signupHourly` without
    // the skipIf below therefore capped the WHOLE API at 20 requests per hour
    // per IP - which broke the Playwright suite on main and would have frozen
    // any real merchant's admin session after 20 requests. Scoping it is the
    // skipIf, nothing else.
    //
    // Note that a per-throttler skipIf REPLACES the common one rather than
    // composing with it (throttler.guard.js: `namedThrottler.skipIf ||
    // this.commonOptions.skipIf`), so each one below has to re-apply the
    // test-environment skip itself. That is why it is a shared function.
    ThrottlerModule.forRoot({
      throttlers: [
        { name: 'default', ttl: 60000, limit: 100, skipIf: skipThrottling },
        {
          name: 'signupHourly',
          ttl: 3600000,
          limit: 20,
          skipIf: (context) => skipThrottling() || !isSignupRequest(context),
        },
      ],
    }),
    DatabaseModule,
    FeaturesModule,
    BillingModule,
    BillingPlatformModule,
    AuthModule,
    OutletsModule,
    ProductsModule,
    OrdersModule,
    DashboardModule,
    PaymentsModule,
    CollectionsModule,
    BrandsModule,
    UrlRedirectsModule,
    MapsHealthModule,
    ReviewsModule,
    TaxClassesModule,
    SuppliersModule,
    PurchaseOrdersModule,
    BuyingModule,
    CompanySalesModule,
    BooksModule,
    ChannelsModule,
    ShopifyModule,
    UdoraModule,
    NoonModule,
    IntegrationsModule,
    DriversModule,
    RidersModule,
    MetafieldsModule,
    ShopAnalyticsModule,
    ShopModule,
    SendingDomainsModule,
    DeliveryZonesModule,
    RegionsModule,
    TranslationsModule,
    PublicModule,
    MerchantFeedModule,
    CustomersModule,
    CustomerCrmModule,
    CustomerSegmentsModule,
    StoreCreditModule,
    LoyaltyModule,
    CustomerMergeModule,
    ReportsModule,
    ExternalDeliveriesModule,
    ThemeModule,
    ThemesModule,
    SeoModule,
    AffiliateModule,
    BioLinksModule,
    DiscountsModule,
    DraftOrdersModule,
    PosModule,
    SearchModule,
    AuditLogModule,
    CustomerDataAccessModule,
    WhatsAppModule,
    IngredientsModule,
    IngredientCategoriesModule,
    BranchRolesModule,
    TemplatesModule,
    MenuModule,
    ReturnsModule,
    ScanModule,
    CustomerAuthModule,
    CustomerAccountModule,
    AbandonedCartsModule,
    GiftCardsModule,
    PolicyPagesModule,
    InvoicesModule,
    NotifySubscriptionsModule,
    StorefrontSearchModule,
    HealthModule,
    AppVersionModule,
    JobsModule,
    AnalyticsModule,
    ExportsModule,
    StorageModule,
    DomainsModule,
    DeliveryProvidersModule,
    WebhookLogModule,
    NewsletterModule,
    CampaignsModule,
    PlatformAuthModule,
    PlatformAdminModule,
    PlatformConfigModule,
    PlatformHealthModule,
    ReadyToSellModule,
    PlatformSwitchesModule,
    PasswordPolicyModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_INTERCEPTOR, useClass: HideCostsInterceptor },
    // APP_FILTER, not app.useGlobalFilters() in main.ts — same reason
    // AuthGuard/RolesGuard are APP_GUARD providers instead: main.ts's
    // bootstrap() never runs under Jest, so a filter only wired there would
    // be inactive (and untested) in every e2e spec.
    {
      provide: APP_FILTER,
      inject: [DeliverooWebhookLogService],
      useFactory: (calls: DeliverooWebhookLogService) =>
        new AllExceptionsFilter(resolveErrorTrackingProvider(), (e, req) =>
          calls.refused(e, req),
        ),
    },
  ],
})
export class AppModule implements NestModule, OnModuleInit {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  // TRUST_PROXY (see common/trust-proxy.ts) is applied here, not in main.ts,
  // for the same reason cookie-parser and the CSRF middleware are: main.ts's
  // bootstrap() never runs under Jest, so the e2e specs would exercise a
  // different trust boundary than production. onModuleInit runs at app.init()
  // in both, after the HTTP adapter exists (it does not yet at compile()).
  // Unset leaves Express's default (trust nothing); an invalid value throws,
  // and main.ts's validateEnv has already refused it with a readable message.
  onModuleInit() {
    const trust = parseTrustProxy(process.env.TRUST_PROXY);
    if (trust === false) return;
    this.adapterHost.httpAdapter
      .getInstance<Express>()
      .set('trust proxy', trust);
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
    // The shopper's language (?lang=ar) of a storefront call.
    consumer.apply(RequestLanguageMiddleware).forRoutes('*');
    // Registered here, not via app.use(cookieParser()) in main.ts, for the
    // same reason RequestContextMiddleware/AllExceptionsFilter are wired
    // this way: main.ts's bootstrap() never runs under Jest (see .claude/rules/backend.md),
    // so a middleware only mounted there would leave req.cookies undefined
    // in every e2e spec — which is exactly what happened here the first
    // time (every cookie-authenticated request 404'd/500'd under Jest until
    // this moved). Must run before the CSRF middleware below, which reads
    // req.cookies itself.
    consumer.apply(cookieParser()).forRoutes('*');
    // Session-cookie migration (security audit finding #1) — platform admin
    // is the first tier moved; staff/customer join this same wiring as
    // their own phases land, each with their own TierCsrf instance (see
    // common/csrf.ts). login is excluded: it's the request that creates the
    // very session the CSRF cookie would otherwise be checked against, so
    // there's nothing valid to check yet, and nothing an attacker gains by
    // forging a login attempt with credentials they don't have.
    consumer
      .apply(platformCsrf.doubleCsrfProtection)
      .exclude(
        { path: 'platform-auth/login', method: RequestMethod.POST },
        { path: 'platform-auth/login/mfa', method: RequestMethod.POST },
      )
      .forRoutes('platform-auth', 'platform-admin');
    // Phase 2/3 — staff and customer sit behind their own session cookie on
    // essentially every controller in the app (not a closed prefix like
    // platform admin above), so both are applied globally rather than
    // scoped with forRoutes/exclude. Each middleware is a no-op unless this
    // tier's own access cookie is actually present on the request — see
    // createTierCsrf's skipIfNoAccessCookie comment for why that's still a
    // real, uncompromised guarantee. The pre-session auth POSTs
    // (login/signup/register) are excluded the same way platform-auth/login
    // is above, but from *inside* createTierCsrf's skipCsrfProtection rather
    // than here — a stale session-cookie access cookie could still be in the
    // browser jar on a "pre-login" request (the access cookie now carries a
    // maxAge to bound that, but the skip must not rely on absence), which is
    // exactly what was 403ing legitimate re-logins as "invalid csrf token".
    consumer.apply(staffCsrf.doubleCsrfProtection).forRoutes('*');
    consumer.apply(customerCsrf.doubleCsrfProtection).forRoutes('*');
  }
}
