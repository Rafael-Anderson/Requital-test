import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { MapsHealthService } from './maps-health.service';
import { ReportMapsErrorDto } from './dto/report-maps-error.dto';
import { ReportMapsOkDto } from './dto/report-maps-ok.dto';

// The storefront reports a Google Maps failure here (shopper origin).
@Controller('public/:shopSlug')
export class PublicMapsHealthController {
  constructor(private readonly service: MapsHealthService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Public()
  @Post('maps-error')
  @HttpCode(204)
  async report(
    @Param('shopSlug') shopSlug: string,
    @Body() dto: ReportMapsErrorDto,
  ) {
    await this.service.report(shopSlug, dto);
  }

  // The map was drawn on this shop's own web address.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Public()
  @Post('maps-ok')
  @HttpCode(204)
  async working(
    @Param('shopSlug') shopSlug: string,
    @Body() dto: ReportMapsOkDto,
  ) {
    await this.service.working(shopSlug, dto);
  }
}
