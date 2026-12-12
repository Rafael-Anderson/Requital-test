import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsBoolean } from 'class-validator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { MerchantFeedService } from './merchant-feed.service';

class SetFeedTokenDto {
  @IsBoolean()
  required!: boolean;
}

// The Google Merchant Center product feed. Read by the storefront server (its
// /feeds/google-merchant.xml route on the shop's own hosts), which Google
// fetches on a schedule. Public like the sitemap; optionally token-protected.
@Controller('public/:shopSlug/feeds')
export class MerchantFeedPublicController {
  constructor(private readonly feeds: MerchantFeedService) {}

  @Public()
  @Get('google-merchant.xml')
  async feed(
    @Param('shopSlug') shopSlug: string,
    @Query('token') token: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const shop = await this.feeds.resolveForFeed(shopSlug, token);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.setHeader('X-Robots-Tag', 'noindex');
    const fresh = await this.feeds.etagIfFresh(shop);
    const inm = req.headers['if-none-match'];
    if (
      fresh &&
      typeof inm === 'string' &&
      inm.split(',').some((t) => t.trim() === fresh)
    ) {
      res.setHeader('ETag', fresh);
      res.status(304).end();
      return;
    }
    if (fresh) res.setHeader('ETag', fresh);
    res.status(200);
    await this.feeds.stream(shop, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }
}

// Admin: Marketing > Google Merchant Center.
@Roles('admin')
@Controller('merchant-feed')
export class MerchantFeedAdminController {
  constructor(private readonly feeds: MerchantFeedService) {}

  @Get()
  status(@CurrentUser() ctx: TenantContext) {
    return this.feeds.status(ctx);
  }

  @Post('validate')
  validate(@CurrentUser() ctx: TenantContext) {
    return this.feeds.validate(ctx);
  }

  @Put('token')
  setToken(@CurrentUser() ctx: TenantContext, @Body() dto: SetFeedTokenDto) {
    return this.feeds.setTokenRequired(ctx, dto.required);
  }
}
