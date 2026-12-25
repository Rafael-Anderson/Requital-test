import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  BadRequestException,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { isCalendarDay } from './dto/is-calendar-day';
import {
  CheckLimitsQueryDto,
  OverviewQueryDto,
  RemoveDayQueryDto,
} from './dto/queries.dto';
import { RescheduleOrderDto } from './dto/reschedule-order.dto';
import { SaveLimitsDto } from './dto/save-limits.dto';
import { SaveSpecialDayDto } from './dto/save-special-day.dto';
import { FulfilmentLimitsService } from './fulfilment-limits.service';

@Controller()
export class FulfilmentLimitsController {
  constructor(private readonly limits: FulfilmentLimitsService) {}

  @Roles('admin', 'manager')
  @Get('shop/fulfilment-limits')
  settings(@CurrentUser() ctx: TenantContext) {
    return this.limits.settings(ctx);
  }

  @Roles('admin', 'manager')
  @Put('shop/fulfilment-limits')
  save(@CurrentUser() ctx: TenantContext, @Body() dto: SaveLimitsDto) {
    return this.limits.saveLimits(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Put('shop/fulfilment-limits/days')
  saveDay(@CurrentUser() ctx: TenantContext, @Body() dto: SaveSpecialDayDto) {
    return this.limits.saveDay(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Delete('shop/fulfilment-limits/days/:day')
  removeDay(
    @CurrentUser() ctx: TenantContext,
    @Param('day') day: string,
    @Query() query: RemoveDayQueryDto,
  ) {
    if (!isCalendarDay(day))
      throw new BadRequestException('day must be a date (YYYY-MM-DD)');
    return this.limits.removeDay(ctx, day, query.outletId);
  }

  // How full each day and slot is.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('shop/fulfilment-limits/overview')
  overview(
    @CurrentUser() ctx: TenantContext,
    @Query() query: OverviewQueryDto,
  ) {
    return this.limits.overview(
      ctx,
      query.outletId,
      query.from,
      query.days ?? 14,
    );
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Get('shop/fulfilment-limits/check')
  check(
    @CurrentUser() ctx: TenantContext,
    @Query() query: CheckLimitsQueryDto,
  ) {
    return this.limits.check(ctx, query);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Patch('orders/:id/schedule')
  reschedule(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RescheduleOrderDto,
  ) {
    return this.limits.reschedule(ctx, id, dto);
  }
}
