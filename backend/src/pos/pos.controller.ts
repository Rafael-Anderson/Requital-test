import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PracticeGuard } from './practice/practice.guard';
import { PosAccessService } from './pos-access.service';
import { PosCatalogueService } from './pos-catalogue.service';
import { PosChoicesService } from './pos-choices.service';
import { PosCreditService } from './pos-credit.service';
import { PosKitchenService } from './pos-kitchen.service';
import { PosPriceListsService } from './pos-price-lists.service';
import { PosPaymentsService } from './pos-payments.service';
import { PosSalesService } from './pos-sales.service';
import { PosShiftsService } from './pos-shifts.service';
import { PosTablesService } from './pos-tables.service';
import { PosTabsService } from './pos-tabs.service';
import {
  CallCourseDto,
  CashMoveDto,
  ChoiceGroupDto,
  CloseTillDto,
  CountsDto,
  DayQueryDto,
  GiftCodeDto,
  JoinTabDto,
  KitchenItemsDto,
  KitchenQueryDto,
  KitchenReadyDto,
  OpenTableDto,
  OpenTillDto,
  PlanDto,
  PriceListDto,
  SplitTabDto,
  StationsDto,
  TabTablesDto,
  TillChangeDto,
  TillDto,
  CustomerSearchDto,
  OutletQueryDto,
  PosPaymentDto,
  PosReasonDto,
  PosRefundDto,
  PosSettingsDto,
  PosStepsDto,
  SalesQueryDto,
} from './pos.dto';

const WITH_WAITER = [
  'admin',
  'manager',
  'branch',
  'order_manager',
  'cashier',
  'waiter',
] as const;

const KITCHEN = [
  'admin',
  'manager',
  'branch',
  'order_manager',
  'cashier',
  'kitchen',
] as const;

@Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
@UseGuards(PracticeGuard)
@Controller('pos')
export class PosController {
  constructor(
    private readonly access: PosAccessService,
    private readonly catalogue: PosCatalogueService,
    private readonly tabs: PosTabsService,
    private readonly payments: PosPaymentsService,
    private readonly credit: PosCreditService,
    private readonly sales: PosSalesService,
    private readonly shifts: PosShiftsService,
    private readonly tables: PosTablesService,
    private readonly choices: PosChoicesService,
    private readonly priceLists: PosPriceListsService,
    private readonly kitchen: PosKitchenService,
  ) {}

  @Roles(...WITH_WAITER, 'kitchen')
  @Get('start')
  start(@CurrentUser() ctx: TenantContext) {
    return this.access.start(ctx);
  }

  @Roles(...WITH_WAITER)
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

  @Roles(...WITH_WAITER)
  @Get('tabs')
  open(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.tabs.open(ctx, query.outletId);
  }

