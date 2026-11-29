import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { PlatformAdminGuard, type PlatformAdminContext } from '../platform-auth/guards/platform-admin.guard';
import { CurrentPlatformAdmin } from '../platform-auth/decorators/current-platform-admin.decorator';
import { PlatformConfigService } from './platform-config.service';
import { ClearPlatformSettingDto, SetPlatformSettingDto } from './dto/platform-setting.dto';

// Platform admins only (PlatformAdminGuard 404s everyone else, including a
// merchant session). Values go in, never out: no route returns one.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/settings/keys')
export class PlatformConfigController {
  constructor(private readonly service: PlatformConfigService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put(':name')
  set(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('name') name: string,
    @Body() dto: SetPlatformSettingDto,
  ) {
    return this.service.set(admin.id, name, dto.value, dto.code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Delete(':name')
  clear(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('name') name: string,
    @Body() dto: ClearPlatformSettingDto,
  ) {
    return this.service.clear(admin.id, name, dto.code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':name/test')
  test(@Param('name') name: string) {
    return this.service.test(name);
  }
}
