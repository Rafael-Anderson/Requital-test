import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { DriversModule } from '../drivers/drivers.module';
import { PushModule } from '../push/push.module';
import { OrderOffersService } from './order-offers.service';
import { RiderSettingsService } from './rider-settings.service';
import { RiderService } from './rider.service';
import {
  OrderOffersController,
  RiderController,
  RiderSettingsController,
} from './riders.controller';

// Offers to the shop's own riders, and the rider's side of them.
// See docs/reference/order-offers.md.
@Module({
  imports: [AuditLogModule, BranchRolesModule, DriversModule, PushModule],
  controllers: [
    OrderOffersController,
    RiderSettingsController,
    RiderController,
  ],
  providers: [OrderOffersService, RiderSettingsService, RiderService],
})
export class RidersModule {}
