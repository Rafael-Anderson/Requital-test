import {
  Req,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { AllowUnpaidDto } from './dto/allow-unpaid.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { BulkUpdateOrderStatusDto } from './dto/bulk-update-order-status.dto';
import { CreateOrderNoteDto } from './dto/create-order-note.dto';
import { UpdateOrderItemsDto } from './dto/update-order-items.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { UpdateDeliveryFeeDto } from './dto/update-delivery-fee.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import type { Request } from 'express';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';

// No class-level @Roles — every role (including the read-only 'viewer')
// can hit this controller, but mutating routes below are explicitly
// restricted to the roles that are actually allowed to change an order
// ('viewer' excluded from all of them). Explicit per-route rather than
// relying on "no decorator = open", now that a read-only role exists.
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly dataAccess: CustomerDataAccessService,
  ) {}

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get()
  findAll(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListOrdersQueryDto,
  ) {
    return this.ordersService.findAll(ctx, query);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get(':id')
  async findOne(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
  ) {
    const order = await this.ordersService.findOneDetail(ctx, id);
    // Logged only once the order was found and the caller may see it.
    await this.dataAccess.logStaff(
      ctx,
      { resourceType: 'order', resourceId: id },
      req.ip,
    );
    return order;
  }

  // Same read access as the detail fetch above — the timeline is part of
  // viewing an order, not a separate permission tier.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get(':id/history')
  getHistory(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ordersService.getHistory(ctx, id);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post()
  create(@CurrentUser() ctx: TenantContext, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Patch(':id/status')
  updateStatus(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.ordersService.updateStatus(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('unpaid-ok')
  allowUnpaid(@CurrentUser() ctx: TenantContext, @Body() dto: AllowUnpaidDto) {
    return this.ordersService.allowUnpaid(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Patch('bulk-status')
  bulkUpdateStatus(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: BulkUpdateOrderStatusDto,
  ) {
    return this.ordersService.bulkUpdateStatus(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Patch(':id/items')
  updateItems(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderItemsDto,
  ) {
    return this.ordersService.updateItems(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Patch(':id/delivery-fee')
  updateDeliveryFee(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDeliveryFeeDto,
  ) {
    return this.ordersService.updateDeliveryFee(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post(':id/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancel(ctx, id, {
      alsoCancelInShopify: dto?.alsoCancelInShopify === true,
      udoraRefuse:
        dto?.udoraRefuseReason !== undefined
          ? {
              reason: dto.udoraRefuseReason,
              reasonText: dto.udoraRefuseText ?? null,
              commentClient: dto.udoraCommentClient ?? null,
            }
          : undefined,
    });
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post(':id/collect-cash')
  collectCash(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ordersService.collectCash(ctx, id);
  }

  // Staff-only — 'viewer' can still read notes (they come back as part of
  // GET :id, which viewer already has access to), just can't add one.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post(':id/notes')
  addNote(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateOrderNoteDto,
  ) {
    return this.ordersService.addNote(ctx, id, dto);
  }
}
