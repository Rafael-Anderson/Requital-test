import { Module } from '@nestjs/common';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { NewOrderPushService } from './new-order-push.service';
import { PushController } from './push.controller';
import { PushService } from './push.service';

@Module({
  imports: [BranchRolesModule],
  controllers: [PushController],
  providers: [PushService, NewOrderPushService],
  exports: [PushService],
})
export class PushModule {}
