import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { OrdersService } from '../orders/orders.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import type { ShopifyorderinfoRow, ShopifywritebackRow, ShopifystoreRow } from '../db/types';
import { CreateShopifyLinkCodeDto, UpdateShopifySettingsDto } from './dto/shopify.dto';
import { REQUIRED_SHOPIFY_SCOPES, readShopifyConfig, shopifyAdminAppUrl } from './shopify-config';
import { ShopifyAppHomeService } from './shopify-app-home.service';
import { SHOPIFY_FLAG, ShopifyOAuthService } from './shopify-oauth.service';
import { ShopifyBackfillService } from './shopify-backfill.service';
import { ShopifyStoreService } from './shopify-store.service';
import { ShopifyWebhookRejected, ShopifyWebhooksService } from './shopify-webhooks.service';
import { ShopifyWritebackService } from './shopify-writeback.service';

export const SHOPIFY_WEBHOOK_MAX_BODY_BYTES = 1024 * 1024;
const ADMIN_URL = () => process.env.ADMIN_URL ?? 'http://localhost:3001';

// What the admin card shows. Never a token, never the platform config values.
export function storeView(s: ShopifystoreRow | null) {
  if (!s) return null;
  return {
    shopDomain: s.shopDomain,
    shopName: s.shopName,
    status: s.status,
    scopes: s.scopes ? s.scopes.split(',').map((x) => x.trim()).filter(Boolean) : [],
    connectedAt: s.connectedAt,
    disconnectedAt: s.disconnectedAt,
    lastSyncAt: s.lastSyncAt,
    notifyCustomerOnFulfil: !!s.notifyCustomerOnFulfil,
    backfill: {
      status: s.backfillStatus,
      imported: s.backfillImported,
      skipped: s.backfillSkipped,
      failed: s.backfillFailed,
      startedAt: s.backfillStartedAt,
      finishedAt: s.backfillFinishedAt,
      error: s.backfillError,
    },
  };
}

export function shopifyAdminOrderUrl(shopDomain: string, legacyId: string): string | null {
  const handle = shopDomain.replace(/\.myshopify\.com$/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(handle) || !/^\d{1,20}$/.test(legacyId)) return null;
  return `https://admin.shopify.com/store/${handle}/orders/${legacyId}`;
}

