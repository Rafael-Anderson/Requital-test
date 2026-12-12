import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { JobsService } from '../jobs/jobs.service';
import { JobsWorkerService } from '../jobs/jobs.worker.service';
import type { SendWhatsAppOrderConfirmationJobPayload } from '../jobs/jobs.types';
import { WhatsAppSettingsService } from '../whatsapp/whatsapp-settings.service';
import { MetaWhatsAppProvider } from '../whatsapp/providers/meta-whatsapp.provider';
import {
  MetaGraphError,
  isRetryableMetaError,
} from '../whatsapp/meta-graph-error';
import {
  buildConfirmationMessage,
  deliveryEstimate,
  firstName,
  pickConfirmationTemplate,
  type ConfirmationSettings,
} from '../whatsapp/order-confirmation-template';
import { normalizePhoneToE164 } from '../common/phone';
import { createLogger } from '../common/logging/logger';

const logger = createLogger('WhatsAppOrderConfirmation');

export const ORDER_CONFIRMATION_KIND = 'order_confirmation';

export type ConfirmationStatus = 'queued' | 'sent' | 'failed' | 'skipped';

// Thrown by the job handler for a failure worth retrying (Meta busy, rate
// limited, network): the queue retries with backoff. Anything else is recorded
// as failed and NOT retried (a missing template stays missing).
class RetryableSendError extends Error {}

