import { RequiresFreshCode } from '../platform-auth/decorators/requires-fresh-code.decorator';
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { DatabaseService } from '../database/database.service';
import { PlatformAuditLogService } from '../platform-admin/platform-audit-log.service';
import { CurrentPlatformAdmin } from '../platform-auth/decorators/current-platform-admin.decorator';
import {
  PlatformAdminGuard,
  type PlatformAdminContext,
} from '../platform-auth/guards/platform-admin.guard';
import { SetPlatformSwitchDto } from './dto/set-platform-switch.dto';
import { isPlatformSwitch } from './platform-switch-list';
import { PlatformSwitchesService } from './platform-switches.service';

// Platform admins only: PlatformAdminGuard answers 404 to everyone else.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/switches')
export class PlatformSwitchesController {
  constructor(
    private readonly switches: PlatformSwitchesService,
    private readonly db: DatabaseService,
    private readonly audit: PlatformAuditLogService,
  ) {}

  @Get()
  list() {
    return this.switches.list();
  }

  @RequiresFreshCode()
  @Put(':name')
  async set(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('name') name: string,
    @Body() dto: SetPlatformSwitchDto,
  ) {
    // Billing has its own switch route, with its own checks.
    if (!isPlatformSwitch(name) || name === 'merchant_billing')
      throw new NotFoundException('No such switch');
    await this.db.transaction(async (conn) => {
      await this.switches.write(conn, name, dto.enabled, admin.id);
      await this.audit.log(
        admin.id,
        'platform_switch.set',
        null,
        { name, enabled: dto.enabled },
        conn,
      );
    });
    return this.switches.list();
  }
}