@Controller('shopify')
export class ShopifyController {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly orders: OrdersService,
    private readonly branchRoles: BranchRolesService,
    private readonly oauth: ShopifyOAuthService,
    private readonly stores: ShopifyStoreService,
    private readonly backfill: ShopifyBackfillService,
    private readonly webhooks: ShopifyWebhooksService,
    private readonly writeback: ShopifyWritebackService,
    private readonly appHome: ShopifyAppHomeService,
  ) {}

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('status')
  async status(@CurrentUser() ctx: TenantContext) {
    const enabled = await this.features.isEnabled(ctx.shopId, SHOPIFY_FLAG);
    if (!enabled) return { enabled: false, available: false, store: null };
    const cfg = readShopifyConfig();
    const store = ctx.role === 'admin' ? await this.stores.findByShop(ctx.shopId) : null;
    return {
      enabled: true,
      available: cfg !== null,
      requiredScopes: [...REQUIRED_SHOPIFY_SCOPES],
      store: storeView(store),
      // Where a merchant installs the app (the App Store listing) and, for a
      // store Requital already knows, the app inside that store's Shopify admin
      // (opening it there is how a store that lost access reconnects).
      install: {
        appStoreUrl: cfg?.appStoreUrl ?? null,
        adminAppUrl: cfg && store ? shopifyAdminAppUrl(cfg, store.shopDomain) : null,
      },
    };
  }

  // A one-time code that links a Shopify store, installed from the App Store, to
  // this shop from the embedded App Home. Admin only; the code is shown once.
  @Roles('admin')
  @Post('link-code')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  linkCode(@CurrentUser() ctx: TenantContext, @Body() dto: CreateShopifyLinkCodeDto) {
    return this.appHome.createLinkCode(ctx, dto.outletId);
  }

  // Retired: answers 410 (see ShopifyOAuthService.start). Installs start in the
  // Shopify App Store; linking uses a code (POST /shopify/link-code).
  @Roles('admin')
  @Post('connect')
  connect() {
    return this.oauth.start();
  }

  @Roles('admin')
  @Post('sync')
  async sync(@CurrentUser() ctx: TenantContext) {
    await this.oauth.assertFlag(ctx.shopId);
    const s = await this.stores.findByShop(ctx.shopId);
    if (!s || s.status !== 'connected') throw new BadRequestException('Connect your Shopify store first');
    await this.backfill.start(ctx.shopId);
    await this.audit.logCtx(ctx, { action: 'shopify.sync_started', entityType: 'shopifystore' });
    return storeView(await this.stores.findByShop(ctx.shopId));
  }

  @Roles('admin')
  @Post('disconnect')
  async disconnect(@CurrentUser() ctx: TenantContext) {
    return this.oauth.disconnect(ctx);
  }

  @Roles('admin')
  @Patch('settings')
  async settings(@CurrentUser() ctx: TenantContext, @Body() dto: UpdateShopifySettingsDto) {
    await this.oauth.assertFlag(ctx.shopId);
    const res = await this.db.execute(
      `UPDATE shopifystore SET notifyCustomerOnFulfil = ?, updatedAt = ? WHERE shopId = ?`,
      [dto.notifyCustomerOnFulfil, new Date(), ctx.shopId],
    );
    if (res.affectedRows === 0) throw new NotFoundException('Connect your Shopify store first');
    await this.audit.logCtx(ctx, {
      action: 'shopify.settings_changed',
      entityType: 'shopifystore',
      after: { notifyCustomerOnFulfil: dto.notifyCustomerOnFulfil },
    });
    return storeView(await this.stores.findByShop(ctx.shopId));
  }

  // The Shopify panel of an order (number, link, payment status, attributes,
  // sync state). findOne scopes the order to the caller (branch -> own outlet).
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('orders/:orderId')
  async orderInfo(@CurrentUser() ctx: TenantContext, @Param('orderId', ParseIntPipe) orderId: number) {
    const order = await this.orders.findOne(ctx, orderId);
    const rows = await this.db.query<(ShopifyorderinfoRow & { shopDomain: string; externalOrderId: string; state: string } & RowDataPacket)[]>(
      `SELECT si.*, cc.externalLocationId AS shopDomain, co.externalOrderId, co.state
         FROM shopifyorderinfo si
         JOIN channelorder co ON co.id = si.channelOrderId AND co.shopId = si.shopId AND co.provider = 'shopify'
         JOIN channelconnection cc ON cc.id = co.connectionId AND cc.shopId = co.shopId
        WHERE si.orderId = ? AND si.shopId = ?`,
      [order.id, ctx.shopId],
    );
    const info = rows[0];
    if (!info) throw new NotFoundException('Not a Shopify order');
    const wbs = await this.db.query<(ShopifywritebackRow & RowDataPacket)[]>(
      `SELECT kind, status, attempts, lastError, syncedAt, updatedAt FROM shopifywriteback WHERE orderId = ? AND shopId = ?`,
      [order.id, ctx.shopId],
    );
    return {
      orderName: info.orderName,
      shopifyOrderId: info.externalOrderId,
      adminUrl: shopifyAdminOrderUrl(info.shopDomain, info.externalOrderId),
      financialStatus: info.financialStatus,
      fulfillmentStatus: info.fulfillmentStatus,
      gatewayNames: info.gatewayNames,
      noteAttributes: Array.isArray(info.noteAttributes) ? info.noteAttributes : [],
      updatedInShopifyAt: info.updatedInShopifyAt,
      cancelledInShopifyAt: info.cancelledInShopifyAt,
      customerDataRemovedAt: info.customerDataRemovedAt,
      writebacks: wbs.map((w) => ({
        kind: w.kind,
        status: w.status,
        attempts: w.attempts,
        lastError: w.lastError,
        syncedAt: w.syncedAt,
        updatedAt: w.updatedAt,
      })),
    };
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Post('orders/:orderId/writeback/:kind/retry')
  async retry(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('kind') kind: string,
  ) {
    if (kind !== 'fulfill' && kind !== 'cancel') throw new BadRequestException('Unknown write-back');
    const order = await this.orders.findOne(ctx, orderId);
    await this.branchRoles.assertPermission(ctx, order.outletId, 'orders.manage');
    return this.writeback.retry(ctx.shopId, order.id, kind);
  }

  // Shopify redirects the merchant's browser here after they approve the app.
  // Always answers with a redirect to the admin, never a body with details.
  @Public()
  @Get('oauth/callback')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async callback(@Query() query: Record<string, unknown>, @Res() res: Response) {
    const r = await this.oauth.callback(query);
    const target = new URL('/integrations/sales-channels', ADMIN_URL());
    target.searchParams.set('shopify', r.ok ? 'connected' : r.reason);
    res.redirect(302, target.toString());
  }

  // Every Shopify webhook (orders, app/uninstalled and the three compliance
  // topics). 401 for a missing/invalid HMAC (Shopify's compliance requirement),
  // 200 otherwise, fast: processing happens after the response.
  @Public()
  @Post('webhooks')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async webhook(@Req() req: RawBodyRequest<Request>, @Res() res: Response) {
    const raw = req.rawBody;
    if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > SHOPIFY_WEBHOOK_MAX_BODY_BYTES) {
      res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
      return;
    }
    try {
      await this.webhooks.receive({ rawBody: raw, headers: req.headers });
    } catch (e) {
      if (e instanceof ShopifyWebhookRejected) {
        res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
        return;
      }
      throw e;
    }
    res.status(200).json({ received: true });
  }
}
