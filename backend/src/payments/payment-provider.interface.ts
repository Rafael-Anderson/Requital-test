export interface CreateCheckoutSessionParams {
  orderId: number;
  // The shop the order belongs to. Optional for the gateways that never needed it;
  // a provider that reads the order's own lines (Nomod) requires it and reads them
  // shop-scoped, never by order id alone.
  shopId?: number;
  // The per-shop number a human is shown (order.shopOrderNumber). orderId stays
  // the machine identity every gateway round-trips; this is only for text the
  // customer reads on the gateway's own page or receipt.
  orderNumber: number;
  // A company paying an invoice or a deposit (company-sales): no order is behind it, so
  // orderId is 0 and this says what it is for. Only Stripe and Nomod take it.
  company?: {
    chargeId: number;
    label: string;
    customerName: string;
    customerEmail: string | null;
  };
  amount: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  // The language the shopper is paying in. Only set for a shop that has Arabic on; a
  // provider that can open its page in that language passes it along.
  language?: 'en' | 'ar';
  // Merchant-supplied (Shopify-style bring-your-own-keys) credentials for
  // this shop's configured gateway — see payments/provider-credentials.ts
  // for the field shape each provider expects, and
  // PaymentSettingsService.resolveCredentials for where this comes from
  // (decrypted server-side, never logged). Undefined/null means "no
  // per-shop credentials saved" — providers that read from an env var
  // (Stripe today) fall back to that for backward compatibility with shops
  // that predate per-shop credential storage.
  credentials?: Record<string, string> | null;
  // Aborted when the caller gives up waiting (PublicService.startPaymentSession
  // allows a provider call PROVIDER_CALL_TIMEOUT_MS, far below the session lease).
  // Providers pass it to their HTTP call so an abandoned attempt does not keep a
  // request open. Optional: a provider that ignores it is still bounded by the
  // caller's own timeout.
  signal?: AbortSignal;
}

// How long one create-session call may take before the caller abandons it. Must
// stay well below the session lease (PublicService SESSION_LEASE_SECONDS).
export const PROVIDER_CALL_TIMEOUT_MS = 30_000;

export interface CheckoutSession {
  providerReference: string;
  checkoutUrl: string;
}

export interface WebhookResult {
  providerReference: string;
  orderId: number;
  // Set instead of an order (0) for a payment of a company.
  companyChargeId?: number;
  status: 'paid' | 'failed';
  // The charge/payment-intent id — distinct from providerReference (which is
  // the webhook *event* id, used for delivery-idempotency, e.g. Stripe's
  // evt_...). This is what a later refund call actually needs (Stripe's
  // Refund API takes a payment_intent or charge id, not an event id).
  // Undefined for providers that don't support refunds at all.
  chargeReference?: string;
  // BNPL-specific (Tabby/Tamara): when set, PaymentsService.handleWebhook
  // additionally drives the order's own status through the existing CAS
  // state machine (OrdersService.updateStatus/cancel) after recording the
  // payment event itself. 'confirmed'/'cancelled' are both only ever
  // applied if the order is still 'pending' at that moment — a provider's
  // approval/expiry signal arriving after a merchant already moved the
  // order forward (or already cancelled it) is stale and silently ignored,
  // never forced through. Undefined for every provider that doesn't need
  // this (Stripe's payment success has never implied order confirmation
  // here — that stays a manual merchant action, deliberately untouched by
  // this addition).
  advanceOrderStatus?: 'confirmed' | 'cancelled';
}

export interface RefundPaymentParams {
  // The stored paymenttransaction.providerChargeReference, not
  // providerReference/gatewayReference — see WebhookResult's own comment.
  chargeReference: string;
  // Major currency units (e.g. AED, not fils) — same convention as
  // CreateCheckoutSessionParams.amount; each provider implementation
  // converts to its own minor-unit expectation itself.
  amount: number;
  // The currency the ORIGINAL CHARGE was made in, taken from
  // paymenttransaction.currency rather than from the order or the shop. A
  // refund reverses a specific past charge, so the only correct denomination
  // is whatever that charge actually moved — not whatever the shop is set to
  // now. Required, not optional: the providers cannot guess it, and the two
  // that tried (PayPal hardcoding 'AED', Stripe falling back to factor 100)
  // were each wrong for any 3-decimal currency.
  currency: string;
  credentials?: Record<string, string> | null;
  // Deterministic per refund (order + refunded-so-far + this amount), so a retry of
  // the SAME refund presents the same key and a gateway that honours it cannot
  // apply the refund twice. Ignored by a gateway with no such concept.
  idempotencyKey?: string;
}

