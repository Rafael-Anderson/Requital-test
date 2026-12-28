import { IntegrationReadinessService } from '../integrations/integration-readiness.service';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';
import { PaginationQueryDto, resolvePage } from '../common/pagination';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { PlatformAdminService } from './platform-admin.service';
import { PlatformAuditLogService } from './platform-audit-log.service';
import { WebhookLogService } from '../webhook-log/webhook-log.service';
import { SliderSettingsService } from '../delivery-providers/slider-settings.service';
import { SetSliderAccountIdDto } from '../delivery-providers/dto/set-slider-account-id.dto';
import { BillingService } from '../billing/billing.service';
import { ShopNamesQueryDto } from './dto/shop-names-query.dto';
import { ListShopsQueryDto } from './dto/list-shops-query.dto';
import { SetFeatureOverrideDto } from './dto/set-feature-override.dto';
import { ListWebhookLogQueryDto } from './dto/list-webhook-log-query.dto';
import { ChannelConnectionsService } from '../channels/channel-connections.service';
import { DeliverooPickingService } from '../channels/providers/deliveroo/deliveroo-picking.service';
import { DeliverooWebhookLogService } from '../channels/providers/deliveroo/deliveroo-webhook-log.service';
import { RunDeliverooSandboxDto } from './dto/deliveroo-sandbox.dto';
import { VerifyChannelLocationDto } from '../channels/dto/channels.dto';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { SetCurrencyRateDto } from '../currency-rates/dto/set-currency-rate.dto';
import { ScanAiUsageService } from '../scan/scan-ai-usage.service';
import {
  ScanAiUsageQueryDto,
  SetScanAiLimitDto,
} from './dto/set-scan-ai-limit.dto';
import { RequiresFreshCode } from '../platform-auth/decorators/requires-fresh-code.decorator';
import { PlatformAdminGuard } from '../platform-auth/guards/platform-admin.guard';
import { CurrentPlatformAdmin } from '../platform-auth/decorators/current-platform-admin.decorator';
import type { PlatformAdminContext } from '../platform-auth/guards/platform-admin.guard';
import { Public } from '../auth/decorators/public.decorator';
import {
  STAFF_ACCESS_COOKIE,
  STAFF_REFRESH_COOKIE,
  STAFF_REFRESH_PATH,
  staffCsrf,
} from '../auth/auth.constants';
import { sessionCookieOptions } from '../common/cookies';

// See AuthController's own isTest comment — same reasoning, applied here so
// platform-admin.e2e-spec.ts's existing impersonation test (which reads
// session.accessToken to call /auth/me with a bearer header, exercising
// AuthGuard's own NODE_ENV=test fallback) keeps working unchanged.
const isTest = process.env.NODE_ENV === 'test';

// @Public() opts out of the global merchant AuthGuard (an APP_GUARD that
// otherwise runs in front of every controller — see PlatformAuthController's
// matching comment); @UseGuards(PlatformAdminGuard) is the real protection,
// own JWT scope, own 404-on-unauthenticated behavior (see that guard's own
// comment). This replaces the old X-Platform-Admin-Token shared-secret
// surface entirely.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin')
export class PlatformAdminController {
  constructor(
    private readonly platformAdminService: PlatformAdminService,
    private readonly platformAuditLogService: PlatformAuditLogService,
    private readonly webhookLogService: WebhookLogService,
    private readonly sliderSettingsService: SliderSettingsService,
    private readonly currencyRatesService: CurrencyRatesService,
    private readonly channelConnections: ChannelConnectionsService,
    private readonly billing: BillingService,
    private readonly dataAccess: CustomerDataAccessService,
    private readonly scanAiUsage: ScanAiUsageService,
    private readonly integrationReadiness: IntegrationReadinessService,
    private readonly deliverooPicking: DeliverooPickingService,
    private readonly deliverooCalls: DeliverooWebhookLogService,
  ) {}

  // Scan to Stock AI reader: scans and estimated cost per shop for a month
  // (UTC calendar month, default the current one), plus the total.
  @Get('scan-ai/usage')
  scanAiUsageReport(@Query() query: ScanAiUsageQueryDto) {
    return this.scanAiUsage.platformUsage(query.month);
  }

  @Get('shops/:shopId/scan-ai-limit')
  getScanAiLimit(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.scanAiUsage.platformShopLimit(shopId);
  }

  @Put('shops/:shopId/scan-ai-limit')
  async setScanAiLimit(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: SetScanAiLimitDto,
  ) {
    const result = await this.scanAiUsage.setShopLimit(
      shopId,
      dto.limit ?? null,
      admin.id,
    );
    await this.platformAuditLogService.log(
      admin.id,
      'shop.scan_ai_limit.set',
      shopId,
      {
        limit: dto.limit ?? null,
      },
    );
    return result;
  }

