import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { DeliveryRunsService } from './delivery-runs.service';
import { DriverLinksService } from './driver-links.service';
import { DriverCashService } from './driver-cash.service';
import {
  AddStopsDto,
  CashReceivedDto,
  CashReconciliationQueryDto,
  CreateDeliveryRunDto,
  ListDeliveryRunsQueryDto,
  ReadyOrdersQueryDto,
  ReorderStopsDto,
  SetDeliveryPhotoVisibilityDto,
  UpdateDeliveryRunDto,
} from './dto/delivery-run.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { RequiresVerifiedEmail } from '../auth/decorators/requires-verified-email.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

@Roles('admin', 'branch')
@Controller('delivery-runs')
export class DeliveryRunsController {
  constructor(
    private readonly runs: DeliveryRunsService,
    private readonly links: DriverLinksService,
    private readonly cash: DriverCashService,
  ) {}

  @Roles('admin', 'manager', 'branch')
  @Get()
  findAll(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListDeliveryRunsQueryDto,
  ) {
    return this.runs.findAll(ctx, query);
  }

  // Declared before ':id' so these literal segments are not read as an id.
  @Roles('admin', 'manager', 'branch')
  @Get('ready-orders')
  readyOrders(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ReadyOrdersQueryDto,
  ) {
    return this.runs.readyOrders(ctx, query);
  }

  @Roles('admin', 'manager', 'branch')
  @Get('cash-reconciliation')
  reconciliation(
    @CurrentUser() ctx: TenantContext,
    @Query() query: CashReconciliationQueryDto,
  ) {
    return this.runs.reconciliation(ctx, query);
  }

  // Cash each driver still holds, and recording what they hand in.
  @Roles('admin', 'manager', 'branch')
  @Get('cash-held')
  cashHeld(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ReadyOrdersQueryDto,
  ) {
    return this.cash.held(ctx, query.outletId);
  }

  @Roles('admin', 'manager', 'branch')
  @Post('cash-received')
  cashReceived(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: CashReceivedDto,
  ) {
    return this.cash.receive(ctx, dto);
  }

  // The delivery photo of one order, for the order screen.
  @Roles('admin', 'manager', 'branch', 'cashier')
  @Get('by-order/:orderId/photo')
  orderPhoto(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.runs.getOrderPhoto(ctx, orderId);
  }

  // Hide the photo from the buyer on one order, or show it again.
  @Roles('admin', 'manager', 'branch')
  @Put('by-order/:orderId/photo-visibility')
  setOrderPhotoVisibility(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: SetDeliveryPhotoVisibilityDto,
  ) {
    return this.runs.setPhotoHidden(ctx, orderId, dto.hidden);
  }

  @Roles('admin', 'manager', 'branch')
  @Get(':id/sheet')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  sheet(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.runs.renderSheet(ctx, id);
  }

  // Proof-of-delivery photo: private, never a public URL. Staff only, tenant and
  // outlet scoped; never cached, never sniffed, locked down as a document.
  @Roles('admin', 'manager', 'branch', 'cashier')
  @Get(':id/stops/:stopId/proof-photo')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async proofPhoto(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('stopId', ParseIntPipe) stopId: number,
  ) {
    const bytes = await this.runs.getProofPhoto(ctx, id, stopId);
    return new StreamableFile(bytes, { type: 'image/jpeg' });
  }

  @Roles('admin', 'manager', 'branch')
  @Get(':id')
  findOne(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.runs.findOne(ctx, id);
  }

  @Roles('admin', 'manager', 'branch')
  @Post()
  create(@CurrentUser() ctx: TenantContext, @Body() dto: CreateDeliveryRunDto) {
    return this.runs.create(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Patch(':id')
  update(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDeliveryRunDto,
  ) {
    return this.runs.update(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Post(':id/stops')
  addStops(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddStopsDto,
  ) {
    return this.runs.addStops(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Put(':id/stops/order')
  reorder(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReorderStopsDto,
  ) {
    return this.runs.reorder(ctx, id, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Delete(':id/stops/:stopId')
  removeStop(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('stopId', ParseIntPipe) stopId: number,
  ) {
    return this.runs.removeStop(ctx, id, stopId);
  }

  @Roles('admin', 'manager', 'branch')
  @Post(':id/dispatch')
  dispatch(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    // The response carries `issuedLink`: the only time the secret URL is shown.
    return this.links.dispatchWithLink(ctx, id);
  }

  @Roles('admin', 'manager', 'branch')
  @Post(':id/link')
  async issueLink(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const { url, expiresAt } = await this.links.issue(ctx, id);
    return { url, expiresAt };
  }

  @Roles('admin', 'manager', 'branch')
  @Delete(':id/link')
  revokeLink(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.links.revoke(ctx, id);
  }

  // Messages an arbitrary phone number from Requital's shared WhatsApp number,
  // so it needs a verified staff email like the other outward-facing actions.
  @Roles('admin', 'manager', 'branch')
  @Post(':id/link/send')
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({ action: 'sending a driver link by WhatsApp' })
  sendLink(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.links.sendWhatsApp(ctx, id);
  }

  @Roles('admin', 'manager', 'branch')
  @Post(':id/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.runs.cancel(ctx, id);
  }
}
