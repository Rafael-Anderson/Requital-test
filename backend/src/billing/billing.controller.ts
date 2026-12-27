import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { AllowBillingLocked } from '../auth/decorators/allow-billing-locked.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { RequiresVerifiedEmail } from '../auth/decorators/requires-verified-email.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import type { TenantContext } from '../common/tenant-context';
import { BillingOwnerService } from './billing-owner.service';
import { BillingService } from './billing.service';
import { BillingWebhookService } from './billing-webhook.service';
import {
  BillingDetailsDto,
  CancelPlanDto,
  ChoosePlanDto,
  ConfirmChangeDto,
  PreviewChangeDto,
} from './dto/billing.dto';

const FEW = { default: { limit: 20, ttl: 60_000 } };

// A shop's own plan. Admins may look and pay; only the owner may change it (checked in
// the service, per action). All of it stays reachable while the shop is offline for an
// unpaid plan, or nobody could ever pay.
@Controller('billing')
export class BillingController {
  constructor(
    private readonly owner: BillingOwnerService,
    private readonly webhooks: BillingWebhookService,
    private readonly billing: BillingService,
  ) {}

  // Plain reads of the first slice: no price, no Stripe, open to every shop.
  @Roles('admin')
  @Get('subscription')
  subscription(@CurrentUser() ctx: TenantContext) {
    return this.billing.getSubscription(ctx.shopId);
  }

  @Roles('admin')
  @Get('usage')
  usage(@CurrentUser() ctx: TenantContext) {
    return this.billing.getUsage(ctx.shopId);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Get('banner')
  banner(@CurrentUser() ctx: TenantContext) {
    return this.owner.banner(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Get()
  overview(@CurrentUser() ctx: TenantContext) {
    return this.owner.overview(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Get('card')
  card(@CurrentUser() ctx: TenantContext) {
    return this.owner.card(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Put('details')
  details(@CurrentUser() ctx: TenantContext, @Body() dto: BillingDetailsDto) {
    return this.owner.saveDetails(ctx, dto);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({ action: 'choosing a plan' })
  @Throttle(FEW)
  @Post('checkout')
  checkout(@CurrentUser() ctx: TenantContext, @Body() dto: ChoosePlanDto) {
    return this.owner.checkout(
      ctx,
      dto.planPriceId,
      dto.acknowledgeLeavingLegacy === true,
    );
  }

  @Roles('admin')
  @Throttle(FEW)
  @HttpCode(200)
  @Post('change/preview')
  preview(@CurrentUser() ctx: TenantContext, @Body() dto: PreviewChangeDto) {
    return this.owner.preview(ctx, dto.planPriceId);
  }

  @Roles('admin')
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({ action: 'changing your plan' })
  @Throttle(FEW)
  @Post('change')
  change(@CurrentUser() ctx: TenantContext, @Body() dto: ConfirmChangeDto) {
    return this.owner.change(ctx, dto);
  }

  @Roles('admin')
  @Throttle(FEW)
  @Post('change/undo')
  undoChange(@CurrentUser() ctx: TenantContext) {
    return this.owner.undoChange(ctx);
  }

  // No code, no verified email, no phone call: leaving is never harder than joining.
  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('cancel')
  cancel(@CurrentUser() ctx: TenantContext, @Body() dto: CancelPlanDto) {
    return this.owner.cancel(ctx, dto.reason?.trim() || undefined);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('cancel/undo')
  undoCancel(@CurrentUser() ctx: TenantContext) {
    return this.owner.undoCancel(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('pay')
  pay(@CurrentUser() ctx: TenantContext) {
    return this.owner.payLink(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('card')
  changeCard(@CurrentUser() ctx: TenantContext) {
    return this.owner.cardLink(ctx);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('invoices/:id/link')
  invoice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.owner.invoiceLink(ctx, id);
  }

  @Roles('admin')
  @AllowBillingLocked()
  @Throttle(FEW)
  @Post('refresh')
  refresh(@CurrentUser() ctx: TenantContext) {
    return this.owner.refresh(ctx);
  }

  @Public()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @HttpCode(200)
  @Post('webhook')
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ) {
    return this.webhooks.handle(req.rawBody, signature);
  }
}
