import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { IntegrationReadinessService } from './integration-readiness.service';

// GET /integrations/readiness: for each integration, whether this shop can use
// it and, if not, the one sentence saying which piece is missing. Always the
// caller's own shop (ctx.shopId); nothing here takes a shop id.
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly readiness: IntegrationReadinessService) {}

  @Roles('admin')
  @Get('readiness')
  readinessForShop(@CurrentUser() ctx: TenantContext) {
    return this.readiness.forShopAdmin(ctx.shopId);
  }
}
