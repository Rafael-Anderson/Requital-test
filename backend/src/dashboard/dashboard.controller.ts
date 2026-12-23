import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { HomeService } from './home.service';
import { HomeQueryDto } from './dto/home-query.dto';
import { DashboardQueryDto } from './dto/dashboard-query.dto';
import { TopProductsQueryDto } from './dto/top-products-query.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
    private readonly homeService: HomeService,
  ) {}

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('summary')
  getSummary(
    @CurrentUser() ctx: TenantContext,
    @Query() query: DashboardQueryDto,
  ) {
    return this.dashboardService.getSummary(
      ctx,
      query.from,
      query.to,
      query.outletId,
    );
  }

  // ANL-9. Deliberately NOT served from the ANL-1 rollup tables: today has not
  // been rolled up yet (the nightly job runs at 01:00 for YESTERDAY), so a
  // rollup-backed "today" would show an empty or stale card all day. This
  // queries `order` live, the same way the rest of this controller does.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('today')
  getToday(
    @CurrentUser() ctx: TenantContext,
    @Query() query: DashboardQueryDto,
  ) {
    return this.dashboardService.getToday(ctx, query.outletId);
  }

  // The phone's home screen in one request. Every staff role has a home; the sales
  // part is null for a role that cannot open the dashboard.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('home')
  getHome(@CurrentUser() ctx: TenantContext, @Query() query: HomeQueryDto) {
    return this.homeService.get(ctx, query.outletId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('revenue-daily')
  getDailyRevenue(
    @CurrentUser() ctx: TenantContext,
    @Query() query: DashboardQueryDto,
  ) {
    return this.dashboardService.getDailyRevenue(
      ctx,
      query.from,
      query.to,
      query.outletId,
    );
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('top-products')
  getTopProducts(
    @CurrentUser() ctx: TenantContext,
    @Query() query: TopProductsQueryDto,
  ) {
    return this.dashboardService.getTopProducts(
      ctx,
      query.from,
      query.to,
      query.limit,
      query.outletId,
    );
  }
}
