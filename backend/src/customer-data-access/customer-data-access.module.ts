import { Global, Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { CustomerDataAccessController } from './customer-data-access.controller';
import { CustomerDataAccessService } from './customer-data-access.service';

// Global: the order, customer, export, platform and Shopify App Home read paths
// all record into it, and none of them should need a module import to do so.
@Global()
@Module({
  imports: [JobsModule],
  controllers: [CustomerDataAccessController],
  providers: [CustomerDataAccessService],
  exports: [CustomerDataAccessService],
})
export class CustomerDataAccessModule {}