  // Before shops/:shopId, which would take the word for an id.
  @Get('shops/names')
  shopNames(@Query() query: ShopNamesQueryDto) {
    return this.platformAdminService.shopNames(query);
  }

  @Get('shops')
  listShops(@Query() query: ListShopsQueryDto) {
    return this.platformAdminService.listShops(query);
  }

  // The gate for deleting the legacy name-based delivery-zone matcher: shops still
  // waiting on a merchant to confirm their zones' regions. Zero rows means the
  // legacy branch (zone-matching-mode.ts) can go.
  @Get('zone-mapping-status')
  zoneMappingStatus() {
    return this.platformAdminService.listLegacyZoneMappingShops();
  }

  @Get('shops/:shopId')
  getShop(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.platformAdminService.getShopDetail(shopId);
  }

  // PLT-1: read-only billing view of one shop (plan, status, usage, last events,
  // suspension reason). No write route exists in this slice.
  @Get('shops/:shopId/billing')
  getShopBilling(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.billing.getShopBilling(shopId);
  }

  // Shops with no shopsubscription row (covered by the fail-open rule).
  @Get('billing/shops-without-subscription')
  shopsWithoutSubscription() {
    return this.billing.listShopsWithoutSubscription();
  }

  @Get('shops/:shopId/features')
  listFeatures(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.platformAdminService.listFeatures(shopId);
  }

  // For each integration: is it usable for this shop, what is missing, and a
  // warning when the shop's flag is on but a platform piece is not (for
  // example "noon is turned off platform-wide").
  @Get('shops/:shopId/integration-readiness')
  shopIntegrationReadiness(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.integrationReadiness.forShop(shopId);
  }

  @Put('shops/:shopId/features/:key')
  setFeature(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('key') key: string,
    @Body() dto: SetFeatureOverrideDto,
  ) {
    return this.platformAdminService.setFeatureOverride(
      admin.id,
      shopId,
      key,
      dto.enabled,
      dto.note ?? null,
    );
  }

  @Delete('shops/:shopId/features/:key')
  clearFeature(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('key') key: string,
  ) {
    return this.platformAdminService.clearFeatureOverride(
      admin.id,
      shopId,
      key,
    );
  }

  // Who in this shop opened customer personal data (protected customer data
  // level 2). Read-only, newest first, paginated.
  @Get('shops/:shopId/customer-data-access')
  listCustomerDataAccess(
    @Param('shopId', ParseIntPipe) shopId: number,
    @Query() q: PaginationQueryDto,
  ) {
    const { page, pageSize } = resolvePage(q);
    return this.dataAccess.list(shopId, page, pageSize);
  }

  @Get('shops/:shopId/users')
  listShopUsers(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.platformAdminService.listShopUsers(shopId);
  }

  // The only recovery for a sole shop admin who lost their device and recovery
  // codes. Response is { success: true } and nothing else.
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @RequiresFreshCode()
  @Post('shops/:shopId/users/:userId/reset-2fa')
  resetUserTwoFactor(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('userId', ParseIntPipe) userId: number,
  ) {
    return this.platformAdminService.resetShopUserTwoFactor(
      admin.id,
      shopId,
      userId,
    );
  }

  @RequiresFreshCode()
  @Post('shops/:shopId/suspend')
  suspend(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
  ) {
    return this.platformAdminService.suspend(admin.id, shopId);
  }

  @Post('shops/:shopId/unsuspend')
  unsuspend(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
  ) {
    return this.platformAdminService.unsuspend(admin.id, shopId);
  }

  // Session-cookie migration (security audit finding #1), phase 2 —
  // impersonation now sets the staff cookies directly on this response
  // instead of returning tokens in the JSON body: this request is
  // same-origin (api's own host) regardless of which frontend page
  // triggered it, so the browser stores the Set-Cookie headers exactly as
  // it would for a real staff login, with no separate token-handoff step
  // needed. The refresh cookie is explicitly CLEARED, not just omitted — a
  // platform admin who also happens to have their own separate merchant
  // login in this browser must not have this impersonation access token
  // silently paired with their own real refresh token on the next
  // silent-refresh (see AuthService.issueImpersonationTokenForShop's own
  // comment: no refreshtoken row is ever created for this token, by
  // design — it must expire on its own like a real login never would).
  @RequiresFreshCode()
  @Post('shops/:shopId/impersonate')
  async impersonate(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.platformAdminService.impersonate(
      admin.id,
      shopId,
    );
    res.cookie(
      STAFF_ACCESS_COOKIE,
      session.accessToken,
      sessionCookieOptions('/'),
    );
    res.clearCookie(
      STAFF_REFRESH_COOKIE,
      sessionCookieOptions(STAFF_REFRESH_PATH),
    );
    staffCsrf.issue(req, res, session.accessToken);
    return isTest
      ? session
      : { success: true, accessTokenExpiresIn: session.accessTokenExpiresIn };
  }

