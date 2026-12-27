import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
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
import { CustomerAccountService } from './customer-account.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { SaveAddressDto } from './dto/save-address.dto';
import { UpdateAddressDto } from './dto/update-address.dto';
import { AddWishlistItemDto } from './dto/add-wishlist-item.dto';
import { SetConsentDto } from './dto/set-consent.dto';
import { OrderClaimService } from './order-claim.service';
import {
  ClaimByCodeDto,
  ClaimByEmailDto,
  ConfirmClaimDto,
} from './dto/claim-orders.dto';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { RedeemLoyaltyDto } from '../loyalty/dto/loyalty.dto';
import { CustomerAuthGuard } from '../customer-auth/customer-auth.guard';
import { CurrentCustomer } from '../customer-auth/decorators/current-customer.decorator';
import { Public } from '../auth/decorators/public.decorator';
import type { CustomerContext } from '../customer-auth/customer-context';
import {
  customerCookieNames,
  customerCsrf,
} from '../customer-auth/customer-auth.constants';

// @Public() so the global staff AuthGuard skips this controller entirely —
// CustomerAuthGuard (applied locally here, not globally) is the real gate,
// checked on every route in this file. See its comment for why a staff
// token can't be used here and vice versa.
@Public()
@UseGuards(CustomerAuthGuard)
@Controller('public/:shopSlug/account')
export class CustomerAccountController {
  constructor(
    private readonly customerAccountService: CustomerAccountService,
    private readonly loyaltyService: LoyaltyService,
    private readonly orderClaim: OrderClaimService,
  ) {}

  // Also the storefront's bootstrap point for both "am I logged in" (see
  // storefront lib/auth.tsx) and CSRF token distribution (see
  // common/csrf.ts's own top comment) — a fresh page load/new tab has no
  // in-memory CSRF value left over from login, so this hands one back via
  // the response header every time, reusing the existing cookie's value
  // rather than rotating it (a rotation here would silently invalidate the
  // token any other already-open tab is still holding).
  @Get('profile')
  getProfile(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') shopSlug: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const names = customerCookieNames(shopSlug);
    const accessToken: unknown = names
      ? req.cookies?.[names.access]
      : undefined;
    if (typeof accessToken === 'string' && accessToken) {
      customerCsrf.issue(req, res, shopSlug, accessToken, {
        reuseExisting: true,
      });
    }
    return this.customerAccountService.getProfile(ctx);
  }

  @Patch('profile')
  updateProfile(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.customerAccountService.updateProfile(ctx, dto);
  }

  // Re-sends the verification link to the address on the account. Always the
  // same answer; a per-account limit inside the service stops mail flooding.
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('email/verification')
  requestEmailVerification(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.requestEmailVerification(ctx);
  }

  @Get('orders')
  listOrders(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.listOrders(ctx);
  }

