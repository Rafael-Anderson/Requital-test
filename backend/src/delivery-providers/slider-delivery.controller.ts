import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';
import { SliderDeliveryService } from './slider-delivery.service';
import { CreateSliderDeliveryDto } from './dto/create-slider-delivery.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Same role allow-list as every other order-mutation route (PaymentLinkController,
// OrdersController's own status/cancel) — 'viewer' excluded.
@Roles('admin', 'branch', 'order_manager')
@Controller('orders/:orderId/slider-delivery')
export class SliderDeliveryController {
  constructor(
    private readonly sliderDeliveryService: SliderDeliveryService,
    private readonly dataAccess: CustomerDataAccessService,
  ) {}

  // The Slider tracking popup. Read access like the order detail (viewer
  // included). refresh=1 asks Slider first (GET only, at most once a minute
  // per delivery); open=1 marks the popup's first load, the one that is
  // recorded in the customer data access log (it shows the drop-off address and
  // the recipient's phone), so the popup's auto-refresh does not flood it.
  @Roles('admin', 'branch', 'order_manager', 'viewer')
  @Get('tracking')
  async tracking(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Query('refresh') refresh: string | undefined,
    @Query('open') open: string | undefined,
    @Req() req: Request,
  ) {
    const view = await this.sliderDeliveryService.tracking(
      ctx,
      orderId,
      refresh === '1',
    );
    if (open === '1') {
      await this.dataAccess.logStaff(
        ctx,
        { resourceType: 'order', resourceId: orderId },
        req.ip,
      );
    }
    return view;
  }

  @Post('quote')
  getQuote(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.sliderDeliveryService.getQuote(ctx, orderId);
  }

  @Post()
  dispatch(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: CreateSliderDeliveryDto,
  ) {
    return this.sliderDeliveryService.dispatch(ctx, orderId, dto);
  }

  @Delete()
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.sliderDeliveryService.cancel(ctx, orderId);
  }
}
