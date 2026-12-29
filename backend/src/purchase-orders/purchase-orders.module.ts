import { Module } from '@nestjs/common';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { ReorderController } from './reorder.controller';
import { ReorderService } from './reorder.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import { BuyingCoreModule } from '../buying/buying-core.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { NotifySubscriptionsModule } from '../notify-subscriptions/notify-subscriptions.module';
import { ProductsModule } from '../products/products.module';
import { SuppliersModule } from '../suppliers/suppliers.module';

@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    BuyingCoreModule,
    NotifySubscriptionsModule,
    ProductsModule,
    SuppliersModule,
  ],
  controllers: [PurchaseOrdersController, ReorderController],
  providers: [PurchaseOrdersService, ReorderService],
  exports: [PurchaseOrdersService],
})
export class PurchaseOrdersModule {}