  // A merchant has no access to Slider's own dashboard to get this value
  // themselves — see SliderSettingsService's own comment.
  @Patch('shops/:shopId/slider-account-id')
  setSliderAccountId(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: SetSliderAccountIdDto,
  ) {
    return this.sliderSettingsService
      .setAccountId(shopId, dto.accountId)
      .then(async (result) => {
        await this.platformAuditLogService.log(
          admin.id,
          'shop.slider_account_id.set',
          shopId,
        );
        return result;
      });
  }

  // Marketplace channels: the ids a merchant typed are only a claim. Staff
  // confirm them with the marketplace's integration team, then record it here;
  // enabling a connection needs it (see ChannelConnectionsService.setEnabled).
  // Cross-shop queue: connections a merchant asked staff to verify.
  @Get('channel-connections/pending-verification')
  pendingChannelVerification() {
    return this.channelConnections.listPendingVerification();
  }

  @Get('shops/:shopId/channel-connections')
  listChannelConnections(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.channelConnections.listForShop(shopId);
  }

  @Post('shops/:shopId/channel-connections/:id/verify-location')
  verifyChannelLocation(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: VerifyChannelLocationDto,
  ) {
    return this.channelConnections.platformVerifyLocation(
      admin.id,
      shopId,
      id,
      {
        externalLocationId: dto.externalLocationId,
        externalBrandId: dto.externalBrandId,
        externalSiteId: dto.externalSiteId,
      },
    );
  }

  @Post('shops/:shopId/channel-connections/:id/unverify-location')
  unverifyChannelLocation(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.channelConnections.platformUnverifyLocation(
      admin.id,
      shopId,
      id,
    );
  }

  // Deliveroo sandbox test calls (the Developer Portal's scenarios). Refused for
  // a shop that is not in sandbox mode, so they never reach a live order.
  @Get('shops/:shopId/deliveroo-sandbox')
  deliverooSandbox(@Param('shopId', ParseIntPipe) shopId: number) {
    return this.deliverooPicking.sandboxState(shopId);
  }

  // The newest 50 calls to the Deliveroo webhook addresses, accepted and refused,
  // for every shop: a refused call does not say which shop it was for.
  @Get('deliveroo-webhook-calls')
  deliverooWebhookCalls() {
    return this.deliverooCalls.latest();
  }

  @Post('shops/:shopId/deliveroo-sandbox')
  async runDeliverooSandbox(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: RunDeliverooSandboxDto,
  ) {
    const result = await this.deliverooPicking.runSandbox(shopId, dto);
    await this.platformAuditLogService.log(
      admin.id,
      'shop.deliveroo_sandbox_test',
      shopId,
      { action: dto.action, ok: result.ok },
    );
    return result;
  }

  @Post('shops/:shopId/slider-test-dispatch')
  async sliderTestDispatch(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
  ) {
    const result = await this.platformAdminService.sliderTestDispatch(shopId);
    await this.platformAuditLogService.log(
      admin.id,
      'shop.slider_test_dispatch',
      shopId,
    );
    return result;
  }

  @Get('settings')
  getSettings(@Req() req: Request) {
    const origin = `${req.protocol}://${req.get('host')}`;
    return {
      envVars: this.platformAdminService.getSettingsStatus(),
      webhookUrls: {
        slider: `${origin}/slider/webhook`,
        stripe: `${origin}/payments/webhook/stripe`,
        tabby: `${origin}/payments/webhook/tabby`,
        tamara: `${origin}/payments/webhook/tamara`,
        paypal: `${origin}/payments/webhook/paypal`,
      },
    };
  }

  // Exchange rates are platform-level, not per-shop — a merchant setting their
  // own conversion could mis-state their own revenue and would make cross-tenant
  // reporting incomparable. See the 20260926220000_currency_rates migration.
  @Get('currency-rates')
  listCurrencyRates() {
    return this.currencyRatesService.list();
  }

  @Patch('currency-rates')
  async setCurrencyRate(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Body() dto: SetCurrencyRateDto,
  ) {
    const result = await this.currencyRatesService.setRate(
      dto.quoteCurrency,
      dto.rate,
      admin.id,
    );
    // shopId is null: this is a platform-wide change, not one shop's. Awaited
    // before returning, per PlatformAuditLogService's fail-closed contract.
    await this.platformAuditLogService.log(
      admin.id,
      'currency_rate.set',
      null,
      {
        quoteCurrency: result.quoteCurrency,
        rate: result.rate,
      },
    );
    return result;
  }

  @Get('webhook-log')
  listWebhookLog(@Query() query: ListWebhookLogQueryDto) {
    return this.webhookLogService.listAll(query);
  }

  @Get('audit-log')
  listAuditLog(@Query('shopId') shopId?: string) {
    return this.platformAuditLogService.list({
      shopId: shopId ? Number(shopId) : undefined,
      limit: 100,
    });
  }
}
