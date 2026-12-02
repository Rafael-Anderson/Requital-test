import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { DatabaseService } from '../database/database.service';
import { JobsService } from '../jobs/jobs.service';
import { Public } from '../auth/decorators/public.decorator';
import { createLogger } from '../common/logging/logger';
import { checkSliderWebhookAuth } from './slider-webhook-auth';
import { platformEnv } from '../platform-config/platform-config.store';
import { SliderTrackingService } from './slider-tracking.service';
import { cleanReportedStatus } from './slider/slider-status-map';
import { recordSliderCall } from './slider-webhook-calls';

const logger = createLogger('SliderWebhookController');

// Slider's documented payload (partner API v1, "Webhook payload").
interface SliderWebhookPayload {
  order_number?: unknown;
  order_id?: unknown;
  status?: unknown;
  estimated_delivery_time?: unknown;
  tracking_link?: unknown;
  driver_info?: {
    name?: unknown;
    phone_number?: unknown;
    latitude?: unknown;
    longitude?: unknown;
    vehicle?: unknown;
  } | null;
  timestamp?: unknown;
}

function positiveInt(v: unknown): number | null {
  const n =
    typeof v === 'string' && /^\d{1,15}$/.test(v.trim()) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
}

// @Public: Slider calls this directly. Auth is the platform webhook token,
// checked FIRST, before any lookup or enqueue, and it fails closed (an
// unconfigured token rejects everything). Every call leaves one
// sliderwebhookcall row (outcome and reason, no customer data) and one log
// line, so "is Slider reaching us, and is it refused" is answerable. The real
// work runs in the queued job (SliderWebhookJobHandler) so the 2xx is fast, as
// Slider asks.
@Public()
@Controller('slider')
export class SliderWebhookController {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobsService: JobsService,
    private readonly tracking: SliderTrackingService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async handleWebhook(@Body() body: SliderWebhookPayload, @Req() req: Request) {
    const auth = checkSliderWebhookAuth(
      req.headers,
      platformEnv('SLIDER_WEBHOOK_TOKEN'),
    );
    const reportedStatus = cleanReportedStatus(body?.status);
    const sliderOrderNumber = positiveInt(body?.order_number);
    if (!auth.ok) {
      await recordSliderCall(this.db, {
        outcome: 'rejected',
        reason: auth.reason,
        sliderOrderNumber,
        reportedStatus,
      });
      logger.warn('Slider webhook rejected', { reason: auth.reason });
      throw new UnauthorizedException('Invalid webhook token');
    }

    const orderId = positiveInt(body?.order_id);
    if (!sliderOrderNumber || !reportedStatus) {
      // Acknowledged so Slider stops retrying something that cannot parse.
      await recordSliderCall(this.db, {
        outcome: 'ignored',
        reason: 'malformed',
        tokenHeader: auth.header,
        orderId,
        sliderOrderNumber,
        reportedStatus,
      });
      logger.warn('Slider webhook ignored', { reason: 'malformed' });
      return { received: true };
    }

    const delivery = await this.tracking.findDelivery(
      orderId,
      sliderOrderNumber,
    );
    if (!delivery) {
      await recordSliderCall(this.db, {
        outcome: 'ignored',
        reason: 'unknown_delivery',
        tokenHeader: auth.header,
        sliderOrderNumber,
        reportedStatus,
      });
      logger.warn('Slider webhook for unknown order', {
        sliderOrderNumber,
        status: reportedStatus,
      });
      return { received: true };
    }

    const callId = await recordSliderCall(this.db, {
      outcome: 'accepted',
      reason: 'queued',
      tokenHeader: auth.header,
      shopId: delivery.shopId,
      orderId: delivery.orderId,
      sliderOrderNumber,
      reportedStatus,
    });
    const d = body.driver_info;
    const ts =
      typeof body.timestamp === 'string' || typeof body.timestamp === 'number'
        ? String(body.timestamp).slice(0, 40)
        : String(callId ?? Date.now());
    await this.jobsService.enqueue(
      delivery.shopId,
      'process_slider_webhook',
      {
        shopId: delivery.shopId,
        orderId: delivery.orderId,
        deliveryId: delivery.id,
        sliderOrderNumber,
        callId,
        status:
          typeof body.status === 'string'
            ? body.status.slice(0, 64)
            : reportedStatus,
        trackingLink:
          typeof body.tracking_link === 'string'
            ? body.tracking_link.slice(0, 255)
            : null,
        estimatedDeliveryTime:
          typeof body.estimated_delivery_time === 'number' ||
          typeof body.estimated_delivery_time === 'string'
            ? body.estimated_delivery_time
            : null,
        driverInfo:
          d && typeof d === 'object'
            ? {
                name: typeof d.name === 'string' ? d.name : undefined,
                phone_number:
                  typeof d.phone_number === 'string'
                    ? d.phone_number
                    : undefined,
                latitude:
                  typeof d.latitude === 'number' ? d.latitude : undefined,
                longitude:
                  typeof d.longitude === 'number' ? d.longitude : undefined,
                vehicle: typeof d.vehicle === 'string' ? d.vehicle : undefined,
              }
            : null,
      },
      `slider-webhook-${delivery.id}-${sliderOrderNumber}-${reportedStatus}-${ts}`,
    );
    logger.info('Slider webhook accepted', {
      shopId: delivery.shopId,
      orderId: delivery.orderId,
      sliderOrderNumber,
      status: reportedStatus,
      tokenHeader: auth.header,
    });
    return { received: true };
  }
}
