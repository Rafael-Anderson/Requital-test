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
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  type RawBodyRequest,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { Public } from '../auth/decorators/public.decorator';
import {
  PlatformAdminGuard,
  type PlatformAdminContext,
} from '../platform-auth/guards/platform-admin.guard';
import { CurrentPlatformAdmin } from '../platform-auth/decorators/current-platform-admin.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PROOF_MAX_BYTES } from '../storage/storage.service';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';
import {
  ConnectUdoraDto,
  LinkUdoraShopDto,
  ReplaceUdoraCredentialsDto,
  UdoraPhotoDto,
  UpdateUdoraLinkDto,
} from './dto/udora.dto';
import { UdoraOrdersService } from './udora-orders.service';
import { UdoraConnectionsService } from './udora-connections.service';
import { UdoraPreviewService } from './udora-preview.service';
import { UdoraSyncService } from './udora-sync.service';
import {
  UdoraWebhookMalformed,
  UdoraWebhookNotFound,
  UdoraWebhookRejected,
  UdoraWebhooksService,
} from './udora-webhooks.service';

@Controller('udora')
export class UdoraController {
  constructor(
    private readonly connections: UdoraConnectionsService,
    private readonly sync: UdoraSyncService,
    private readonly orders: UdoraOrdersService,
    private readonly webhooks: UdoraWebhooksService,
    private readonly preview: UdoraPreviewService,
    private readonly dataAccess: CustomerDataAccessService,
  ) {}

  // ---- Integrations > Sales channels (admin only) -----------------------------
  @Roles('admin')
  @Get()
  view(@CurrentUser() ctx: TenantContext) {
    return this.connections.view(ctx);
  }

  // Adds a connection (one API token = one Udora holding).
  @Roles('admin')
  @Post('connections')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  add(@CurrentUser() ctx: TenantContext, @Body() dto: ConnectUdoraDto) {
    return this.connections.addConnection(ctx, dto);
  }

  @Roles('admin')
  @Put('connections/:id/credentials')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  replace(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReplaceUdoraCredentialsDto,
  ) {
    return this.connections.replaceCredentials(ctx, id, dto);
  }

  // The Udora shops this connection's token sees, and where each is linked.
  @Roles('admin')
  @Get('connections/:id/shops')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  shops(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.connections.listShops(ctx, id);
  }

  @Roles('admin')
  @Post('connections/:id/links')
  link(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LinkUdoraShopDto,
  ) {
    return this.connections.linkShop(ctx, id, dto);
  }

  @Roles('admin')
  @Post('connections/:id/test')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.connections.testConnection(ctx, id);
  }

  @Roles('admin')
  @Post('connections/:id/disconnect')
  @HttpCode(200)
  disconnect(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.connections.disconnect(ctx, id);
  }

  // Display name, outlet and the per-shop write-back switch.
  @Roles('admin')
  @Patch('links/:linkId')
  updateLink(
    @CurrentUser() ctx: TenantContext,
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body() dto: UpdateUdoraLinkDto,
  ) {
    return this.connections.updateLink(ctx, linkId, dto);
  }

  @Roles('admin')
  @Delete('links/:linkId')
  unlink(
    @CurrentUser() ctx: TenantContext,
    @Param('linkId', ParseIntPipe) linkId: number,
  ) {
    return this.connections.unlink(ctx, linkId);
  }

  @Roles('admin')
  @Post('links/:linkId/sync')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async syncNow(
    @CurrentUser() ctx: TenantContext,
    @Param('linkId', ParseIntPipe) linkId: number,
  ) {
    await this.connections.assertAvailable(ctx.shopId);
    await this.connections.ownLink(ctx.shopId, linkId);
    return this.sync.pollLink(ctx.shopId, linkId, { manual: true });
  }

  // Part C: read-only. Logged in the customer-data access log.
  @Roles('admin')
  @Post('links/:linkId/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  async runPreview(
    @CurrentUser() ctx: TenantContext,
    @Param('linkId', ParseIntPipe) linkId: number,
    @Req() req: Request,
  ) {
    await this.connections.assertAvailable(ctx.shopId);
    const out = await this.preview.preview(ctx.shopId, linkId);
    await this.dataAccess.logStaff(
      ctx,
      { resourceType: 'udora_preview', resourceId: linkId },
      req.ip,
    );
    return out;
  }

  // The linked Udora shops, for the orders Source filter (every role that sees
  // orders; names and Udora ids only).
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('filter-shops')
  filterShops(@CurrentUser() ctx: TenantContext) {
    return this.connections.filterShops(ctx.shopId);
  }

  // ---- order detail (scoped through OrdersService.findOne) ----------------
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('orders/:orderId')
  panel(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.orders.panel(ctx, orderId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('orders/:orderId/photo')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: PROOF_MAX_BYTES, files: 1, fields: 4, parts: 6 },
    }),
  )
  photo(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UdoraPhotoDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.orders.uploadPhoto(
      ctx,
      orderId,
      dto.type,
      file,
      dto.useDriverProof === true,
    );
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Post('orders/:orderId/writeback/:kind/retry')
  @HttpCode(200)
  retry(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('kind') kind: string,
  ) {
    return this.orders.retry(ctx, orderId, kind);
  }

  // ---- the webhook (public; the per-shop URL token is the routing key) ----
  // 404 unknown token (same as no route), 401 a bad or missing signature when a
  // secret is on file or a Udora shop not linked under this connection, 400 not
  // a Udora event, 200 otherwise (processed after).
  @Public()
  @Post('webhook/:token')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async webhook(
    @Param('token') token: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ) {
    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
    try {
      await this.webhooks.receive({
        token,
        rawBody: raw,
        headers: req.headers,
      });
    } catch (e) {
      if (e instanceof UdoraWebhookNotFound) {
        res.status(404).json({ statusCode: 404, message: 'Not Found' });
        return;
      }
      if (e instanceof UdoraWebhookRejected) {
        res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
        return;
      }
      if (e instanceof UdoraWebhookMalformed) {
        res.status(400).json({ statusCode: 400, message: 'Bad Request' });
        return;
      }
      throw e;
    }
    res.status(200).json({ received: true });
  }
}

// Requital staff (platform tier): the same read-only Preview on any shop's
// linked Udora shop, e.g. while helping a merchant. PlatformAdminGuard 404s
// every failure; the platform CSRF covers the platform-admin prefix.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/shops/:shopId/udora')
export class UdoraPlatformController {
  constructor(
    private readonly connections: UdoraConnectionsService,
    private readonly preview: UdoraPreviewService,
    private readonly dataAccess: CustomerDataAccessService,
  ) {}

  // The shop's linked Udora shops (no credentials, ever).
  @Get()
  async list(@Param('shopId', ParseIntPipe) shopId: number) {
    const view = await this.connections.viewForShop(shopId);
    return {
      available: view.available,
      connections: view.connections.map((c) => ({
        id: c.id,
        credentialStatus: c.credentialStatus,
        lastWebhookAt: c.lastWebhookAt,
        links: c.links,
      })),
    };
  }

  @Post('links/:linkId/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  async runPreview(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('linkId', ParseIntPipe) linkId: number,
    @Req() req: Request,
  ) {
    const out = await this.preview.preview(shopId, linkId);
    await this.dataAccess.logPlatformAdmin(
      shopId,
      admin.id,
      { resourceType: 'udora_preview', resourceId: linkId },
      req.ip,
    );
    return out;
  }
}
