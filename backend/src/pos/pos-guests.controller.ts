import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PracticeGuard } from './practice/practice.guard';
import { PosBookingsService } from './pos-bookings.service';
import { PosGuestsService } from './pos-guests.service';
import { OutletQueryDto } from './pos.dto';
import {
  BookingDayDto,
  BookingsQueryDto,
  BookingStatusDto,
  BookingTableDto,
  BookTableDto,
  CodesDto,
  GuestCallDto,
  GuestMenuDto,
  GuestOrderDto,
  GuestOrdersQueryDto,
  KioskOrderDto,
  RefuseDto,
  SeatBookingDto,
  StaffBookingDto,
  TimesQueryDto,
  TokenQueryDto,
} from './pos-guests.dto';

// A whole restaurant shares one internet address, so these are per address and generous;
// the limits per table and per phone number are in the services.
const ORDERS = { default: { limit: 90, ttl: 60000 } };
const BOOKINGS = { default: { limit: 10, ttl: 60000 } };

// Guests, without an account. The token in the address names one table, one kiosk or one
// booking of the shop in the address, and nothing else.
@Controller('public/:shopSlug')
export class PosPublicController {
  constructor(
    private readonly guests: PosGuestsService,
    private readonly bookings: PosBookingsService,
  ) {}

  @Public()
  @Get('table')
  table(@Param('shopSlug') slug: string, @Query() q: TokenQueryDto) {
    return this.guests.tableMenu(slug, q.token);
  }

  @Public()
  @Get('table/orders')
  tableOrders(
    @Param('shopSlug') slug: string,
    @Query() q: GuestOrdersQueryDto,
  ) {
    return this.guests.tableOrders(slug, q.token, q.keys);
  }

  @Throttle(ORDERS)
  @Public()
  @HttpCode(200)
  @Post('table/orders')
  order(
    @Param('shopSlug') slug: string,
    @Query() q: TokenQueryDto,
    @Body() dto: GuestOrderDto,
  ) {
    return this.guests.tableOrder(slug, q.token, dto);
  }

  @Throttle(ORDERS)
  @Public()
  @HttpCode(200)
  @Post('table/call')
  call(
    @Param('shopSlug') slug: string,
    @Query() q: TokenQueryDto,
    @Body() dto: GuestCallDto,
  ) {
    return this.guests.call(slug, q.token, dto);
  }

  @Public()
  @Get('kiosk')
  kiosk(@Param('shopSlug') slug: string, @Query() q: TokenQueryDto) {
    return this.guests.kioskMenu(slug, q.token);
  }

  @Throttle(ORDERS)
  @Public()
  @HttpCode(200)
  @Post('kiosk/orders')
  kioskOrder(
    @Param('shopSlug') slug: string,
    @Query() q: TokenQueryDto,
    @Body() dto: KioskOrderDto,
  ) {
    return this.guests.kioskOrder(slug, q.token, dto);
  }

  @Public()
  @Get('booking')
  booking(@Param('shopSlug') slug: string) {
    return this.bookings.info(slug);
  }

  @Public()
  @Get('booking/times')
  times(@Param('shopSlug') slug: string, @Query() q: TimesQueryDto) {
    return this.bookings.times(slug, q);
  }

  @Throttle(BOOKINGS)
  @Public()
  @HttpCode(200)
  @Post('booking')
  book(@Param('shopSlug') slug: string, @Body() dto: BookTableDto) {
    return this.bookings.book(slug, dto);
  }

  @Public()
  @Get('booking/mine')
  mine(@Param('shopSlug') slug: string, @Query() q: TokenQueryDto) {
    return this.bookings.mine(slug, q.token);
  }

  @Throttle(BOOKINGS)
  @Public()
  @HttpCode(200)
  @Post('booking/cancel')
  cancel(@Param('shopSlug') slug: string, @Query() q: TokenQueryDto) {
    return this.bookings.cancelMine(slug, q.token);
  }
}

const SELLERS = [
  'admin',
  'manager',
  'branch',
  'order_manager',
  'cashier',
] as const;

// The staff's side of the same.
@Roles(...SELLERS)
@UseGuards(PracticeGuard)
@Controller('pos')
export class PosGuestsController {
  constructor(
    private readonly guests: PosGuestsService,
    private readonly bookings: PosBookingsService,
  ) {}

  // What asks for somebody: orders and calls from the tables, and who comes soon.
  @Roles(...SELLERS, 'waiter')
  @Get('guests')
  async list(@CurrentUser() ctx: TenantContext, @Query() q: OutletQueryDto) {
    const requests = await this.guests.waiting(ctx, q.outletId);
    return {
      requests,
      bookings: await this.bookings.soon(ctx, q.outletId),
    };
  }

  @Roles(...SELLERS, 'waiter')
  @HttpCode(200)
  @Post('guests/:id/accept')
  accept(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.guests.accept(ctx, id);
  }

  @Roles(...SELLERS, 'waiter')
  @HttpCode(200)
  @Post('guests/:id/refuse')
  refuse(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RefuseDto,
  ) {
    return this.guests.refuse(ctx, id, dto.reason);
  }

  @Roles(...SELLERS, 'waiter')
  @HttpCode(200)
  @Post('guests/:id/done')
  done(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.guests.done(ctx, id);
  }

  @Roles('admin', 'manager', 'branch')
  @HttpCode(200)
  @Post('codes')
  codes(@CurrentUser() ctx: TenantContext, @Body() dto: CodesDto) {
    return this.guests.makeCodes(ctx, dto.outletId);
  }

  @Roles('admin', 'manager', 'branch')
  @HttpCode(200)
  @Post('codes/table/:id')
  newTableCode(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.guests.newTableCode(ctx, id);
  }

  @Roles('admin', 'manager', 'branch')
  @HttpCode(200)
  @Post('codes/kiosk')
  newKioskCode(@CurrentUser() ctx: TenantContext, @Body() dto: CodesDto) {
    return this.guests.newKioskCode(ctx, dto.outletId);
  }

  @Roles('admin', 'manager')
  @Get('guest-menu')
  guestMenu(@CurrentUser() ctx: TenantContext) {
    return this.guests.guestMenu(ctx);
  }

  @Roles('admin', 'manager')
  @Put('guest-menu')
  saveGuestMenu(@CurrentUser() ctx: TenantContext, @Body() dto: GuestMenuDto) {
    return this.guests.saveGuestMenu(ctx, dto);
  }

  @Get('bookings')
  bookingsOf(@CurrentUser() ctx: TenantContext, @Query() q: BookingsQueryDto) {
    return this.bookings.day(ctx, q.outletId, q.day);
  }

  @HttpCode(200)
  @Post('bookings')
  addBooking(@CurrentUser() ctx: TenantContext, @Body() dto: StaffBookingDto) {
    return this.bookings.add(ctx, dto);
  }

  @Put('bookings/day')
  closeDay(@CurrentUser() ctx: TenantContext, @Body() dto: BookingDayDto) {
    return this.bookings.closeDay(ctx, dto);
  }

  @HttpCode(200)
  @Post('bookings/:id/status')
  status(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BookingStatusDto,
  ) {
    return this.bookings.setStatus(ctx, id, dto.status);
  }

  @Put('bookings/:id/table')
  bookingTable(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BookingTableDto,
  ) {
    return this.bookings.setTable(ctx, id, dto.tableId);
  }

  @Roles(...SELLERS, 'waiter')
  @HttpCode(200)
  @Post('bookings/:id/seat')
  seat(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SeatBookingDto,
  ) {
    return this.bookings.seat(ctx, id, dto);
  }
}
