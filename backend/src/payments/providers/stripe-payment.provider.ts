import { Injectable, InternalServerErrorException } from '@nestjs/common';
import Stripe from 'stripe';
import {
  PROVIDER_CALL_TIMEOUT_MS,
  CheckoutSession,
  CreateCheckoutSessionParams,
  PaymentProvider,
  RefundPaymentParams,
  RefundResult,
  WebhookResult,
  CheckoutSessionOutcome,
  ConnectionTestResult,
} from '../payment-provider.interface';
import { toMinorUnits } from '../../common/currency-minor-units';
import {
  PaymentCurrencyNotSupportedException,
  isGatewayCurrencyBlocked,
} from '../blocked-gateway-currencies';
import { platformEnv } from '../../platform-config/platform-config.store';
import {
  assertOutboundAllowed,
  outboundFetch,
} from '../../common/outbound-guard';

// The Playwright suite's fake Stripe API (e2e/fake-stripe.ts). Honoured only
// when E2E_FAKE_STRIPE_URL names a LOCAL http(s) origin AND NODE_ENV is not
// production, so no deployed environment can redirect Stripe calls by
// accident; anything else is ignored and the real API is used.
export function fakeStripeApi(): {
  host: string;
  port: number;
  protocol: 'http' | 'https';
} | null {
  const raw = process.env.E2E_FAKE_STRIPE_URL?.trim();
  if (!raw || process.env.NODE_ENV === 'production') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const protocol = url.protocol === 'http:' ? 'http' : 'https';
  return {
    host: url.hostname,
    port: Number(url.port) || (protocol === 'http' ? 80 : 443),
    protocol,
  };
}

