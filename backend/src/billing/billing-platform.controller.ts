import { RequiresFreshCode } from '../platform-auth/decorators/requires-fresh-code.decorator';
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
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentPlatformAdmin } from '../platform-auth/decorators/current-platform-admin.decorator';
import {
  PlatformAdminGuard,
  type PlatformAdminContext,
} from '../platform-auth/guards/platform-admin.guard';
import { BillingCheckService } from './billing-check.service';
import { BillingPlatformService } from './billing-platform.service';
import {
  BillingSettingsDto,
  BillingSwitchDto,
  CreatePlanDto,
  GiveFreePlanDto,
  GiveTrialDto,
  ListBillingShopsDto,
  PlanFeatureDto,
  PlanPriceDto,
  RestoreLegacyDto,
  UpdatePlanDto,
} from './dto/billing.dto';

// Requital staff only: PlatformAdminGuard answers 404 to everyone else.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/billing')
export class BillingPlatformController {
  constructor(
    private readonly platform: BillingPlatformService,
    private readonly checks: BillingCheckService,
  ) {}

  @Get('overview')
  overview() {
    return this.platform.overview();
  }

  @RequiresFreshCode()
  @Put('switch')
  setSwitch(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Body() dto: BillingSwitchDto,
  ) {
    return this.platform.setSwitch(admin.id, dto.enabled);
  }

  @RequiresFreshCode()
  @Put('settings')
  saveSettings(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Body() dto: BillingSettingsDto,
  ) {
    return this.platform.saveSettings(admin.id, dto);
  }

  @HttpCode(200)
  @Post('check')
  check() {
    return this.checks.runNow();
  }

  @Get('shops')
  shops(@Query() query: ListBillingShopsDto) {
    return this.platform.shops(query);
  }

  @HttpCode(200)
  @Post('shops/:shopId/trial')
  trial(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: GiveTrialDto,
  ) {
    return this.platform.giveTrial(admin.id, shopId, dto);
  }

  @HttpCode(200)
  @RequiresFreshCode()
  @Post('shops/:shopId/free')
  free(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: GiveFreePlanDto,
  ) {
    return this.platform.giveFreePlan(admin.id, shopId, dto);
  }

  @HttpCode(200)
  @RequiresFreshCode()
  @Post('shops/:shopId/legacy')
  legacy(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('shopId', ParseIntPipe) shopId: number,
    @Body() dto: RestoreLegacyDto,
  ) {
    return this.platform.restoreLegacy(admin.id, shopId, dto);
  }

  @Get('plans')
  plans() {
    return this.platform.plans();
  }

  @Post('plans')
  createPlan(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Body() dto: CreatePlanDto,
  ) {
    return this.platform.createPlan(admin.id, dto.name);
  }

  @Patch('plans/:id')
  updatePlan(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.platform.updatePlan(admin.id, id, dto);
  }

  @Put('plans/:id/features/:key')
  setFeature(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('key') key: string,
    @Body() dto: PlanFeatureDto,
  ) {
    return this.platform.setFeature(admin.id, id, key, dto.included);
  }

  @RequiresFreshCode()
  @Post('plans/:id/prices')
  setPrice(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PlanPriceDto,
  ) {
    return this.platform.setPrice(admin.id, id, dto);
  }

  @RequiresFreshCode()
  @Delete('plans/:id/prices/:priceId')
  removePrice(
    @CurrentPlatformAdmin() admin: PlatformAdminContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('priceId', ParseIntPipe) priceId: number,
  ) {
    return this.platform.removePrice(admin.id, id, priceId);
  }
}
