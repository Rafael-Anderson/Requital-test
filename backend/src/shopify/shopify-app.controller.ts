import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';
import { ShopifyAppLinkDto } from './dto/shopify.dto';
import { readShopifyConfig } from './shopify-config';
import { bearerToken } from './shopify-id-token';
import {
  ShopifyAppHomeService,
  ShopifySessionInvalid,
} from './shopify-app-home.service';
import {
  APP_HOME_JS,
  appHomeCsp,
  renderAppHomeHtml,
} from './shopify-app-home.page';

const adminUrl = () => process.env.ADMIN_URL ?? 'http://localhost:3001';
export const RETRY_INVALID_SESSION_HEADER =
  'X-Shopify-Retry-Invalid-Session-Request';

// The embedded App Home (application_url in shopify.app.toml) and its two API
// calls. All @Public(): there is no Requital session inside Shopify admin. The
// two API routes authenticate with the App Bridge ID token instead (the store
// comes only from the verified token); no cookie is read or set anywhere here.
@Controller('shopify/app')
export class ShopifyAppController {
  constructor(
    private readonly home: ShopifyAppHomeService,
    private readonly access: CustomerDataAccessService,
  ) {}

  // The page itself. Static apart from the public client id; per-store
  // frame-ancestors from the `shop` query parameter Shopify adds.
  @Public()
  @Get()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  page(@Query('shop') shop: unknown, @Res() res: Response) {
    const cfg = readShopifyConfig();
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', appHomeCsp(shop));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(
      renderAppHomeHtml({
        apiKey: cfg?.apiKey ?? null,
        privacyUrl: new URL('/legal/privacy', adminUrl()).toString(),
        supportUrl: new URL('/support', adminUrl()).toString(),
      }),
    );
  }

  @Public()
  @Get('app.js')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  script(@Res() res: Response) {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(APP_HOME_JS);
  }

  @Public()
  @Get('state')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async state(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const domain = this.home.authenticate(authorization);
      return await this.home.state(
        domain,
        bearerToken(authorization) as string,
      );
    } catch (e) {
      if (e instanceof ShopifySessionInvalid)
        res.setHeader(RETRY_INVALID_SESSION_HEADER, '1');
      throw e;
    }
  }

  // The App Home's read-only list of the last orders synced from this store.
  // Unlinked store: 404 (the page shows the link form instead).
  @Public()
  @Get('orders')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async orders(
    @Headers('authorization') authorization: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const session = this.home.authenticateSession(authorization);
      const r = await this.home.recentOrders(session.domain);
      if (!r) throw new NotFoundException('This store is not linked to a Requital shop.');
      // The list shows order numbers, totals and statuses for this store's
      // customers: logged like any other staff view of customer data.
      await this.access.logShopifyApp(r.shopId, session.userId, { resourceType: 'shopify_app_orders' }, req.ip);
      return { orders: r.orders };
    } catch (e) {
      if (e instanceof ShopifySessionInvalid) res.setHeader(RETRY_INVALID_SESSION_HEADER, '1');
      throw e;
    }
  }

  // Ten tries a minute per address: a code is 50 bits and single use, this only
  // keeps a scripted guesser from wasting Shopify token exchanges.
  @Public()
  @Post('link')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async link(
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: ShopifyAppLinkDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const domain = this.home.authenticate(authorization);
      return await this.home.link(
        domain,
        bearerToken(authorization) as string,
        dto.code,
      );
    } catch (e) {
      if (e instanceof ShopifySessionInvalid)
        res.setHeader(RETRY_INVALID_SESSION_HEADER, '1');
      throw e;
    }
  }
}
