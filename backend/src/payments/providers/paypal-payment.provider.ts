import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  CheckoutSession,
  CheckoutSessionOutcome,
  CreateCheckoutSessionParams,
  PaymentProvider,
  RefundPaymentParams,
  RefundResult,
  WebhookResult,
} from '../payment-provider.interface';
import { PaymentProviderNotConfiguredException } from '../payment-provider-not-configured.exception';
import { createLogger } from '../../common/logging/logger';
import { toMajorUnitString } from '../../common/currency-minor-units';
import { platformEnv } from '../../platform-config/platform-config.store';
import { outboundFetch } from '../../common/outbound-guard';

const logger = createLogger('PayPalPaymentProvider');
const PAYPAL_API_URL =
  process.env.PAYPAL_API_URL ?? 'https://api-m.sandbox.paypal.com';

interface PayPalOrderResponse {
  id: string;
  links?: { rel: string; href: string }[];
}

interface PayPalOrderState {
  status?: string;
  purchase_units?: {
    payments?: { captures?: { id: string; status?: string }[] };
  }[];
}

const ASK_TIMEOUT_MS = 15_000;

interface PayPalVerifyResponse {
  verification_status: string;
}

interface PayPalWebhookEvent {
  id: string;
  event_type: string;
  resource?: { id?: string; custom_id?: string };
}

interface PayPalHeaders {
  transmissionId: string;
  transmissionTime: string;
  certUrl: string;
  authAlgo: string;
  transmissionSig: string;
}

// Cached by clientId — avoids re-authenticating on every checkout/webhook
// call. ponytail: process-local Map, not shared across instances; a token
// re-fetch on a cold instance is cheap (one extra OAuth round-trip), so this
// doesn't need a shared cache to be correct, just to be a little faster.
const tokenCache = new Map<
  string,
  { accessToken: string; expiresAt: number }
>();

