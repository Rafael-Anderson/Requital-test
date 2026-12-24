import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { RiderRoute, Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PROOF_MAX_BYTES } from '../storage/storage.service';
import { DeliverStopDto, FailStopDto } from '../drivers/dto/driver-app.dto';
import { OrderOffersService } from './order-offers.service';
import { RiderSettingsService } from './rider-settings.service';
import { RiderLocationService } from './rider-location.service';
import { RiderService } from './rider.service';
import {
  OutletQueryDto,
  PushSubscriptionDto,
  RiderHistoryQueryDto,
  RiderLocationDto,
  RiderOnlineDto,
  RiderReasonDto,
  SendOrderDto,
  UpdateRiderSettingsDto,
} from './dto';

// Staff side: "Send to a rider".
@Controller('order-offers')
@Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
export class OrderOffersController {
  constructor(private readonly offers: OrderOffersService) {}

  // The board asks every few seconds, and a shop's tills share one address.
  @Get()
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  live(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.offers.live(ctx, query.outletId);
  }

  // Riders on the way with an order of this branch, and where they are.
  @Get('on-the-way')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  onTheWay(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.offers.onTheWay(ctx, query.outletId);
  }

  @Get('order/:orderId')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  state(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.offers.stateOf(ctx, orderId);
  }

  @Post()
  send(@CurrentUser() ctx: TenantContext, @Body() dto: SendOrderDto) {
    return this.offers.send(ctx, dto);
  }

  @Post('order/:orderId/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.offers.cancelOffer(ctx, orderId);
  }

  @Post('order/:orderId/take-back')
  takeBack(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.offers.unassign(ctx, orderId);
  }

  @Post('order/:orderId/ready')
  ready(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.offers.markReady(ctx, orderId);
  }
}

@Controller('rider-settings')
@Roles('admin', 'manager')
export class RiderSettingsController {
  constructor(private readonly settings: RiderSettingsService) {}

  @Get()
  get(@CurrentUser() ctx: TenantContext, @Query() query: OutletQueryDto) {
    return this.settings.get(ctx, query.outletId);
  }

  @Put()
  update(
    @CurrentUser() ctx: TenantContext,
    @Query() query: OutletQueryDto,
    @Body() dto: UpdateRiderSettingsDto,
  ) {
    return this.settings.update(ctx, query.outletId, dto);
  }
}

// The rider's own work: the web interface today, a native app later.
@Controller('rider')
@RiderRoute()
export class RiderController {
  constructor(private readonly rider: RiderService) {}

  @Get('me')
  me(@CurrentUser() ctx: TenantContext) {
    return this.rider.me(ctx);
  }

  @Put('online')
  online(@CurrentUser() ctx: TenantContext, @Body() dto: RiderOnlineDto) {
    return this.rider.setOnline(ctx, dto.online);
  }

  // Polled. Riders waiting at one shop share its address.
  @Get('offers')
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  offers(@CurrentUser() ctx: TenantContext) {
    return this.rider.openOffers(ctx);
  }

  @Post('offers/:id/accept')
  accept(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.rider.accept(ctx, id);
  }

  @Post('offers/:id/decline')
  decline(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RiderReasonDto,
  ) {
    return this.rider.decline(ctx, id, dto.reason);
  }

  @Get('orders')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  orders(@CurrentUser() ctx: TenantContext) {
    return this.rider.orders(ctx);
  }

  @Get('history')
  history(
    @CurrentUser() ctx: TenantContext,
    @Query() query: RiderHistoryQueryDto,
  ) {
    return this.rider.history(ctx, query.page);
  }

  @Get('cash')
  cash(@CurrentUser() ctx: TenantContext) {
    return this.rider.cashSummary(ctx);
  }

  @Put('push')
  pushOn(@CurrentUser() ctx: TenantContext, @Body() dto: PushSubscriptionDto) {
    return this.rider.pushOn(ctx, dto);
  }

  @Delete('push')
  pushOff(@CurrentUser() ctx: TenantContext) {
    return this.rider.pushOff(ctx);
  }

  @Post('push/test')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  pushTest(@CurrentUser() ctx: TenantContext) {
    return this.rider.pushTest(ctx);
  }

  @Post('orders/:stopId/pickup')
  pickup(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
  ) {
    return this.rider.pickup(ctx, stopId);
  }

  @Post('orders/:stopId/hand-back')
  handBack(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
    @Body() dto: RiderReasonDto,
  ) {
    return this.rider.handBack(ctx, stopId, dto.reason);
  }

  @Post('orders/:stopId/code')
  code(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
  ) {
    return this.rider.sendCode(ctx, stopId);
  }

  @Post('orders/:stopId/photo')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: PROOF_MAX_BYTES, files: 1, fields: 0, parts: 2 },
    }),
  )
  photo(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.rider.uploadPhoto(ctx, stopId, file);
  }

  @Post('orders/:stopId/deliver')
  deliver(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
    @Body() dto: DeliverStopDto,
  ) {
    return this.rider.deliver(ctx, stopId, dto);
  }

  @Post('orders/:stopId/fail')
  fail(
    @CurrentUser() ctx: TenantContext,
    @Param('stopId', ParseIntPipe) stopId: number,
    @Body() dto: FailStopDto,
  ) {
    return this.rider.fail(ctx, stopId, dto);
  }

  @Post('location')
  trackOn(@CurrentUser() ctx: TenantContext) {
    return this.rider.trackOn(ctx);
  }

  @Delete('location')
  trackOff(@CurrentUser() ctx: TenantContext) {
    return this.rider.trackOff(ctx);
  }
}

// The phone app itself, also with the screen off: the only thing it holds then is the
// key from POST /rider/location, which reports a place and opens nothing.
@Controller('rider-location')
export class RiderLocationController {
  constructor(private readonly location: RiderLocationService) {}

  // Several riders can share one address.
  @Post()
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  report(
    @Headers('x-track-key') key: string | undefined,
    @Body() dto: RiderLocationDto,
  ) {
    return this.location.report(key, dto);
  }
}
