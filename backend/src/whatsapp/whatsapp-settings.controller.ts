import { Body, Controller, Delete, Get, Patch, Post } from '@nestjs/common';
import { WhatsAppSettingsService } from './whatsapp-settings.service';
import { SetWhatsAppCredentialsDto } from './dto/set-whatsapp-credentials.dto';
import { SendWhatsAppTestMessageDto } from './dto/send-whatsapp-test-message.dto';
import {
  OrderConfirmationSettingsDto,
  SendTestConfirmationDto,
} from './dto/order-confirmation-settings.dto';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Credential entry, same access tier as Payment Gateways settings — admin
// only. Meta's own business verification/number setup happens outside this
// app; this is just where the resulting phoneNumberId/accessToken get
// pasted in and stored encrypted.
@Roles('admin')
@Controller('whatsapp-settings')
export class WhatsAppSettingsController {
  constructor(
    private readonly whatsAppSettingsService: WhatsAppSettingsService,
  ) {}

  @Get()
  find(@CurrentUser() ctx: TenantContext) {
    return this.whatsAppSettingsService.find(ctx);
  }

  @Patch()
  setCredentials(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: SetWhatsAppCredentialsDto,
  ) {
    return this.whatsAppSettingsService.setCredentials(ctx, dto);
  }

  @Delete()
  clear(@CurrentUser() ctx: TenantContext) {
    return this.whatsAppSettingsService.clearCredentials(ctx);
  }

  // Harmless Graph API read: shows the number's display name; sends nothing.
  @Post('test-connection')
  testConnection(@CurrentUser() ctx: TenantContext) {
    return this.whatsAppSettingsService.testConnection(ctx);
  }

  @Get('order-confirmation')
  getOrderConfirmation(@CurrentUser() ctx: TenantContext) {
    return this.whatsAppSettingsService.getOrderConfirmation(ctx);
  }

  @Patch('order-confirmation')
  setOrderConfirmation(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: OrderConfirmationSettingsDto,
  ) {
    return this.whatsAppSettingsService.setOrderConfirmation(ctx, dto);
  }

  // Sends the real template to the number typed, with a sample order.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('test-confirmation')
  sendTestConfirmation(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: SendTestConfirmationDto,
  ) {
    return this.whatsAppSettingsService.sendTestConfirmation(ctx, dto);
  }

  @Post('test')
  sendTestMessage(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: SendWhatsAppTestMessageDto,
  ) {
    return this.whatsAppSettingsService.sendTestMessage(ctx, dto.phoneNumber);
  }
}
