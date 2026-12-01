import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
  type RawBodyRequest,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PROOF_MAX_BYTES } from '../storage/storage.service';
import {
  ConnectUdoraDto,
  PickUdoraShopDto,
  UdoraPhotoDto,
  UdoraSettingsDto,
} from './dto/udora.dto';
import { UdoraOrdersService } from './udora-orders.service';
import { UdoraStoreService } from './udora-store.service';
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
    private readonly stores: UdoraStoreService,
    private readonly sync: UdoraSyncService,
    private readonly orders: UdoraOrdersService,
    private readonly webhooks: UdoraWebhooksService,
  ) {}

  // ---- the Sales channels card (admin only) -------------------------------
  @Roles('admin')
  @Get()
  view(@CurrentUser() ctx: TenantContext) {
    return this.stores.view(ctx);
  }

  @Roles('admin')
  @Post('connect')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connect(@CurrentUser() ctx: TenantContext, @Body() dto: ConnectUdoraDto) {
    return this.stores.connect(ctx, dto);
  }

  @Roles('admin')
  @Get('shops')
  shops(@CurrentUser() ctx: TenantContext) {
    return this.stores.listShops(ctx);
  }

  @Roles('admin')
  @Post('shop')
  pickShop(@CurrentUser() ctx: TenantContext, @Body() dto: PickUdoraShopDto) {
    return this.stores.pickShop(ctx, dto.udoraShopId);
  }

  @Roles('admin')
  @Post('test')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() ctx: TenantContext) {
    return this.stores.testConnection(ctx);
  }

  @Roles('admin')
  @Patch('settings')
  settings(@CurrentUser() ctx: TenantContext, @Body() dto: UdoraSettingsDto) {
    return this.stores.setWriteBack(ctx, dto.writeBackEnabled);
  }

  @Roles('admin')
  @Post('sync')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async syncNow(@CurrentUser() ctx: TenantContext) {
    await this.stores.assertAvailable(ctx.shopId);
    return this.sync.pollOne(ctx.shopId, { manual: true });
  }

  @Roles('admin')
  @Post('disconnect')
  @HttpCode(200)
  disconnect(@CurrentUser() ctx: TenantContext) {
    return this.stores.disconnect(ctx);
  }

  // ---- order detail (scoped through OrdersService.findOne) ----------------
  @Roles('admin', 'branch', 'order_manager', 'viewer')
  @Get('orders/:orderId')
  panel(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.orders.panel(ctx, orderId);
  }

  @Roles('admin', 'branch', 'order_manager')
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

  @Roles('admin', 'branch', 'order_manager')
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
  // secret is on file, 400 not a Udora event, 200 otherwise (processed after).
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