// The customer's WhatsApp order confirmation (a Meta utility template), sent
// through the job queue with one idempotency key per order, so a webhook retry,
// a status flap or a second trigger never sends it twice. Never throws into the
// order flow: enqueueing and sending both swallow their own failures.
@Injectable()
export class WhatsAppOrderConfirmationService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobs: JobsService,
    private readonly worker: JobsWorkerService,
    private readonly settings: WhatsAppSettingsService,
    private readonly meta: MetaWhatsAppProvider,
  ) {}

  onModuleInit(): void {
    this.worker.registerHandler(
      'send_whatsapp_order_confirmation',
      (payload, shopId) =>
        this.send(
          shopId,
          (payload as SendWhatsAppOrderConfirmationJobPayload).orderId,
        ),
    );
  }

  async loadSettings(shopId: number): Promise<
    ConfirmationSettings & {
      defaultLanguage: string | null;
    }
  > {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT waConfirmEnabled, waConfirmTemplateName, waConfirmTemplateLanguage,
              waConfirmTemplateNameAr, waConfirmTemplateLanguageAr, defaultLanguage
         FROM shop WHERE id = ?`,
      [shopId],
    );
    const r = rows[0];
    return {
      enabled: !!r?.waConfirmEnabled,
      templateName: (r?.waConfirmTemplateName as string | null) ?? null,
      templateLanguage: (r?.waConfirmTemplateLanguage as string | null) ?? null,
      templateNameAr: (r?.waConfirmTemplateNameAr as string | null) ?? null,
      templateLanguageAr:
        (r?.waConfirmTemplateLanguageAr as string | null) ?? null,
      defaultLanguage: (r?.defaultLanguage as string | null) ?? null,
    };
  }

  // True when this shop sends the template (so the caller skips the old
  // free-text confirmation). The caller has already checked the
  // notify_customers_whatsapp flag and that the order is not a marketplace one.
  async enqueueIfEnabled(shopId: number, orderId: number): Promise<boolean> {
    try {
      const s = await this.loadSettings(shopId);
      if (!s.enabled) return false;
      if (!(await this.settings.resolveCredentials(shopId))) return false;
      await this.db.execute(
        `INSERT IGNORE INTO orderwhatsappmessage (shopId, orderId, kind, status)
         SELECT o.shopId, o.id, ?, 'queued' FROM \`order\` o WHERE o.id = ? AND o.shopId = ?`,
        [ORDER_CONFIRMATION_KIND, orderId, shopId],
      );
      await this.jobs.enqueue(
        shopId,
        'send_whatsapp_order_confirmation',
        { orderId },
        `order:${orderId}:wa-confirmation`,
        { maxAttempts: 4 },
      );
      return true;
    } catch (err) {
      logger.error(`order #${orderId}: WhatsApp confirmation not queued`, {
        orderId,
        shopId,
        error: err instanceof Error ? err.name : 'non-error',
      });
      return true;
    }
  }

  private async record(
    shopId: number,
    orderId: number,
    status: ConfirmationStatus,
    fields: {
      reason?: string | null;
      message?: string | null;
      templateName?: string | null;
      templateLanguage?: string | null;
      providerReference?: string | null;
    } = {},
  ): Promise<void> {
    await this.db.execute(
      `INSERT INTO orderwhatsappmessage
         (shopId, orderId, kind, status, reason, message, templateName, templateLanguage, providerReference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), reason = VALUES(reason),
         message = VALUES(message), templateName = VALUES(templateName),
         templateLanguage = VALUES(templateLanguage),
         providerReference = VALUES(providerReference)`,
      [
        shopId,
        orderId,
        ORDER_CONFIRMATION_KIND,
        status,
        fields.reason ?? null,
        fields.message ? fields.message.slice(0, 1000) : null,
        fields.templateName ?? null,
        fields.templateLanguage ?? null,
        fields.providerReference ?? null,
      ],
    );
  }

  // The job handler. The order is read with the JOB's shopId, and only that
  // shop's credentials are used, so one shop's job can never send with another
  // shop's account or for another shop's order.
  async send(shopId: number, orderId: number): Promise<void> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopOrderNumber, o.customerName, o.customerPhone, o.trackingToken,
              DATE_FORMAT(o.deliveryDate, '%Y-%m-%d') AS deliveryDateKey, o.deliveryTimeSlot,
              s.countryCode
         FROM \`order\` o JOIN shop s ON s.id = o.shopId
        WHERE o.id = ? AND o.shopId = ?`,
      [orderId, shopId],
    );
    const order = rows[0];
    if (!order) return;
    const existing = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM orderwhatsappmessage WHERE orderId = ? AND shopId = ? AND kind = ?`,
      [orderId, shopId, ORDER_CONFIRMATION_KIND],
    );
    if (existing[0]?.status === 'sent') return;

    const s = await this.loadSettings(shopId);
    const credentials = await this.settings.resolveCredentials(shopId);
    if (!credentials) {
      await this.record(shopId, orderId, 'skipped', {
        reason: 'not_configured',
        message: 'WhatsApp Business API credentials are not saved.',
      });
      return;
    }
    const to = normalizePhoneToE164(
      order.customerPhone as string,
      order.countryCode as string | null,
    );
    if (!to) {
      logger.warn(
        `order #${orderId}: customer phone is not a valid number, WhatsApp confirmation skipped`,
        { orderId, shopId },
      );
      await this.record(shopId, orderId, 'skipped', {
        reason: 'invalid_phone',
        message: 'The customer phone number is not a valid mobile number.',
      });
      return;
    }
    const token = order.trackingToken as string | null;
    if (!token) {
      await this.record(shopId, orderId, 'skipped', {
        reason: 'no_tracking_link',
        message: 'This order has no tracking link.',
      });
      return;
    }
    const template = pickConfirmationTemplate(s, s.defaultLanguage);
    const message = buildConfirmationMessage({
      to,
      templateName: template.name,
      language: template.language,
      firstName: firstName(order.customerName as string),
      orderNumber: `#${order.shopOrderNumber}`,
      estimate: deliveryEstimate(
        order.deliveryDateKey as string | null,
        order.deliveryTimeSlot as string | null,
        template.arabic,
      ),
      trackingSuffix: token,
    });
    try {
      const sent = await this.meta.sendTemplate(message, credentials);
      await this.record(shopId, orderId, 'sent', {
        templateName: template.name,
        templateLanguage: template.language,
        providerReference: sent.providerReference || null,
      });
      logger.info('WhatsApp order confirmation sent', { orderId, shopId });
    } catch (err) {
      const friendly = err instanceof MetaGraphError ? err.friendly : null;
      const retryable = friendly ? isRetryableMetaError(friendly) : true;
      await this.record(shopId, orderId, 'failed', {
        reason: friendly?.reason ?? 'network',
        message:
          friendly?.message ??
          'Could not reach Meta. The message is retried shortly.',
        templateName: template.name,
        templateLanguage: template.language,
      });
      logger.warn('WhatsApp order confirmation failed', {
        orderId,
        shopId,
        reason: friendly?.reason ?? 'network',
        code: friendly?.details.code ?? null,
        retryable,
      });
      if (retryable) throw new RetryableSendError('retry');
    }
  }

  // The last send, for the order's timeline. Shop-scoped.
  async lastStatus(shopId: number, orderId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT status, reason, message, updatedAt FROM orderwhatsappmessage
        WHERE orderId = ? AND shopId = ? AND kind = ?`,
      [orderId, shopId, ORDER_CONFIRMATION_KIND],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      status: r.status as ConfirmationStatus,
      reason: (r.reason as string | null) ?? null,
      message: (r.message as string | null) ?? null,
      at: r.updatedAt as Date,
    };
  }
}