// Thrown by a provider that decided NOT to ask the gateway at all (a policy or a
// precondition, e.g. partial refunds switched off). The caller records a manual
// refund and offers no retry: nothing failed, nothing was sent.
export class RefundNotAttemptedError extends Error {}

export interface RefundResult {
  providerReference: string;
  // What the gateway said about the refund: still processing, or done. Undefined
  // for a gateway that reports no state (every provider before Nomod).
  status?: 'pending' | 'completed';
}

// Strategy interface — Telr/PayTabs/Tabby/Tamara plug in by implementing this
// and being wired up in PaymentsModule's PAYMENT_PROVIDER factory; nothing
// outside providers/ should ever import a gateway SDK directly.

// Fix 3a: lets the reconciliation sweep ask the gateway what actually happened to
// a checkout session whose webhook never arrived.
//
// OPTIONAL on purpose: a provider that cannot answer the question should not be
// forced to pretend it can - the sweep skips any provider without it rather than
// guessing. Returns null when the
// session is unknown to the gateway.
export type CheckoutSessionOutcome =
  | { status: 'paid'; chargeReference?: string }
  | { status: 'unpaid' }
  | { status: 'expired' };

export interface ConnectionTestResult {
  ok: boolean;
  rejected: boolean;
  message: string;
}

export interface PaymentProvider {
  // See CheckoutSessionOutcome. Undefined on providers that cannot be polled.
  // Tabby, Tamara and PayPal approve first and move the money when WE ask for it:
  // their answer collects an approved payment, unless `collect` is false (the shopper
  // has started again and must not pay twice).
  retrieveSessionOutcome?(
    sessionId: string,
    credentials?: Record<string, string> | null,
    opts?: { collect?: boolean },
  ): Promise<CheckoutSessionOutcome | null>;
  // Closes the payment page so nobody can pay on it any more. False when the company
  // refused (it may just have been paid: ask again). Undefined where a page cannot be
  // closed at all.
  closeSession?(
    sessionId: string,
    credentials?: Record<string, string> | null,
  ): Promise<boolean>;

  readonly name: string;
  // F8: can this provider create a session at all for a shop with these resolved
  // credentials (the shop's own, else null = platform env fallback)? Mirrors the
  // provider's own MANDATORY GUARD in createCheckoutSession, which stays: this is
  // only the pre-commit/storefront-visibility answer, never a replacement for it.
  // OPTIONAL: a provider that does not say is treated as usable (test doubles);
  // every structural stub answers false.
  isUsable?(credentials: Record<string, string> | null): boolean;
  // A harmless authenticated call with the given credentials. `rejected` is true
  // ONLY when the provider refused the credentials themselves (not a network error
  // or a 5xx), which is what marks a shop's card processor "credentials rejected".
  // The message is a fixed, merchant-safe sentence: never a key, never a response
  // body. OPTIONAL: only the card processors (Nomod, Stripe) implement it.
  testConnection?(
    credentials: Record<string, string> | null,
  ): Promise<ConnectionTestResult>;
  createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSession>;
  // webhookSecret: the shop-specific secret to verify against, resolved by
  // PaymentsService from that shop's own encrypted credentials when the
  // request came in on a per-shop webhook route (see
  // /payments/webhook/stripe/:shopId). Undefined on the legacy platform-wide
  // route — providers that support only a single platform-level secret
  // (Stripe today) fall back to that env var for backward compatibility.
  // For most gateways this is a single HMAC secret. PayPal's verification
  // needs multiple credential fields (clientId/clientSecret/webhookId) and
  // is itself a remote API call, not a local computation — PaymentsService
  // JSON-encodes the full resolved credentials object into this same string
  // for that one gateway (see handleWebhook's `gateway === 'paypal'`
  // branch) rather than widening this parameter for every provider.
  //
  // Return type allows a Promise so a provider whose verification requires
  // a network call (PayPal) can be async — handleWebhook awaits the result,
  // and every synchronous provider here still satisfies this type
  // unchanged (a function returning T already satisfies T | Promise<T>).
  parseWebhookEvent(
    payload: Buffer,
    signatureHeader: string,
    webhookSecret?: string,
  ): WebhookResult | null | Promise<WebhookResult | null>;
  // Optional — not every provider supports API-issued refunds (or is even a
  // real integration yet, see Tabby/Tamara/Nomod's structural-stub
  // comments). ReturnsService checks for this method's presence and falls
  // back to a manual (record-only, no API call) refund when it's absent, or
  // when the call itself throws.
  refundPayment?(params: RefundPaymentParams): Promise<RefundResult>;
}
