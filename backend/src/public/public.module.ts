import { SitemapController } from '../sitemap/sitemap.controller';
import { ApiRobotsController } from '../sitemap/api-robots.controller';
import { SitemapService } from '../sitemap/sitemap.service';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CodeGuessLimiter } from '../common/code-guess-limiter';
import { PublicController } from './public.controller';
import { PublicOrderLookupController } from './public-order-lookup.controller';
import { PublicSurveyController } from './public-survey.controller';
import { PublicAbandonedCartRecoveryController } from './public-abandoned-cart-recovery.controller';
import { PublicService } from './public.service';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { CustomersModule } from '../customers/customers.module';
import { AffiliateModule } from '../affiliate/affiliate.module';
import { BioLinksModule } from '../bio-links/bio-links.module';
import { CollectionsModule } from '../collections/collections.module';
import { ProductsModule } from '../products/products.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { TemplatesModule } from '../templates/templates.module';
import { MenuModule } from '../menu/menu.module';
import { AbandonedCartsModule } from '../abandoned-carts/abandoned-carts.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { PolicyPagesModule } from '../policy-pages/policy-pages.module';
import { ThemesModule } from '../themes/themes.module';
import { CurrencyRatesModule } from '../currency-rates/currency-rates.module';
import { RegionsModule } from '../regions/regions.module';
import { ShopAnalyticsModule } from '../shop-analytics/shop-analytics.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { CustomerAuthModule } from '../customer-auth/customer-auth.module';
import { StoreCreditModule } from '../store-credit/store-credit.module';
import { StorageModule } from '../storage/storage.module';
import { GiftRecipientsModule } from '../gift-recipients/gift-recipients.module';
import { FulfilmentLimitsModule } from '../fulfilment-limits/fulfilment-limits.module';
import { NewsletterModule } from '../newsletter/newsletter.module';

@Module({
  imports: [
    // Same JWT secret as the staff AuthModule's JwtModule.register (one
    // secret, verified in multiple modules) — same convention
    // CustomerAuthModule already follows. Only used to verify (never sign)
    // a staff token passed as a query param for the theme builder's preview
    // bypass — see PublicService.isAuthorizedPreview.
    JwtModule.register({ secret: process.env.JWT_SECRET }),
    PaymentsModule,
    OrdersModule,
    CustomersModule,
    AffiliateModule,
    BioLinksModule,
    ProductsModule,
    CollectionsModule,
    DiscountsModule,
    OrderNotificationsModule,
    TemplatesModule,
    MenuModule,
    AbandonedCartsModule,
    GiftCardsModule,
    PolicyPagesModule,
    ThemesModule,
    CurrencyRatesModule,
    RegionsModule,
    ShopAnalyticsModule,
    ReviewsModule,
    CustomerAuthModule,
    StoreCreditModule,
    NewsletterModule,
    FulfilmentLimitsModule,
    GiftRecipientsModule,
    StorageModule,
  ],
  controllers: [
    PublicController,
    PublicOrderLookupController,
    PublicSurveyController,
    PublicAbandonedCartRecoveryController,
    SitemapController,
    ApiRobotsController,
  ],
  providers: [PublicService, CodeGuessLimiter, SitemapService],
  // CustomerAccountModule consumes PublicService.getProductsByIds for the
  // wishlist page's product resolution.
  exports: [PublicService],
})
export class PublicModule {}
