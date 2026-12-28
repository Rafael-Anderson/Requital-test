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
import { PosAccessService } from './pos-access.service';
import { PosCatalogueService } from './pos-catalogue.service';
import { PosChoicesService } from './pos-choices.service';
import { PosController } from './pos.controller';
import { PosFinishService } from './pos-finish.service';
import { PosKitchenService } from './pos-kitchen.service';
import { PosPaymentsService } from './pos-payments.service';
import { PosSalesService } from './pos-sales.service';
import { PosShiftsService } from './pos-shifts.service';
import { PosTablesService } from './pos-tables.service';
import { PosTabsService } from './pos-tabs.service';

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
  ],
  controllers: [PosController],
  providers: [
    PosAccessService,
    PosCatalogueService,
    PosChoicesService,
    PosFinishService,
    PosKitchenService,
    PosPaymentsService,
    PosSalesService,
    PosShiftsService,
    PosTablesService,
    PosTabsService,
  ],
})
export class PosModule {}
