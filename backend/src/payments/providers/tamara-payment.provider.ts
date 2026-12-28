import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  CheckoutSession,
  CheckoutSessionOutcome,
  CreateCheckoutSessionParams,
  PaymentProvider,
  WebhookResult,
} from '../payment-provider.interface';
import { PaymentProviderNotConfiguredException } from '../payment-provider-not-configured.exception';
import { verifyHmacSha256 } from '../webhook-signature';
import { createLogger } from '../../common/logging/logger';
import { toMajorUnitString } from '../../common/currency-minor-units';
import { platformEnv } from '../../platform-config/platform-config.store';
import { outboundFetch } from '../../common/outbound-guard';

const logger = createLogger('TamaraPaymentProvider');
const DEFAULT_TAMARA_API_URL = 'https://api-sandbox.tamara.co';
const ASK_TIMEOUT_MS = 15_000;

interface TamaraCheckoutResponse {
  order_id: string;
  checkout_id: string;
  checkout_url: string;
}

// Tamara's webhook payload — order_reference_id is what we supplied as
// our own orderId at checkout creation (see createCheckoutSession).
interface TamaraWebhookPayload {
  order_id: string;
  order_reference_id: string;
  event_type:
    'order_expired' | 'order_approved' | 'order_declined' | 'order_canceled';
}

// Real BNPL integration against Tamara's Checkout API. Credentials:
// { apiUrl, apiToken, notificationToken } — apiToken is a static bearer
// token (Tamara doesn't use a full OAuth2 client-credentials dance, just a
// long-lived merchant token, hence "OAuth bearer" meaning "Authorization:
// Bearer <token>", not a token-exchange flow), notificationToken is the
// shared secret webhook deliveries are HMAC-signed against. Falls back to
// the platform-level TAMARA_API_URL/TAMARA_TOKEN/TAMARA_NOTIFICATION_TOKEN
// env vars for shops that haven't configured their own, same
// bring-your-own-keys pattern as every other provider here.
@Injectable()
export class TamaraPaymentProvider implements PaymentProvider {
  readonly name = 'tamara';

  isUsable(credentials: Record<string, string> | null): boolean {
    return !!(credentials?.apiToken ?? platformEnv('TAMARA_TOKEN'));
  }

  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSession> {
    // MANDATORY GUARD — do not remove: same reasoning as
    // TabbyPaymentProvider's own copy of this comment. This check must
    // live inside the provider itself, not only in the caller that
    // resolved credentials — an outer-only check has been bypassed 3 times
    // in this codebase's history by some other call path forgetting to
    // repeat it. See the first rule in .claude/rules/payments.md.
    const apiToken =
      params.credentials?.apiToken ?? platformEnv('TAMARA_TOKEN');
    if (!apiToken) {
      throw new PaymentProviderNotConfiguredException('Tamara');
    }
    const apiUrl =
      params.credentials?.apiUrl ??
      process.env.TAMARA_API_URL ??
      DEFAULT_TAMARA_API_URL;

    const res = await outboundFetch('tamara')(`${apiUrl}/checkout`, {
      signal: params.signal,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        order_reference_id: String(params.orderId),
        // Without it Tamara opens in Arabic for someone it does not know yet.
        ...(params.language && {
          locale: params.language === 'ar' ? 'ar_SA' : 'en_US',
        }),
        total_amount: {
          amount: toMajorUnitString(params.amount, params.currency),
          currency: params.currency,
        },
        merchant_url: {
          success: params.successUrl,
          failure: params.cancelUrl,
          cancel: params.cancelUrl,
          notification: params.successUrl,
        },
      }),
    });
    if (!res.ok) {
      throw new InternalServerErrorException(
        `Tamara API error (${res.status}): ${await res.text()}`,
      );
    }
    const data = (await res.json()) as TamaraCheckoutResponse;
    if (!data.checkout_url) {
      throw new InternalServerErrorException(
        'Tamara did not return a checkout URL',
      );
    }
    return {
      // Tamara's own order id: what the payment is asked about later.
      providerReference: data.order_id ?? data.checkout_id,
      checkoutUrl: data.checkout_url,
    };
  }

  // 'approved' means the shopper is done and Tamara waits for the shop to accept
  // ("authorise"); asking twice answers the same.
  async retrieveSessionOutcome(
    tamaraOrderId: string,
    credentials?: Record<string, string> | null,
  ): Promise<CheckoutSessionOutcome | null> {
    const apiToken = credentials?.apiToken ?? platformEnv('TAMARA_TOKEN');
    if (!apiToken) return null;
    const apiUrl =
      credentials?.apiUrl ??
      process.env.TAMARA_API_URL ??
      DEFAULT_TAMARA_API_URL;
    const headers = {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    };
    const url = `${apiUrl}/orders/${encodeURIComponent(tamaraOrderId)}`;
    const res = await outboundFetch('tamara')(url, {
      headers,
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Tamara answered ${res.status}`);
    const order = (await res.json()) as { status?: string };
    switch ((order.status ?? '').toLowerCase()) {
      case 'approved': {
        const accepted = await outboundFetch('tamara')(`${url}/authorise`, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
        });
        if (!accepted.ok)
          throw new Error(`Tamara authorisation answered ${accepted.status}`);
        return { status: 'paid', chargeReference: tamaraOrderId };
      }
      case 'authorised':
      case 'partially_captured':
      case 'fully_captured':
        return { status: 'paid', chargeReference: tamaraOrderId };
      case 'declined':
      case 'expired':
      case 'canceled':
        return { status: 'expired' };
      case 'new':
        return { status: 'unpaid' };
      default:
        return null;
    }
  }

  parseWebhookEvent(
    payload: Buffer,
    signatureHeader: string,
    webhookSecret?: string,
  ): WebhookResult | null {
    // Same MANDATORY GUARD as createCheckoutSession above.
    const secret = webhookSecret ?? platformEnv('TAMARA_NOTIFICATION_TOKEN');
    if (!secret) {
      throw new PaymentProviderNotConfiguredException('Tamara');
    }
    if (!verifyHmacSha256(payload, signatureHeader, secret)) {
      logger.warn('webhook signature verification failed');
      return null;
    }

    const event = JSON.parse(payload.toString('utf8')) as TamaraWebhookPayload;
    const orderId = Number(event.order_reference_id);
    if (!orderId) return null;

    if (event.event_type === 'order_approved') {
      return {
        providerReference: event.order_id,
        orderId,
        status: 'paid',
        chargeReference: event.order_id,
        advanceOrderStatus: 'confirmed',
      };
    }
    if (
      event.event_type === 'order_declined' ||
      event.event_type === 'order_expired'
    ) {
      return {
        providerReference: event.order_id,
        orderId,
        status: 'failed',
        advanceOrderStatus: 'cancelled',
      };
    }
    // order_canceled: the merchant/customer already cancelled through some
    // other path — nothing further for this webhook to drive.
    return null;
  }
}