  // Earlier guest orders, added only once the person proves they are theirs (see
  // OrderClaimService). Tight limits: these take a code or an address someone typed.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(200)
  @Post('orders/add-by-code')
  addOrderByCode(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: ClaimByCodeDto,
  ) {
    return this.orderClaim.claimByTrackingCode(ctx, dto.trackingCode);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(202)
  @Post('orders/add-by-email')
  requestOrdersLink(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: ClaimByEmailDto,
  ) {
    return this.orderClaim.requestLink(ctx, dto.email);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(200)
  @Post('orders/add-by-email/confirm')
  confirmOrdersLink(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: ConfirmClaimDto,
  ) {
    return this.orderClaim.confirmLink(ctx, dto.token);
  }

  @Get('orders/:id')
  getOrder(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.customerAccountService.getOrder(ctx, id);
  }

  // Read-only from the customer's side — never generates, only downloads an
  // invoice the merchant already generated from the admin Invoice tab (see
  // CustomerAccountService.getInvoiceHtml / hasInvoice on the order summary,
  // which the storefront uses to decide whether to render this link at
  // all).
  @Get('orders/:id/invoice')
  @Header('Content-Type', 'text/html')
  getInvoice(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.customerAccountService.getInvoiceHtml(ctx, id);
  }

  @Get('addresses')
  listAddresses(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.listAddresses(ctx);
  }

  @Post('addresses')
  createAddress(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: SaveAddressDto,
  ) {
    return this.customerAccountService.createAddress(ctx, dto);
  }

  @Patch('addresses/:addressId')
  updateAddress(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('addressId') addressId: string,
    @Body() dto: UpdateAddressDto,
  ) {
    return this.customerAccountService.updateAddress(ctx, addressId, dto);
  }

  @Delete('addresses/:addressId')
  deleteAddress(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('addressId') addressId: string,
  ) {
    return this.customerAccountService.deleteAddress(ctx, addressId);
  }

  // Wishlist — see CustomerAccountService for the storage/scoping model.
  // Bare ids (the storefront wishlist context's hot read); the resolved
  // product cards for the account page come from the /products sibling.
  @Get('wishlist')
  listWishlist(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.listWishlistIds(ctx);
  }

  @Get('wishlist/products')
  listWishlistProducts(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.listWishlistProducts(ctx);
  }

  @Post('wishlist')
  addToWishlist(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: AddWishlistItemDto,
  ) {
    return this.customerAccountService.addToWishlist(ctx, dto.productId);
  }

  @Delete('wishlist/:productId')
  removeFromWishlist(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.customerAccountService.removeFromWishlist(ctx, productId);
  }

  // CUS-6: the customer's own store-credit balance(s) and recent entries.
  @Get('store-credit')
  getStoreCredit(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.getStoreCredit(ctx);
  }

  // CUS-5: the customer's OWN loyalty balance and recent entries. `{ enabled:
  // false }` when the shop's loyalty is off. The customer id is the session's.
  @Get('loyalty')
  getLoyalty(@CurrentCustomer() ctx: CustomerContext) {
    return this.loyaltyService.accountOverview(ctx);
  }

  // CUS-5: points to store credit. 404 unless every redemption gate is on.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('loyalty/redeem')
  redeemLoyalty(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: RedeemLoyaltyDto,
  ) {
    return this.loyaltyService.redeem(ctx, dto);
  }

  // CUS-11: the customer's marketing-consent toggles. Unknown (never answered)
  // is reported as status: null, never false.
  @Get('consent')
  getConsent(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.getConsent(ctx);
  }

  @Put('consent')
  setConsent(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: SetConsentDto,
  ) {
    return this.customerAccountService.setConsent(
      ctx,
      dto.channel,
      dto.granted,
    );
  }

  // UAE PDPL data export/deletion — mounted under this controller (not the
  // literal /customers/me path) so CustomerAuthGuard's usual
  // shopSlug-in-token-vs-shopSlug-in-URL check applies the same as every
  // other customer-account route; see getInvoice's own comment above for
  // why a customer-facing route can't live under a staff-guarded prefix.
  @Get('export')
  @Header('Content-Type', 'application/json')
  @Header('Content-Disposition', 'attachment; filename="my-data.json"')
  exportData(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.exportData(ctx);
  }

  // Step 1 of 2 — see CustomerAccountService.requestDeletion.
  @Delete('me')
  @HttpCode(202)
  requestDeletion(@CurrentCustomer() ctx: CustomerContext) {
    return this.customerAccountService.requestDeletion(ctx);
  }

  // Step 2 of 2 — see CustomerAccountService.confirmDeletion.
  @Delete('me/confirm')
  confirmDeletion(
    @CurrentCustomer() ctx: CustomerContext,
    @Query('token') token: string,
  ) {
    if (!token) {
      throw new BadRequestException('token is required');
    }
    return this.customerAccountService.confirmDeletion(ctx, token);
  }
}
