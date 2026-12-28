import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PosAccessService } from './pos-access.service';
import { PosCatalogueService } from './pos-catalogue.service';
import { PosPaymentsService } from './pos-payments.service';
import { PosSalesService } from './pos-sales.service';
import { PosTabsService } from './pos-tabs.service';
import {
  CustomerSearchDto,
  OutletQueryDto,
  PosPaymentDto,
  PosReasonDto,
  PosRefundDto,
  PosSettingsDto,
  PosStepsDto,
  SalesQueryDto,
} from './pos.dto';

@Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
@Controller('pos')
export class PosController {
  constructor(
    private readonly access: PosAccessService,
    private readonly catalogue: PosCatalogueService,
    private readonly tabs: PosTabsService,
    private readonly payments: PosPaymentsService,
    private readonly sales: PosSalesService,
  ) {}

  @Get('start')
  start(@CurrentUser() ctx: TenantContext) {
    return this.access.start(ctx);
  }

  @Get('catalogue')
  products(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.catalogue.list(ctx, query.outletId);
  }

  @Get('customers')
  customers(
    @CurrentUser() ctx: TenantContext,
    @Query() query: CustomerSearchDto,
  ) {
    return this.sales.findCustomers(ctx, query.search.trim());
  }

  @Get('tabs')
  open(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.tabs.open(ctx, query.outletId);
  }

  @Get('tabs/:key')
  one(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    return this.tabs.view(ctx, key);
  }

  @HttpCode(200)
  @Post('tabs/:key/steps')
  steps(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosStepsDto,
  ) {
    return this.tabs.apply(ctx, key, dto);
  }

  @HttpCode(200)
  @Post('tabs/:key/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosReasonDto,
  ) {
    return this.tabs.cancel(ctx, key, dto.reason);
  }

  @HttpCode(200)
  @Post('tabs/:key/payments')
  pay(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosPaymentDto,
  ) {
    return this.payments.pay(ctx, key, dto);
  }

  @HttpCode(200)
  @Post('tabs/:key/payments/:paymentKey/remove')
  removePayment(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Param('paymentKey') paymentKey: string,
    @Body() dto: PosReasonDto,
  ) {
    return this.payments.remove(ctx, key, paymentKey, dto.reason);
  }

  // Paid, but the sale was not finished (the connection broke in between).
  @HttpCode(200)
  @Post('tabs/:key/finish')
  async finish(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    await this.payments.finish(ctx, key);
    return this.tabs.view(ctx, key);
  }

  @Get('sales')
  list(@CurrentUser() ctx: TenantContext, @Query() query: SalesQueryDto) {
    return this.sales.list(ctx, query);
  }

  @Get('sales/:key')
  sale(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    return this.sales.one(ctx, key);
  }

  @HttpCode(200)
  @Post('sales/:key/refund')
  refund(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosRefundDto,
  ) {
    return this.payments.refund(ctx, key, dto);
  }

  @Roles('admin', 'manager')
  @Get('settings')
  async settings(@CurrentUser() ctx: TenantContext) {
    await this.access.assertOn(ctx.shopId);
    return this.access.settings(ctx.shopId);
  }

  @Roles('admin', 'manager')
  @Put('settings')
  save(@CurrentUser() ctx: TenantContext, @Body() dto: PosSettingsDto) {
    return this.access.save(ctx, dto);
  }
}
