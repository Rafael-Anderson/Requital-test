import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { PlatformAdminGuard } from '../platform-auth/guards/platform-admin.guard';
import { PlatformHealthService } from './platform-health.service';

@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/health')
export class PlatformHealthController {
  constructor(private readonly health: PlatformHealthService) {}

  @Get()
  report(@Query('again') again?: string) {
    return this.health.report(again === '1');
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('test-email')
  testEmail() {
    return this.health.sendTest();
  }
}
