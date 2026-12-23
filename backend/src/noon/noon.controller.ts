import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import {
  MapNoonWarehouseDto,
  NoonBulkSendDto,
  NoonInvoiceDto,
  NoonSettingsDto,
  NoonShipmentDto,
  NoonSyncDto,
  SaveNoonKeyDto,
  SaveNoonListingDto,
} from './dto/noon.dto';
import { NoonCatalogService } from './noon-catalog.service';
import { NoonConnectionsService } from './noon-connections.service';
import { NoonOrdersService } from './noon-orders.service';

// The API key noon sends on every webhook call (the warehouse "API Key" field).
// TODO-CONFIRM (noon): the header name is not documented; these are accepted.
export function presentedNoonKey(headers: Request['headers']): string | null {
  for (const name of ['x-api-key', 'x-noon-api-key', 'api-key', 'apikey']) {
    const v = headers[name];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  const auth = headers.authorization;
  if (typeof auth === 'string') {
    const m = /^(?:Bearer|Token|ApiKey)\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1].trim();
  }
  return null;
}

@Controller('noon')
export class NoonController {
  constructor(
    private readonly connections: NoonConnectionsService,
    private readonly catalog: NoonCatalogService,
    private readonly orders: NoonOrdersService,
  ) {}

  // Always 200 with the same body: noon must get a 2xx even for a payload we
  // refuse (its docs), and a caller learns nothing about which tokens exist.
  @Public()
  @Post('webhook/:token')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async webhook(
    @Param('token') token: string,
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    await this.orders.receive(token, presentedNoonKey(req.headers), body);
    return { ok: true };
  }

  @Roles('admin')
  @Get('status')
  status(@CurrentUser() ctx: TenantContext) {
    return this.connections.status(ctx);
  }

  @Roles('admin')
  @Put('key')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  saveKey(@CurrentUser() ctx: TenantContext, @Body() dto: SaveNoonKeyDto) {
    return this.connections.saveKey(ctx, dto);
  }

  @Roles('admin')
  @Patch('settings')
  settings(@CurrentUser() ctx: TenantContext, @Body() dto: NoonSettingsDto) {
    return this.connections.updateSettings(ctx, dto);
  }

  @Roles('admin')
  @Post('test')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() ctx: TenantContext) {
    return this.connections.testConnection(ctx);
  }

  @Roles('admin')
  @Put('warehouses/:code')
  mapWarehouse(
    @CurrentUser() ctx: TenantContext,
    @Param('code') code: string,
    @Body() dto: MapNoonWarehouseDto,
  ) {
    return this.connections.mapWarehouse(ctx, code, dto.outletId ?? null);
  }

  @Roles('admin')
  @Post('webhook-credentials')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  webhookCredentials(@CurrentUser() ctx: TenantContext) {
    return this.connections.regenerateWebhook(ctx);
  }

  @Roles('admin')
  @Delete()
  disconnect(@CurrentUser() ctx: TenantContext) {
    return this.connections.disconnect(ctx);
  }

  @Roles('admin')
  @Get('products')
  products(@CurrentUser() ctx: TenantContext) {
    return this.catalog.productTable(ctx);
  }

  @Roles('admin')
  @Post('products/bulk-send')
  bulkSend(@CurrentUser() ctx: TenantContext, @Body() dto: NoonBulkSendDto) {
    return this.catalog.bulkSend(ctx, dto.productIds);
  }

  @Roles('admin')
  @Get('products/:productId')
  listing(
    @CurrentUser() ctx: TenantContext,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.catalog.listing(ctx, productId);
  }

  @Roles('admin')
  @Put('products/:productId')
  saveListing(
    @CurrentUser() ctx: TenantContext,
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: SaveNoonListingDto,
  ) {
    return this.catalog.saveListing(ctx, productId, dto);
  }

  @Roles('admin')
  @Post('products/:productId/push')
  push(
    @CurrentUser() ctx: TenantContext,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.catalog.pushProduct(ctx, productId);
  }

  @Roles('admin')
  @Post('products/:productId/refresh')
  refresh(
    @CurrentUser() ctx: TenantContext,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.catalog.refreshReview(ctx, productId);
  }

  @Roles('admin')
  @Get('categories')
  categories(@CurrentUser() ctx: TenantContext, @Query('q') q?: string) {
    return this.catalog.categories(ctx, (q ?? '').slice(0, 100));
  }

  @Roles('admin')
  @Get('categories/:code/attributes')
  attributes(@CurrentUser() ctx: TenantContext, @Param('code') code: string) {
    return this.catalog.categoryAttributes(ctx, code);
  }

  @Roles('admin')
  @Post('sync/prices')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async syncPrices(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: NoonSyncDto,
  ) {
    await this.connections.assertAvailable(ctx.shopId);
    return this.catalog.syncPrices(ctx.shopId, dto.force === true);
  }

  @Roles('admin')
  @Post('sync/stock')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async syncStock(@CurrentUser() ctx: TenantContext, @Body() dto: NoonSyncDto) {
    await this.connections.assertAvailable(ctx.shopId);
    return this.catalog.syncStock(ctx.shopId, { force: dto.force === true });
  }

  @Roles('admin')
  @Get('orders')
  recentOrders(@CurrentUser() ctx: TenantContext) {
    return this.orders.recentOrders(ctx);
  }

  @Roles('admin')
  @Post('orders/:orderNr/retry')
  retry(@CurrentUser() ctx: TenantContext, @Param('orderNr') orderNr: string) {
    return this.orders.retryImport(ctx, orderNr);
  }

  @Roles('admin')
  @Get('log')
  async log(@CurrentUser() ctx: TenantContext) {
    await this.connections.assertAvailable(ctx.shopId);
    return this.connections.recentLog(ctx.shopId);
  }

  // The order modal's noon panel and its shipment actions.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Get('order/:orderId')
  orderPanel(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.orders.orderPanel(ctx, orderId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('order/:orderId/shipment')
  createShipment(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: NoonShipmentDto,
  ) {
    return this.orders.createShipment(ctx, orderId, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Delete('order/:orderId/shipment')
  cancelShipment(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.orders.cancelShipment(ctx, orderId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('order/:orderId/invoice')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  uploadInvoice(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: NoonInvoiceDto,
  ) {
    return this.orders.uploadInvoice(ctx, orderId, dto);
  }
}
