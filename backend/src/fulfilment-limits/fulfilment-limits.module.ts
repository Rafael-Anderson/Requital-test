import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { OrderNotificationsModule } from '../orders/order-notifications.module';
import { PushModule } from '../push/push.module';
import { FulfilmentLimitsController } from './fulfilment-limits.controller';
import { FulfilmentLimitsService } from './fulfilment-limits.service';

@Module({
  imports: [AuditLogModule, BranchRolesModule, PushModule, OrderNotificationsModule],
  controllers: [FulfilmentLimitsController],
  providers: [FulfilmentLimitsService],
  exports: [FulfilmentLimitsService],
})
export class FulfilmentLimitsModule {}
