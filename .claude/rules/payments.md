---
paths:
  - "backend/src/{payments,draft-orders}/**"
  - "backend/src/public/{public.service,checkout-recovery}.ts"
  - "storefront/app/*/pay/**"
  - "admin/lib/{credential-validation,blocked-gateway-currencies,payment-guides}.ts"
---
# Payments

Background: `docs/reference/checkout-payments.md`. Nomod setup and triage: `docs/runbook.md`.

- **The guard is inside the provider.** `createCheckoutSession` and `parseWebhookEvent` check for real credentials themselves and throw `PaymentProviderNotConfiguredException`. An outer check has been bypassed by a new caller several times. `PaymentSettingsService.isUsable` decides what the storefront offers.
- Shop credentials win over the platform fallback. Only a shop's own rejected credentials mark it `rejected`.
- Webhook idempotency is the unique `(gateway, gatewayReference)` on the event id. Catch duplicate-key and lock conflicts as "already processed"; do not add a find-first. Refunds use `providerChargeReference`, in the payment row's currency.
- Signatures need `req.rawBody`.
- Only the server's `paymentStatus` proves payment, never `?paid=1`.
- **An unpaid online checkout is not an order** (`order.awaitingPayment = 1`). Every query on the order table says `awaitingPayment = 0`, or has a reason in `tools/unpaid-orders-allowlist.txt` (CI checks). `UnpaidOrdersService` alone ends one: it asks the payment company first, holds stock, slot, discount, gift card and store credit for 30 minutes, and runs the new-order effects once, when it is paid. Custom order pay links do not use it.
- After the order commits, a failed gateway call cancels it only while it has no session and no live lease. A payment that lands on a cancelled or already paid order is recorded and the merchant alerted, never auto-refunded.
- A sweep asks the provider before cancelling an abandoned order and skips on any unclear answer. Claim before calling.
- `getCheckoutSession` mints a new session per visit and clears the reconciliation row with it.
- Stripe is blocked for KWD, BHD and OMR until the owner decides on its three-decimal rule. Refunds still work. The list is mirrored in admin.
- Provider signals move an order only while it is `pending`.
- **Custom orders**: a pay link creates no order and holds no stock until the customer presses Pay. The link charges its frozen snapshot, and a converted order with a different total is cancelled.
- Payment mail and merchant alerts go out once the session exists; gift-card codes once paid.
- Adding a gateway: copy the Tabby or Tamara guard, the save-time checks in `credential-validation.ts` (mirrored in admin), and the sanitiser.
