import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { WebhookLogService } from '../webhook-log/webhook-log.service';
import { createLogger } from '../common/logging/logger';
import { JobsWorkerService } from '../jobs/jobs.worker.service';
import type { ProcessSliderWebhookJobPayload } from '../jobs/jobs.types';
import { SliderTrackingService } from './slider-tracking.service';
import { cleanReportedStatus } from './slider/slider-status-map';
import { finishSliderCall } from './slider-webhook-calls';

const logger = createLogger('SliderWebhookHandler');

// The queued half of the Slider webhook (the controller authenticates, matches
// the delivery and records the call, then queues this). Everything a status
// report changes goes through SliderTrackingService.apply, the same path the
// polling fallback uses.
@Injectable()
export class SliderWebhookJobHandler implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly tracking: SliderTrackingService,
    private readonly webhookLogService: WebhookLogService,
    private readonly jobsWorkerService: JobsWorkerService,
  ) {}

  onModuleInit(): void {
    this.jobsWorkerService.registerHandler(
      'process_slider_webhook',
      (payload) => this.handle(payload as ProcessSliderWebhookJobPayload),
    );
  }

  async handle(payload: ProcessSliderWebhookJobPayload): Promise<void> {
    const deliveryId =
      payload.deliveryId ??
      (
        await this.tracking.findDelivery(
          payload.orderId,
          payload.sliderOrderNumber,
        )
      )?.id;
    const reported = cleanReportedStatus(payload.status) ?? 'unknown';
    if (!deliveryId) {
      await finishSliderCall(
        this.db,
        payload.callId,
        'ignored',
        'unknown_delivery',
      );
      await this.webhookLogService.log(
        payload.shopId,
        'slider',
        reported,
        'ignored',
      );
      logger.warn('Slider webhook for unknown order', {
        shopId: payload.shopId,
        sliderOrderNumber: payload.sliderOrderNumber,
      });
      return;
    }
    const d = payload.driverInfo;
    const result = await this.tracking.apply(
      {
        deliveryId,
        status: payload.status,
        driver: d
          ? {
              name: d.name,
              phoneNumber: d.phone_number,
              latitude: d.latitude,
              longitude: d.longitude,
              vehicle: d.vehicle,
            }
          : null,
        trackingUrl: payload.trackingLink,
        etaMinutes: payload.estimatedDeliveryTime,
      },
      'webhook',
    );
    await finishSliderCall(
      this.db,
      payload.callId,
      result.outcome,
      result.reason,
    );
    await this.webhookLogService.log(
      payload.shopId,
      'slider',
      reported,
      result.outcome === 'accepted' ? 'success' : result.outcome,
    );
    logger.info('Slider webhook processed', {
      shopId: payload.shopId,
      orderId: payload.orderId,
      sliderOrderNumber: payload.sliderOrderNumber,
      status: reported,
      outcome: result.outcome,
      reason: result.reason,
    });
  }
}
