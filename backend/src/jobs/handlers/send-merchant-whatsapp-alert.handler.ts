import {
  sendPlatformWhatsAppAlertOrThrow,
  sendWhatsAppStub,
} from '../../common/whatsapp';
import { sendEmailOrThrow, textToSimpleHtml } from '../../common/email';
import { requitalEmailLogoBlock } from '../../common/brand-email';
import { createLogger } from '../../common/logging/logger';
import { platformWhatsAppConfigured } from '../../platform-config/platform-config.store';
import type { SendMerchantWhatsAppAlertJobPayload } from '../jobs.types';

const logger = createLogger('MerchantAlertJob');

export const MERCHANT_ALERT_EMAIL_SUBJECT = 'Action needed in your Requital store';

// A merchant alert goes by the Requital WhatsApp account when it is set up and
// the outlet has a number. When WhatsApp is NOT set up, the outlet has no
// usable number, or the WhatsApp send fails, the SAME alert goes by email to the
// shop owner (the shop's first admin). Before this, an unconfigured platform
// WhatsApp account sent every merchant alert to a log-only stub, so the alert
// silently went nowhere.
//
// One job = one alert: the enqueue sites already deduplicate (job idempotency
// keys and their own claim windows), and the email is sent inside the same job,
// so it shares that window. A failed email throws, so the queue retries it with
// backoff and eventually dead-letters it, the same discipline as send_email.
//
// A driver message (driver run link) is not a merchant alert: it is never
// emailed to the owner and keeps the old behaviour.
export async function handleSendMerchantWhatsAppAlertJob(
  payload: SendMerchantWhatsAppAlertJobPayload,
  shopId: number,
  ownerEmail: (shopId: number) => Promise<string | null>,
): Promise<void> {
  const merchantAlert = payload.audience !== 'driver' && !payload.sensitive;
  const to = payload.to || null;

  if (to && platformWhatsAppConfigured()) {
    try {
      await sendPlatformWhatsAppAlertOrThrow(to, payload.body, {
        sensitive: payload.sensitive,
      });
      return;
    } catch (err) {
      if (!merchantAlert) throw err;
      logger.warn('merchant WhatsApp alert failed, sending it by email', {
        shopId,
        error: err instanceof Error ? err.name : 'non-error',
      });
    }
  }

  if (merchantAlert) {
    const email = await ownerEmail(shopId);
    if (email) {
      const text = `${payload.body}\n\nYou are receiving this by email because WhatsApp alerts are not available for your store right now.`;
      // Requital's own alert to the merchant, so it carries the Requital logo.
      await sendEmailOrThrow(email, MERCHANT_ALERT_EMAIL_SUBJECT, text, {
        html: `<div style="max-width:480px;margin:0 auto;">${requitalEmailLogoBlock()}${textToSimpleHtml(text)}</div>`,
      });
      return;
    }
    logger.warn('merchant alert has no WhatsApp and no owner email', {
      shopId,
    });
  }

  // Old behaviour for what is left: a driver message without a platform
  // WhatsApp account, or an alert with nowhere real to go.
  if (to) sendWhatsAppStub(to, payload.body, payload.sensitive);
}
