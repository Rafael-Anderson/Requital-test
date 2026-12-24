import { Module } from '@nestjs/common';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { NewOrderPushService } from './new-order-push.service';
import { PushController } from './push.controller';
import { PushService } from './push.service';

@Module({
  imports: [BranchRolesModule],
  controllers: [PushController, AlertsController],
  providers: [PushService, AlertsService, NewOrderPushService],
  exports: [PushService],
})
export class PushModule {}
