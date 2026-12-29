import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { CustomerAuthModule } from '../customer-auth/customer-auth.module';
import { DraftOrdersModule } from '../draft-orders/draft-orders.module';
import { FeaturesModule } from '../features/features.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { JobsModule } from '../jobs/jobs.module';
import { PaymentsModule } from '../payments/payments.module';
import { PosModule } from '../pos/pos.module';
import { ProductsModule } from '../products/products.module';
import { PublicModule } from '../public/public.module';
import { PushModule } from '../push/push.module';
import { RegionsModule } from '../regions/regions.module';
import { StorageModule } from '../storage/storage.module';
import { CompaniesService } from './companies.service';
import { CompanyAlertsService } from './company-alerts.service';
import { CompanyChargesService } from './company-charges.service';
import { CompanyCoreModule } from './company-core.module';
import { CompanyInvoicesService } from './company-invoices.service';
import { CompanyJobsService } from './company-jobs.service';
import { CompanyLimitsService } from './company-limits.service';
import { CompanyMoneyService } from './company-money.service';
import { CompanyOfficeService } from './company-office.service';
import { CompanyPapersService } from './company-papers.service';
import {
  CompanyAccountController,
  CompanyPublicController,
} from './company-public.controller';
import { CompanyPublicService } from './company-public.service';
import { CompanySalesController } from './company-sales.controller';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';
import { SalesTeamService } from './sales-team.service';
import { StandingOrdersService } from './standing-orders.service';

@Module({
  imports: [
    AuditLogModule,
    CompanyCoreModule,
    CustomerAuthModule,
    DraftOrdersModule,
    FeaturesModule,
    InvoicesModule,
    JobsModule,
    PaymentsModule,
    PosModule,
    ProductsModule,
    PublicModule,
    PushModule,
    RegionsModule,
    StorageModule,
  ],
  controllers: [
    CompanySalesController,
    QuotesController,
    CompanyPublicController,
    CompanyAccountController,
  ],
  providers: [
    CompaniesService,
    CompanyAlertsService,
    CompanyChargesService,
    CompanyInvoicesService,
    CompanyJobsService,
    CompanyLimitsService,
    CompanyMoneyService,
    CompanyOfficeService,
    CompanyPapersService,
    CompanyPublicService,
    QuotesService,
    SalesTeamService,
    StandingOrdersService,
  ],
})
export class CompanySalesModule {}
