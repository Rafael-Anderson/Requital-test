import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { CollectionsModule } from '../collections/collections.module';
import { CustomersModule } from '../customers/customers.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { DraftOrdersModule } from '../draft-orders/draft-orders.module';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { ReturnsModule } from '../returns/returns.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { StoreCreditModule } from '../store-credit/store-credit.module';
import { JobsModule } from '../jobs/jobs.module';
import { PublicModule } from '../public/public.module';
import { PushModule } from '../push/push.module';
import { TranslationsModule } from '../translations/translations.module';
import { PosAccessService } from './pos-access.service';
import { PosBookingsService } from './pos-bookings.service';
import { PosCatalogueService } from './pos-catalogue.service';
import { PosChoicesService } from './pos-choices.service';
import { PosCreditService } from './pos-credit.service';
import { PosController } from './pos.controller';
import { PosFinishService } from './pos-finish.service';
import {
  PosGuestsController,
  PosPublicController,
} from './pos-guests.controller';
import { PosGuestsService } from './pos-guests.service';
import { PosKitchenService } from './pos-kitchen.service';
import { PosPriceListsService } from './pos-price-lists.service';
import { PosPaymentsService } from './pos-payments.service';
import { PosSalesService } from './pos-sales.service';
import { PosShiftsService } from './pos-shifts.service';
import { PosTablesService } from './pos-tables.service';
import { PosTabsService } from './pos-tabs.service';
import { PosPracticeController } from './practice/pos-practice.controller';
import { PosPracticeService } from './practice/pos-practice.service';

@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    CollectionsModule,
    CustomersModule,
    DiscountsModule,
    DraftOrdersModule,
    OrdersModule,
    ProductsModule,
    ReturnsModule,
    GiftCardsModule,
    StoreCreditModule,
    JobsModule,
    PublicModule,
    PushModule,
    TranslationsModule,
  ],
  controllers: [
    PosPracticeController,
    PosController,
    PosGuestsController,
    PosPublicController,
  ],
  providers: [
    PosAccessService,
    PosBookingsService,
    PosCatalogueService,
    PosChoicesService,
    PosCreditService,
    PosFinishService,
    PosGuestsService,
    PosKitchenService,
    PosPaymentsService,
    PosPracticeService,
    PosPriceListsService,
    PosSalesService,
    PosShiftsService,
    PosTablesService,
    PosTabsService,
  ],
  exports: [PosPriceListsService],
})
export class PosModule {}
