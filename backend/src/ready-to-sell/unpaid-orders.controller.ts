import { Controller, Get, UseGuards } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { PlatformAdminGuard } from '../platform-auth/guards/platform-admin.guard';
import { UnpaidOrdersService } from './unpaid-orders.service';

// Platform admins only. Reads only.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/unpaid-orders')
export class UnpaidOrdersController {
  constructor(private readonly unpaid: UnpaidOrdersService) {}

  @Get()
  list() {
    return this.unpaid.list();
  }
}
