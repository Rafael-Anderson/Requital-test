import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ShopService } from './shop.service';
import { CustomDomainVerificationService } from './custom-domain-verification.service';
import { UpdateShopDto } from './dto/update-shop.dto';
import { UpdateShopDomainDto } from './dto/update-shop-domain.dto';
import { RequiresVerifiedEmail } from '../auth/decorators/requires-verified-email.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { createImageUploadOptions } from '../common/image-upload.config';
import { StorageService } from '../storage/storage.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { GetReadyService } from './get-ready.service';

// How orders are prepared, delivered and collected. Money, tax, publishing,
// identity and everything else on the shop row stay with an admin.
const MANAGER_SHOP_FIELDS: ReadonlySet<string> = new Set<keyof UpdateShopDto>([
  'deliveryHours',
  'pickupHours',
  'deliveryTimeSlotGapMinutes',
  'deliveryPreparationTimeMinutes',
  'estimatedDeliveryTimeFrom',
  'estimatedDeliveryTimeTo',
  'estimatedDeliveryTimeUnit',
  'sameDayCutoffTime',
  'pickupTimeSlotGapMinutes',
  'pickupPreparationTimeMinutes',
  'allowSameDayOrders',
  'allowNextDayOrders',
  'sendDeliveryPhotoToCustomer',
  'showDeliveryTime',
]);

function assertManagerMayEdit(dto: UpdateShopDto) {
  const refused = Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key)
    .filter((key) => !MANAGER_SHOP_FIELDS.has(key));
  if (refused.length) {
    throw new ForbiddenException(
      `Only an admin can change: ${refused.join(', ')}`,
    );
  }
}

// Shop-wide business settings: admin, and a Store manager for the fulfilment
// fields only (MANAGER_SHOP_FIELDS). `basics` is the one route open to all staff.
@Roles('admin')
@Controller('shop')
export class ShopController {
  constructor(
    private readonly shopService: ShopService,
    private readonly getReady: GetReadyService,
    private readonly storageService: StorageService,
    private readonly customDomainVerification: CustomDomainVerificationService,
  ) {}

  @Roles('admin', 'manager')
  @Get()
  findOne(@CurrentUser() ctx: TenantContext) {
    return this.shopService.findOne(ctx);
  }

  // What every staff screen needs to label itself (name, currency, open or
  // not). The full settings row stays with the roles that edit settings.
  @Roles(
    'admin',
    'manager',
    'branch',
    'order_manager',
    'viewer',
    'cashier',
    'rider',
  )
  @Get('basics')
  basics(@CurrentUser() ctx: TenantContext) {
    return this.shopService.basics(ctx);
  }

  // Backs the admin Publish toggle's disabled/tooltip state — checked
  // before the merchant even tries to publish, using the exact same logic
  // update() enforces server-side (see ShopService.getPublishReadiness).
  @Roles('admin', 'manager')
  @Get('publish-readiness')
  getPublishReadiness(@CurrentUser() ctx: TenantContext) {
    return this.shopService.getPublishReadiness(ctx);
  }

  // The "Get ready to open" list on a new shop's Home (docs/reference/get-ready.md).
  @Get('get-ready')
  readyList(@CurrentUser() ctx: TenantContext) {
    return this.getReady.list(ctx);
  }

  @HttpCode(200)
  @Post('get-ready/hide')
  hideReadyList(@CurrentUser() ctx: TenantContext) {
    return this.getReady.hide(ctx);
  }

  @Roles('admin', 'manager')
  @Patch()
  update(@CurrentUser() ctx: TenantContext, @Body() dto: UpdateShopDto) {
    if (ctx.role === 'manager') assertManagerMayEdit(dto);
    return this.shopService.update(ctx, dto);
  }

  @Get('domain')
  getDomain(@CurrentUser() ctx: TenantContext) {
    return this.shopService.getDomainConfig(ctx);
  }

  // Verification-gated, but only for the `custom` branch: connecting a
  // domain drives cert issuance against a third party. Switching back to a
  // plain subdomain is a de-escalation and stays open, so nobody can be
  // locked into a custom domain they can no longer disconnect.
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({
    action: 'connecting a custom domain',
    whenBodyType: 'custom',
  })
  @Patch('domain')
  updateDomain(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: UpdateShopDomainDto,
  ) {
    return this.shopService.updateDomain(ctx, dto);
  }

  // "Verify now" — runs the DNS-TXT ownership check for this shop's current
  // custom-domain claim right away, rather than waiting for the sweep. Does a
  // live DNS lookup, so it carries its own tight throttle on top of the
  // app-wide default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('domain/verify')
  verifyDomain(@CurrentUser() ctx: TenantContext) {
    return this.customDomainVerification.verifyClaim(ctx.shopId);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  uploadLogo(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    return this.storageService.uploadImage(ctx.shopId, 'shop', file);
  }
}
