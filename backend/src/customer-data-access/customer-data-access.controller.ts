import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PaginationQueryDto, resolvePage } from '../common/pagination';
import { CustomerDataAccessService } from './customer-data-access.service';

// The shop owner's view of who opened customer personal data (Settings >
// Security). Admin only; scoped to the caller's own shop.
@Controller('customer-data-access')
export class CustomerDataAccessController {
  constructor(private readonly access: CustomerDataAccessService) {}

  @Roles('admin')
  @Get()
  list(@CurrentUser() ctx: TenantContext, @Query() q: PaginationQueryDto) {
    const { page, pageSize } = resolvePage(q);
    return this.access.list(ctx.shopId, page, pageSize);
  }
}