async function getAccessToken(
  clientId: string,
  clientSecret: string,
): Promise<string> {
  const cached = tokenCache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.accessToken;
  }
  const res = await outboundFetch('paypal')(`${PAYPAL_API_URL}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    throw new InternalServerErrorException(
      `PayPal OAuth error (${res.status}): ${await res.text()}`,
    );
  }
  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  // 60s safety margin so a cached token doesn't expire mid-flight.
  tokenCache.set(clientId, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  });
  return data.access_token;
}

// Real integration against PayPal's REST Orders v2 API (hosted checkout,
// create-then-capture) — mirrors TabbyPaymentProvider's MANDATORY GUARD +
// plain-fetch + per-shop-then-env credential fallback shape, adapted for
// PayPal's OAuth2 client-credentials auth. Credentials: { clientId,
// clientSecret, webhookId }, resolved per-shop via PaymentSettingsService
// and falling back to PAYPAL_CLIENT_ID/PAYPAL_CLIENT_SECRET/PAYPAL_WEBHOOK_ID
// for shops that haven't configured their own.
@Injectable()
export class PayPalPaymentProvider implements PaymentProvider {
  readonly name = 'paypal';

  isUsable(credentials: Record<string, string> | null): boolean {
    return !!(
      (credentials?.clientId ?? platformEnv('PAYPAL_CLIENT_ID')) &&
      (credentials?.clientSecret ?? platformEnv('PAYPAL_CLIENT_SECRET'))
    );
  }

  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSession> {
    // MANDATORY GUARD — do not remove: the "is this provider actually
    // usable" check must live here, inside the provider, not only in
    // whatever caller resolved credentials. An outer-only check has been
    // bypassed 3 times in this codebase's history by some other call path
    // that forgot to repeat it — see the first rule in
    // .claude/rules/payments.md.
    const clientId =
      params.credentials?.clientId ?? platformEnv('PAYPAL_CLIENT_ID');
    const clientSecret =
      params.credentials?.clientSecret ?? platformEnv('PAYPAL_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new PaymentProviderNotConfiguredException('PayPal');
    }

    const accessToken = await getAccessToken(clientId, clientSecret);
    const res = await outboundFetch('paypal')(`${PAYPAL_API_URL}/v2/checkout/orders`, {
      signal: params.signal,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            custom_id: String(params.orderId),
            amount: {
              currency_code: params.currency,
              value: toMajorUnitString(params.amount, params.currency),
            },
          },
        ],
        application_context: {
          return_url: params.successUrl,
          cancel_url: params.cancelUrl,
        },
      }),
    });
    if (!res.ok) {
      throw new InternalServerErrorException(
        `PayPal API error (${res.status}): ${await res.text()}`,
      );
    }
    const data = (await res.json()) as PayPalOrderResponse;
    const approveLink = data.links?.find((l) => l.rel === 'approve')?.href;
    if (!approveLink) {
      throw new InternalServerErrorException(
        'PayPal did not return an approve checkout URL',
      );
    }
    return { providerReference: data.id, checkoutUrl: approveLink };
  }

  // The shopper only approves on PayPal's page; the money moves when it is captured
  // here. PayPal-Request-Id makes a repeated capture answer the first one.
  async retrieveSessionOutcome(
    paypalOrderId: string,
    credentials?: Record<string, string> | null,
    opts: { collect?: boolean } = {},
  ): Promise<CheckoutSessionOutcome | null> {
    const clientId = credentials?.clientId ?? platformEnv('PAYPAL_CLIENT_ID');
    const clientSecret =
      credentials?.clientSecret ?? platformEnv('PAYPAL_CLIENT_SECRET');
    if (!clientId || !clientSecret) return null;
    const accessToken = await getAccessToken(clientId, clientSecret);
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
    const url = `${PAYPAL_API_URL}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`;
    const read = async () => {
      const res = await outboundFetch('paypal')(url, {
        headers,
        signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
      });
      // PayPal forgets an order nobody approved after a few hours.
      if (res.status === 404) return { status: 'VOIDED' } as PayPalOrderState;
      if (!res.ok) throw new Error(`PayPal answered ${res.status}`);
      return (await res.json()) as PayPalOrderState;
    };
    let order = await read();
    if (order.status === 'APPROVED') {
      if (opts.collect === false) return { status: 'unpaid' };
      const taken = await outboundFetch('paypal')(`${url}/capture`, {
        method: 'POST',
        headers: { ...headers, 'PayPal-Request-Id': `capture-${paypalOrderId}` },
        signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
        body: '{}',
      });
      // 422: the card was refused, or somebody captured it a moment ago.
      if (!taken.ok && taken.status !== 422)
        throw new Error(`PayPal capture answered ${taken.status}`);
      order = await read();
    }
    if (order.status === 'VOIDED') return { status: 'expired' };
    const capture = order.purchase_units
      ?.flatMap((u) => u.payments?.captures ?? [])
      .find((c) => c.status === 'COMPLETED');
    return capture
      ? { status: 'paid', chargeReference: capture.id }
      : { status: 'unpaid' };
  }

  // webhookSecret here is a JSON-encoded bundle of the shop's full
  // credentials ({ clientId, clientSecret, webhookId }), not a single
  // shared secret — see PaymentsService.handleWebhook's `gateway ===
  // 'paypal'` branch for why. Async, unlike every other provider here:
  // PayPal's verification is a remote API call, not a local HMAC
  // computation.
  async parseWebhookEvent(
    payload: Buffer,
    signatureHeader: string,
    webhookSecret?: string,
  ): Promise<WebhookResult | null> {
    const shopCredentials = webhookSecret
      ? (JSON.parse(webhookSecret) as Record<string, string>)
      : null;
    const clientId = shopCredentials?.clientId ?? platformEnv('PAYPAL_CLIENT_ID');
    const clientSecret =
      shopCredentials?.clientSecret ?? platformEnv('PAYPAL_CLIENT_SECRET');
    const webhookId =
      shopCredentials?.webhookId ?? platformEnv('PAYPAL_WEBHOOK_ID');
    // Same MANDATORY GUARD as createCheckoutSession above — a webhook for an
    // unconfigured shop must never be processed just because it arrived on
    // this route.
    if (!clientId || !clientSecret || !webhookId) {
      throw new PaymentProviderNotConfiguredException('PayPal');
    }

    const headers = JSON.parse(signatureHeader) as PayPalHeaders;
    const webhookEvent: unknown = JSON.parse(payload.toString('utf8'));
    const accessToken = await getAccessToken(clientId, clientSecret);
    const verifyRes = await outboundFetch('paypal')(
      `${PAYPAL_API_URL}/v1/notifications/verify-webhook-signature`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transmission_id: headers.transmissionId,
          transmission_time: headers.transmissionTime,
          cert_url: headers.certUrl,
          auth_algo: headers.authAlgo,
          transmission_sig: headers.transmissionSig,
          webhook_id: webhookId,
          webhook_event: webhookEvent,
        }),
      },
    );
    if (!verifyRes.ok) {
      throw new InternalServerErrorException(
        `PayPal webhook verification API error (${verifyRes.status}): ${await verifyRes.text()}`,
      );
    }
    const verification = (await verifyRes.json()) as PayPalVerifyResponse;
    if (verification.verification_status !== 'SUCCESS') {
      logger.warn('webhook signature verification failed');
      return null;
    }

    const event = webhookEvent as PayPalWebhookEvent;
    const orderId = Number(event.resource?.custom_id);
    if (!orderId) return null;

    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      return {
        providerReference: event.id,
        orderId,
        status: 'paid',
        chargeReference: event.resource?.id,
        // Same advancement Tabby/Tamara have always returned - see the longer
        // note in StripePaymentProvider for why the omission was an
        // inventory-integrity gap rather than a cosmetic one.
        advanceOrderStatus: 'confirmed',
      };
    }
    if (event.event_type === 'PAYMENT.CAPTURE.DENIED') {
      return { providerReference: event.id, orderId, status: 'failed' };
    }
    // CHECKOUT.ORDER.APPROVED and anything else: not a capture outcome yet,
    // nothing for the order record to reflect.
    return null;
  }

  async refundPayment(params: RefundPaymentParams): Promise<RefundResult> {
    const clientId =
      params.credentials?.clientId ?? platformEnv('PAYPAL_CLIENT_ID');
    const clientSecret =
      params.credentials?.clientSecret ?? platformEnv('PAYPAL_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new PaymentProviderNotConfiguredException('PayPal');
    }
    const accessToken = await getAccessToken(clientId, clientSecret);
    const res = await outboundFetch('paypal')(
      `${PAYPAL_API_URL}/v2/payments/captures/${params.chargeReference}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        // Phase 2a/A4: RefundPaymentParams now carries the original charge's
        // currency, so this no longer hardcodes 'AED'. Serialised through
        // toMajorUnitString for the same reason the charge path is — PayPal
        // reads "10.50" and "10.500" as different amounts.
        body: JSON.stringify({
          amount: {
            currency_code: params.currency,
            value: toMajorUnitString(params.amount, params.currency),
          },
        }),
      },
    );
    if (!res.ok) {
      throw new InternalServerErrorException(
        `PayPal refund API error (${res.status}): ${await res.text()}`,
      );
    }
    const data = (await res.json()) as { id: string };
    return { providerReference: data.id };
  }
}