@Injectable()
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe';
  // Platform-level fallback only — see the class comment below on why
  // webhook verification can't yet be fully per-shop.
  // Read per call (a platform setting can change at runtime, see
  // platform-config.store.ts), never cached on the instance.
  private get webhookSecret(): string {
    return platformEnv('STRIPE_WEBHOOK_SECRET') ?? '';
  }

  // One Stripe client per secret key, not a single shared instance — a
  // merchant's own secretKey (Shopify-style bring-your-own-keys, see
  // PaymentSettingsService) means each shop's checkout session must be
  // created against *their* Stripe account, not the platform's. Keyed by
  // key value so repeated calls for the same shop (or the platform default,
  // when a shop hasn't configured its own) don't reconstruct a client every
  // time. Falls back to the platform's STRIPE_SECRET_KEY env var when no
  // per-shop credentials were resolved — preserves the original behavior
  // for every shop that predates per-shop credential storage.
  private readonly clients = new Map<string, Stripe>();

  // Unit tests pass a fake for testConnection's balance read. Without one, under
  // NODE_ENV=test testConnection never calls Stripe (it answers "could not reach",
  // which changes no status), so no spec can reach the real API by saving a key.
  constructor(
    private readonly balanceReader?: (secretKey: string) => Promise<unknown>,
  ) {}

  private clientFor(secretKey: string | undefined): Stripe {
    const key = secretKey ?? platformEnv('STRIPE_SECRET_KEY');
    if (!key) {
      throw new InternalServerErrorException(
        "No Stripe secret key configured: set it on the shop's Payment Gateways settings, or STRIPE_SECRET_KEY as a platform fallback",
      );
    }
    const fake = fakeStripeApi();
    // Every use of this client is a network call (webhooks verify statically).
    if (!fake && process.env.NODE_ENV !== 'test')
      assertOutboundAllowed('stripe');
    let client = this.clients.get(key);
    if (!client) {
      client = fake
        ? new Stripe(key, fake)
        : process.env.NODE_ENV === 'test'
          ? // Tests reach the guard through the SDK, so a mocked fetch still works.
            new Stripe(key, {
              httpClient: Stripe.createFetchHttpClient(outboundFetch('stripe')),
            })
          : new Stripe(key);
      this.clients.set(key, client);
    }
    return client;
  }

  // FIXED (was a KNOWN GAP): webhook signature verification is now genuinely
  // per-shop. A merchant using their own Stripe account points their
  // Stripe Dashboard webhook config at /payments/webhook/stripe/:shopId
  // (see PaymentsWebhookController) instead of the platform-wide route —
  // the shop is known from the URL itself, before signature verification
  // even starts, so PaymentsService.handleWebhook can resolve *that shop's*
  // stored webhookSecret credential and pass it in here. The legacy
  // /payments/webhook/stripe route (no shopId) still works exactly as
  // before, verifying against the platform's STRIPE_WEBHOOK_SECRET — for
  // shops that never configured their own Stripe credentials and stayed on
  // the platform account.
  isUsable(credentials: Record<string, string> | null): boolean {
    return !!(credentials?.secretKey ?? platformEnv('STRIPE_SECRET_KEY'));
  }

  // A harmless authenticated read (the account balance) with the SHOP'S OWN secret
  // key; never the platform fallback, so a merchant's test says something about
  // their own key. An authentication_error is the only "rejected" answer.
  async testConnection(
    credentials: Record<string, string> | null,
  ): Promise<ConnectionTestResult> {
    const key = credentials?.secretKey?.trim();
    if (!key) {
      return {
        ok: false,
        rejected: false,
        message: 'Save a Stripe secret key first.',
      };
    }
    try {
      if (this.balanceReader) {
        await this.balanceReader(key);
      } else if (process.env.NODE_ENV === 'test') {
        return {
          ok: false,
          rejected: false,
          message: 'Could not reach Stripe.',
        };
      } else {
        await this.clientFor(key).balance.retrieve(
          {},
          { timeout: PROVIDER_CALL_TIMEOUT_MS },
        );
      }
      return {
        ok: true,
        rejected: false,
        message: 'Stripe accepted the secret key.',
      };
    } catch (err) {
      const e = err as { type?: unknown; rawType?: unknown };
      if (
        e?.type === 'StripeAuthenticationError' ||
        e?.rawType === 'authentication_error'
      ) {
        return {
          ok: false,
          rejected: true,
          message: 'Stripe rejected the secret key.',
        };
      }
      if (e?.type === 'StripePermissionError') {
        return {
          ok: false,
          rejected: false,
          message:
            'Stripe accepted the key but it lacks permission to read the account. Use a secret key or give the restricted key read access.',
        };
      }
      return { ok: false, rejected: false, message: 'Could not reach Stripe.' };
    }
  }

  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSession> {
    // MANDATORY GUARD: Stripe checkout is blocked for the three-decimal
    // currencies until the owner decides the handling (see
    // blocked-gateway-currencies.ts). Lives here, not only in the early
    // rejections, so no call path can bypass it. Refunds are unaffected.
    if (isGatewayCurrencyBlocked(this.name, params.currency)) {
      throw new PaymentCurrencyNotSupportedException(
        this.name,
        params.currency,
      );
    }
    const stripe = this.clientFor(params.credentials?.secretKey);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [
          {
            price_data: {
              currency: params.currency.toLowerCase(),
              product_data: {
                name: params.company?.label ?? `Order #${params.orderNumber}`,
              },
              // Minor units, per the currency's own exponent - NOT a fixed
              // x100. KWD/BHD/OMR are three-decimal, so a hardcoded 100
              // understates them by 10x. Unreachable today (shop.currency is
              // locked to AED by UpdateShopDto) but fixed at the source rather
              // than left resting on that lock alone.
              unit_amount: toMinorUnits(params.amount, params.currency),
            },
            quantity: 1,
          },
        ],
        metadata: params.company
          ? { companyChargeId: String(params.company.chargeId) }
          : { orderId: String(params.orderId) },
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
      },
      { timeout: PROVIDER_CALL_TIMEOUT_MS },
    );

    if (!session.url) {
      throw new InternalServerErrorException(
        'Stripe did not return a checkout URL',
      );
    }
    return { providerReference: session.id, checkoutUrl: session.url };
  }

  // Fix 3a: what the reconciliation sweep asks when a webhook never arrived.
  //
  // Reads payment_status, NOT the session's own `status`. A session can be
  // 'complete' while its payment is still 'unpaid' (a delayed method that has
  // not settled), and treating that as paid would mark an order paid for money
  // that never arrived - the opposite of the bug being fixed, and worse.
  //
  // Returns null rather than throwing on a session Stripe does not recognise:
  // an id that no longer resolves is a reason to leave the order alone, not to
  // fail the whole sweep for every other order behind it.
  async retrieveSessionOutcome(
    sessionId: string,
    credentials?: Record<string, string> | null,
  ): Promise<CheckoutSessionOutcome | null> {
    const stripe = this.clientFor(credentials?.secretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (!session) return null;

    if (session.payment_status === 'paid') {
      const chargeReference =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id;
      return { status: 'paid', chargeReference };
    }
    if (session.status === 'expired') return { status: 'expired' };
    return { status: 'unpaid' };
  }

  async closeSession(
    sessionId: string,
    credentials?: Record<string, string> | null,
  ): Promise<boolean> {
    try {
      await this.clientFor(credentials?.secretKey).checkout.sessions.expire(
        sessionId,
      );
      return true;
    } catch (err) {
      // Not open any more: paid, being settled or already expired.
      if (err instanceof Stripe.errors.StripeInvalidRequestError) return false;
      throw err;
    }
  }

  parseWebhookEvent(
    payload: Buffer,
    signatureHeader: string,
    webhookSecret?: string,
  ): WebhookResult | null {
    const secret = webhookSecret ?? this.webhookSecret;
    if (!secret) {
      throw new InternalServerErrorException(
        "No Stripe webhook secret configured: set one on the shop's Payment Gateways settings, or STRIPE_WEBHOOK_SECRET as a platform fallback",
      );
    }
    // Stripe.webhooks (static, not this.clientFor(...).webhooks) — pure
    // local HMAC verification against `secret`, no API key and no network
    // call involved at all. Using clientFor(undefined) here was a latent
    // bug: it throws whenever neither a per-shop secretKey nor the
    // platform's STRIPE_SECRET_KEY is configured, even though verifying a
    // webhook never actually needed a checkout-session-capable client in
    // the first place.
    const event = Stripe.webhooks.constructEvent(
      payload,
      signatureHeader,
      secret,
    );

    // Keyed on event.id, not session.id — Stripe retries a delivery under
    // the same event.id, so that's the field that identifies "have we
    // already handled this exact webhook delivery", not the checkout
    // session it happens to be about.
    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const session = event.data.object;
      // The page is finished but the bank has not moved the money yet.
      if (session.payment_status === 'unpaid') return null;
      const orderId = Number(session.metadata?.orderId) || 0;
      const companyChargeId =
        Number(session.metadata?.companyChargeId) || undefined;
      if (!orderId && !companyChargeId) return null;
      const chargeReference =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id;
      return {
        providerReference: event.id,
        orderId,
        companyChargeId,
        status: 'paid',
        chargeReference,
        // Advances the order the same way Tabby/Tamara already do on their own
        // approval events. This was missing, and it was not merely a kanban
        // display inconsistency: stock is decremented on the
        // pending -> confirmed transition (see OrdersService.updateStatus), so
        // a paid card order sat pending and reserved NO stock until a human
        // confirmed it by hand, while a paid BNPL order reserved it
        // automatically. Two customers could be sold the last item.
        //
        // applyAdvanceOrderStatus only acts while the order is still 'pending',
        // so a merchant who already moved or cancelled the order is never
        // overridden by a late event.
        advanceOrderStatus: 'confirmed',
      };
    }
    if (event.type === 'checkout.session.async_payment_failed') {
      const session = event.data.object;
      const orderId = Number(session.metadata?.orderId) || 0;
      const companyChargeId =
        Number(session.metadata?.companyChargeId) || undefined;
      if (!orderId && !companyChargeId) return null;
      return {
        providerReference: event.id,
        orderId,
        companyChargeId,
        status: 'failed',
      };
    }
    return null;
  }

  async refundPayment(params: RefundPaymentParams): Promise<RefundResult> {
    const stripe = this.clientFor(params.credentials?.secretKey);
    const refund = await stripe.refunds.create({
      payment_intent: params.chargeReference,
      // The second minor-unit conversion in this file, routed through the same
      // helper so there is one conversion rule here rather than two. Now with
      // the charge's real currency (Phase 2a/A4): this previously passed
      // `undefined`, which meant factor 100 unconditionally and would have
      // under-refunded a KWD/BHD/OMR charge by 10x.
      amount: toMinorUnits(params.amount, params.currency),
    });
    return { providerReference: refund.id };
  }
}
