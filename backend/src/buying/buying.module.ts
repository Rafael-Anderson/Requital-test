import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { JobsModule } from '../jobs/jobs.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { ScanModule } from '../scan/scan.module';
import { StorageModule } from '../storage/storage.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { BuyingCoreModule } from './buying-core.module';
import { BuyingController } from './buying.controller';
import { BuyingCatalogueService } from './buying-catalogue.service';
import { BuyingInsightsService } from './buying-insights.service';
import { BuyingPapersService } from './buying-papers.service';
import { BuyingPlansService } from './buying-plans.service';
import { PriceRequestsService } from './price-requests.service';
import { PurchasesService } from './purchases.service';
import { SupplierBillsController } from './supplier-bills.controller';
import { SupplierBillsService } from './supplier-bills.service';
import { SupplierPaymentsService } from './supplier-payments.service';

@Module({
  imports: [
    AuditLogModule,
    BranchRolesModule,
    BuyingCoreModule,
    JobsModule,
    PurchaseOrdersModule,
    ScanModule,
    StorageModule,
    SuppliersModule,
  ],
  controllers: [BuyingController, SupplierBillsController],
  providers: [
    BuyingCatalogueService,
    BuyingInsightsService,
    BuyingPapersService,
    BuyingPlansService,
    PriceRequestsService,
    PurchasesService,
    SupplierBillsService,
    SupplierPaymentsService,
  ],
})
export class BuyingModule {}
