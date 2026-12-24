---
paths:
  - "backend/src/{channels,noon,shopify,udora,integrations}/**"
  - "backend/src/orders/order-sources.ts"
  - "{admin,storefront}/lib/order-sources.ts"
  - "admin/app/integrations/**"
  - "admin/components/{deliveroo,noon,shopify,udora,channels}/**"
---
# Marketplaces, Shopify, Udora, noon

Read the integration's own page before changing it: `docs/integrations/deliveroo-retail.md`, `noon-marketplace.md`, `shopify.md`, `udora.md`. Framework: `docs/reference/marketplace-channels.md`. Shopify review rules: `docs/shopify-app-review.md`.

**Framework**
- Verify the signature over the raw body, write the inbox row, answer 200, then process. The shop comes only from the matched connection, never from the payload. Every refusal looks the same.
- Dedupe on `UNIQUE (connectionId, eventId)` and `UNIQUE (connectionId, externalOrderId)`.
- Webhook and polling must have the same effects. Follow-ups are claimed once, since both can see one order.
- Never lose an order: unmapped lines, odd currencies and unknown statuses are parked and shown, never guessed, converted or auto-created. An unreadable optional amount is NULL.
- Marketplace orders get no gateway charge, customer email, marketing, conversion event or loyalty. Keep the least customer data and scrub it on schedule.
- Enabling a location needs platform-staff verification. `provesLocationOwnership` stays false unless credentials are truly per merchant.
- Generic order routes refuse a linked order (`isChannelLinked`). Imported amounts are frozen.
- A new source is one entry in `order-sources.ts` and its two mirrors.
- `integration-readiness.ts` lists what each integration still needs. A new integration with a platform piece gets a row.
- Label anything inferred from a provider's docs as unverified, in code and docs.

**Deliveroo.** Sandbox or production is chosen per shop (`deliveroo_sandbox`, else `DELIVEROO_ENVIRONMENT`) and never mixed. Requital's credentials cover the Retail suite only: a Retail location must never call `/order/vN/` or `/menu/vN/` (403). A placed order needs `start_picking` within 10 minutes, from webhook or poll. Accepting means packed and ready: Retail has no ready step. An item change reaches our order only through `DeliverooOrderSyncService.record()` then `apply()`, never by editing lines in the caller. An item a payload leaves out is kept: only Deliveroo naming it, or our own request, removes it. Prices sent include VAT, and the price check on incoming orders assumes it. One bad item rejects the whole catalogue: format rules live in `deliveroo-catalogue-format.ts`, and an item that breaks one is left out with the reason, never sent with a guess.

**Udora.** Read-only unless a linked shop's write-back is on. All calls go through `UdoraConnectionsService.call()`: after one 401 or a 429 nothing more is sent, because Udora blocks the IP. `orders/list` pages start at 1.

**Shopify.** Not a marketplace: staff use the normal order screens. `ACCESS_DENIED` and 403 mean missing data approval, not a bad token. The refresh token rotates, so refresh only under the lease. Privacy webhooks remove personal data and keep the order.

**noon.** Needs the platform switch and the shop flag. A 401 pauses everything. A noon failure never blocks a local action.

**Accept and Reject in the admin.** Always through `useMarketplaceDecision` with `order.marketplace.id`, never `PATCH /orders/:id/status` or cancel: the marketplace has to be told.