  @Roles(...WITH_WAITER)
  @Get('tabs/:key')
  one(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    return this.tabs.view(ctx, key);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/steps')
  steps(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosStepsDto,
  ) {
    return this.tabs.apply(ctx, key, dto);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosReasonDto,
  ) {
    return this.tabs.cancel(ctx, key, dto.reason);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/payments')
  pay(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: PosPaymentDto,
  ) {
    return this.payments.pay(ctx, key, dto);
  }

  @Roles(...WITH_WAITER)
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

  // Gift card and store credit, when this shop and this customer have them.
  @Roles(...WITH_WAITER)
  @Get('tabs/:key/ways')
  ways(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    return this.credit.ways(ctx, key);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('gift-card')
  giftCard(@CurrentUser() ctx: TenantContext, @Body() dto: GiftCodeDto) {
    return this.credit.giftCard(ctx, dto.code);
  }

  // Paid, but the sale was not finished (the connection broke in between).
  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/finish')
  async finish(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    await this.payments.finish(ctx, key);
    return this.tabs.view(ctx, key);
  }

  // ---------------------------------------------------------- tables

  @Roles(...WITH_WAITER)
  @Get('plan')
  plan(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.tables.plan(ctx, query.outletId);
  }

  @Roles('admin', 'manager', 'branch')
  @Put('plan')
  savePlan(@CurrentUser() ctx: TenantContext, @Body() dto: PlanDto) {
    return this.tables.savePlan(ctx, dto);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tables/:id/open')
  openTable(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OpenTableDto,
  ) {
    return this.tables.openTable(ctx, id, dto);
  }

  @Roles(...WITH_WAITER)
  @Put('tabs/:key/tables')
  setTables(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: TabTablesDto,
  ) {
    return this.tables.setTables(ctx, key, dto.tableIds);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/split')
  split(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: SplitTabDto,
  ) {
    return this.tables.split(ctx, key, dto);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/join')
  join(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: JoinTabDto,
  ) {
    return this.tables.join(ctx, key, dto.from);
  }

  // ------------------------------- kitchen and bar

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/send')
  send(@CurrentUser() ctx: TenantContext, @Param('key') key: string) {
    return this.tabs.send(ctx, key);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('tabs/:key/course')
  callCourse(
    @CurrentUser() ctx: TenantContext,
    @Param('key') key: string,
    @Body() dto: CallCourseDto,
  ) {
    return this.tabs.callCourse(ctx, key, dto.course);
  }

  @Roles(...WITH_WAITER)
  @Get('ready')
  pickUps(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.kitchen.pickUps(ctx, query.outletId);
  }

  @Roles(...WITH_WAITER)
  @HttpCode(200)
  @Post('ready/served')
  served(@CurrentUser() ctx: TenantContext, @Body() dto: KitchenItemsDto) {
    return this.kitchen.served(ctx, dto.outletId, dto.ids);
  }

  @Roles(...KITCHEN)
  @Get('kitchen')
  board(@CurrentUser() ctx: TenantContext, @Query() query: KitchenQueryDto) {
    return this.kitchen.board(ctx, query.outletId, query.stationId);
  }

  @Roles(...KITCHEN)
  @HttpCode(200)
  @Post('kitchen/ready')
  ready(@CurrentUser() ctx: TenantContext, @Body() dto: KitchenReadyDto) {
    return this.kitchen.ready(ctx, dto.outletId, dto.ids, dto.ready);
  }

  @Roles(...KITCHEN)
  @HttpCode(200)
  @Post('kitchen/seen')
  seen(@CurrentUser() ctx: TenantContext, @Body() dto: KitchenItemsDto) {
    return this.kitchen.seen(ctx, dto.outletId, dto.ids);
  }

  @Roles('admin', 'manager')
  @Get('stations')
  stations(@CurrentUser() ctx: TenantContext) {
    return this.kitchen.list(ctx);
  }

  @Roles('admin', 'manager')
  @Put('stations')
  saveStations(@CurrentUser() ctx: TenantContext, @Body() dto: StationsDto) {
    return this.kitchen.saveStations(ctx, dto);
  }

  // ------------------------------- set menus and extras

  @Roles('admin', 'manager')
  @Get('choices')
  choiceList(@CurrentUser() ctx: TenantContext) {
    return this.choices.list(ctx);
  }

  @Roles('admin', 'manager')
  @Post('choices')
  addChoice(@CurrentUser() ctx: TenantContext, @Body() dto: ChoiceGroupDto) {
    return this.choices.save(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Put('choices/:id')
  changeChoice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChoiceGroupDto,
  ) {
    return this.choices.save(ctx, dto, id);
  }

  @Roles('admin', 'manager')
  @Delete('choices/:id')
  removeChoice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.choices.remove(ctx, id);
  }

  // ------------------------------- special price lists

  @Roles('admin', 'manager')
  @Get('price-lists')
  priceListList(@CurrentUser() ctx: TenantContext) {
    return this.priceLists.list(ctx);
  }

  @Roles('admin', 'manager')
  @Post('price-lists')
  addPriceList(@CurrentUser() ctx: TenantContext, @Body() dto: PriceListDto) {
    return this.priceLists.save(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Put('price-lists/:id')
  changePriceList(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PriceListDto,
  ) {
    return this.priceLists.save(ctx, dto, id);
  }

  @Roles('admin', 'manager')
  @Delete('price-lists/:id')
  removePriceList(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.priceLists.remove(ctx, id);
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

  @Roles(...WITH_WAITER)
  @Get('tills')
  tills(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.shifts.tills(ctx, query.outletId);
  }

  @Roles('admin', 'manager', 'branch')
  @Post('tills')
  addTill(@CurrentUser() ctx: TenantContext, @Body() dto: TillDto) {
    return this.shifts.addTill(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Put('tills/:id')
  changeTill(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TillChangeDto,
  ) {
    return this.shifts.changeTill(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('shifts')
  openTill(@CurrentUser() ctx: TenantContext, @Body() dto: OpenTillDto) {
    return this.shifts.open(ctx, dto);
  }

  @Get('shifts/:id')
  report(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.shifts.report(ctx, id);
  }

  @HttpCode(200)
  @Post('shifts/:id/moves')
  move(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CashMoveDto,
  ) {
    return this.shifts.move(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('shifts/:id/check')
  check(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CountsDto,
  ) {
    return this.shifts.check(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('shifts/:id/close')
  closeTill(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CloseTillDto,
  ) {
    return this.shifts.close(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Get('day')
  day(@CurrentUser() ctx: TenantContext, @Query() query: DayQueryDto) {
    return this.shifts.day(ctx, query.outletId, query.date);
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
