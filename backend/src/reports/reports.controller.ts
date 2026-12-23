import { Controller, Get, Query } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { ReportsFilterQueryDto } from './dto/reports-filter-query.dto';
import { MarginBreakdownQueryDto } from './dto/margin-breakdown-query.dto';
import { AttributionReportQueryDto } from './dto/attribution-report-query.dto';
import { ListGeneralReportQueryDto } from './dto/list-general-report-query.dto';
import { ListProductSalesQueryDto } from './dto/list-product-sales-query.dto';
import { MonthlyReportFilterDto } from './dto/monthly-report-filter.dto';
import { ListMonthlyReportQueryDto } from './dto/list-monthly-report-query.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Admin + viewer (read-only/reporting role) — same access level as
// Dashboard/Customers (business analytics, not something branch staff need
// broad access to). Flagged per the task rather than assumed: an
// outlet-scoped view for branch users would be a reasonable follow-up
// (mirroring how Dashboard already accepts an outletId a branch user gets
// force-pinned to), but General/Product Sale Reports read across the whole
// shop by design here, same boundary as Customers.
@Roles('admin', 'manager', 'viewer')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  // Gross margin from the cost captured at order time. Two endpoints, not
  // one: the stat cards need a single total, the table needs a grouping,
  // and bundling them would make the page fetch the breakdown it is not
  // showing.
  @Get('margin/summary')
  getMarginSummary(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ReportsFilterQueryDto,
  ) {
    return this.reportsService.getMarginSummary(ctx, query);
  }

  @Get('margin/breakdown')
  getMarginBreakdown(
    @CurrentUser() ctx: TenantContext,
    @Query() query: MarginBreakdownQueryDto,
  ) {
    return this.reportsService.getMarginBreakdown(
      ctx,
      query,
      query.dimension ?? 'product',
    );
  }

  // NOV-12: measured prep time vs the configured constant. Reuses the
  // shared filter DTO (date range, outlet, orderType) rather than adding a
  // fourth near-identical one.
  @Get('prep-time')
  getPrepTimeTruth(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ReportsFilterQueryDto,
  ) {
    return this.reportsService.getPrepTimeTruth(ctx, query);
  }

  // MKT-14: orders and revenue by source / medium / campaign.
  @Get('attribution')
  getAttribution(
    @CurrentUser() ctx: TenantContext,
    @Query() query: AttributionReportQueryDto,
  ) {
    return this.reportsService.getAttributionReport(ctx, query);
  }

  @Get('general/summary')
  getGeneralSummary(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ReportsFilterQueryDto,
  ) {
    return this.reportsService.getGeneralSummary(ctx, query);
  }

  @Get('general/orders')
  listGeneralOrders(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListGeneralReportQueryDto,
  ) {
    return this.reportsService.listGeneralOrders(ctx, query);
  }

  @Get('monthly/summary')
  getMonthlySummary(
    @CurrentUser() ctx: TenantContext,
    @Query() query: MonthlyReportFilterDto,
  ) {
    return this.reportsService.getMonthlySummary(ctx, query);
  }

  @Get('monthly/orders')
  listMonthlyOrders(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListMonthlyReportQueryDto,
  ) {
    return this.reportsService.listMonthlyOrders(ctx, query);
  }

  @Get('product-sales')
  listProductSales(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListProductSalesQueryDto,
  ) {
    return this.reportsService.listProductSales(ctx, query);
  }

  // Method-level @Roles overrides the controller's own admin+viewer gate
  // for this one route — surfaced on the Orders > External Delivery tab,
  // which every role that can view Orders should reach (see
  // OrdersController's own class comment), not just admin/viewer. Doesn't
  // widen access to any other Reports route. See
  // ReportsService.listExternalDeliveries for the accompanying
  // branch-outlet-scoping fix this widening required.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('external-delivery')
  listExternalDeliveries(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListGeneralReportQueryDto,
  ) {
    return this.reportsService.listExternalDeliveries(ctx, query);
  }
}
