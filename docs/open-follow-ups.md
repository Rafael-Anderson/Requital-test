# Open follow-ups

Known gaps, blockers and decisions the owner has not made yet. Moved from CLAUDE.md on 2026-12-22 and pruned of finished items. Remove an entry in the PR that closes it.

## Blockers

- **No merchant in SA, KW, QA, BH or OM goes live before a native speaker reviews the region seed.** `nameAr` and `code` for every non-UAE region (migration `20261001100000`) were written without review. A wrong code means fixing every row that uses it.
- **Loyalty redeem stays off.** Earn, redeem, then return keeps the store credit: a clawback below zero is only recorded as `shortfall`. Owner chooses: reclaim the credit, allow a negative balance, or hold points until the return window closes. Expiry is not built.
- **Phone OTP (`phone_otp_register`) stays off** until an SMS or WhatsApp provider exists. The send route also relies on REPEATABLE READ; confirm production's isolation level.
- **Stripe for KWD, BHD and OMR is blocked in code.** Stripe reportedly needs the last digit to be zero. Check in Stripe test mode, then choose: round the charge to 10 minor units, round those currencies' totals to 0.010, or keep refusing.

## Owner decisions

- The Arabic in `i18n/shopper-arabic.json` is not approved yet (`reviewed: false`): a native speaker must read `i18n/shopper-arabic.csv`.
- Registering with a phone claims an existing guest row with no proof of owning the phone, and shows its history. A phone taken by someone else cannot be recovered; it needs a merchant "release this account" action.
- Automatic discounts and typed codes stack. A per-discount "combines with" setting is audit item DSC-5.
- Cancelling does not restore a gift card's balance (store credit is restored).
- Notes and tags are not in the customer's data export.
- Merging customers keeps the more recent consent answer, not "any withdrawal wins".
- A shopper's map pin that disagrees with the typed address is still used for dispatch. How long to keep dropoff coordinates is undecided.
- The PDP line "Delivered in 30-60 minutes" shows for shops that never set it (the columns have defaults).
- Billing (`docs/reference/billing.md`) is built and off. Still the owner's: plan names, prices and order guides, whether Requital is registered for VAT, the terms a shop accepts, and charging shops outside the UAE (needs an accountant).
- Wallet buttons (`docs/investigations/pay-1-wallet-buttons.md`).
- TikTok and Snap get no browser purchase event for online payments, because pixels never load on token pages.
- Incident response policy, privacy and support pages are drafts until the owner confirms them.

## Server settings to confirm in production

- `INTERNAL_API_URL` and `INTERNAL_API_SECRET` for the storefront (rebuild it afterwards) and `RESEND_DOMAINS_API_KEY` for merchant sending domains were never confirmed as set.
- Ports 3000 and 3002 must stay closed from outside; `TRUST_PROXY=loopback` depends on it (`docs/runbook.md`).

## Money and orders

- Phones are stored as typed, so one person can have two customer records. Discount limits count them as one (`customersWithSamePhone`); the customer list, segments and loyalty do not.
- `ReturnsService` infers tax-inclusive or exclusive from the order's figures, because the mode is not captured on the order.
- Which currency a refund sends to the gateway is checked by types and review only; there is no behavioural test.
- Report rollups and customer lifetime sums ignore `order.currency`. The dashboard does not.
- Signup does not set timezone or currency from the country.
- Editing a part-paid order down releases credit but starts no gateway refund.
- `updateDeliveryFee` re-checks only the status under its lock, so a total from stale items can win.
- Orders older than migration `20261010100000` have no consumption record and keep the old stock behaviour, on purpose.
- `product-order-items.service.ts` selects variants without `shopId`; the product check makes it safe today.
- Cash per driver (`GET /delivery-runs/cash-reconciliation`) has no screen.
- `ProductCatalogService` is about 1,850 lines. Splitting out variants and options is next (D-11).

## Purchasing and stock

- `ingredient.costPerUnit` and `product.costPrice` have no currency. Add one before any "update cost on receipt".
- A receipt cannot be reversed, a part-received order cannot be closed, and over-receiving is refused rather than flagged.

## Customers and merchants

- `customermetrics` is written nightly and read by nothing.
- The outlet WhatsApp number that gets merchant alerts is not verified.
- No bounce or complaint handling, suppression screen or bulk re-confirmation for campaigns.
- Registration does not follow a merged phone, and editing a customer's phone can collide with one.
- Segments run up to 50 subqueries per customer. Add a statement timeout if a shop grows large.
- Customers who registered before email verification existed cannot reset a password until they log in once and verify.
- An anonymised customer's old survey link still accepts an answer.

## Settings and routes that lead nowhere (audit, 2026-12-23)

- The settings nobody read were taken off the screens on 2026-12-23. Values are kept. Full list, and settings worth building: `docs/reference/settings-audit.md`.
- No merchant screen: `/channels/stats`, channel prep time (no provider implements it), replaying a channel event, deleting a channel mapping.
- No staff screen: the currency-rates editor, `zone-mapping-status`, shops without a subscription.
- The draft-order routes `/complete` and `/send-invoice` have no caller.
- Decided but not built: marketing to gift recipients who agree on a landing page (the rest of D13, needs a lawyer), reminders by WhatsApp, WhatsApp merchant alerts with Confirm and Reject buttons (D15, needs Meta templates), benchmarking between shops (D12, needs a lawyer).

## Security and platform

- Billing has only met a pretend Stripe. Run it once with real test keys and a Stripe test clock before going live (`docs/runbook.md`, "Charging shops").
- Billing reminders go by email and in the admin only, not WhatsApp. A cancelled shop's data is kept; there is no tool that deletes it after the 90 days.
- A new shop outside the UAE gets a trial that never ends, because it cannot pay yet. When a country opens, those shops need notice before the clock starts.

- Two delivery runs dispatched at the same instant can deadlock in MySQL on `deliveryrunlink` (gap lock on `runId`); one request answers 500 and a retry works. Seen in local tests only.

- Several jobs that carry links are not marked `sensitive` (reset, verification, invites, survey, gift cards, cart recovery, unsubscribe), so `GET /jobs/failed` can show a live link. Some of their idempotency keys contain the raw token.
- Platform-admin sessions are one 12-hour token: no list, no revoke.
- 2FA has no "remember this device".
- Proof photos are readable cross-origin by a signed-in staff browser from any `*.requital.io` page. Jobs stuck in `processing` after a crash are never scrubbed.
- The driver run sheet is written into a same-origin window.
- `GET /public/:shopSlug/redirects/map` and the tracking lookup by token deserve their own throttle.
- Rate limits are in memory per process. More than one backend process multiplies them.
- Remove `legacyCustomerCookies` once old cookies have expired.
- `irmain.com` was marked verified by migration and has never passed the DNS check (`docs/plans/custom-domain-resolver.md`).

## Delivery and channels

- **Remove the legacy zone matcher** once `GET /platform-admin/zone-mapping-status` is empty. The notice period ended on 2026-10-15, so only that check is left.
- A distance-band delivery fee is not built.
- Deliveroo: catalogue guidelines not met yet (own categories, allergens, age and alcohol fields) and just-in-time screen guidelines (sort by rider arrival, arrival and overdue alerts) are in `docs/integrations/deliveroo-retail.md`. Whether `{restaurant_id}` in the active-orders path is the location id is unconfirmed. Opt-in automatic confirm of scheduled orders does nothing for Retail locations. Cases where a Requital order can still differ from Deliveroo's after an item change are listed there too (section 2c).
- noon: the acknowledgement deadline and category field names are unconfirmed (`docs/integrations/noon-marketplace.md`).
- Salla and Zid import columns were inferred from public docs, never from a real export.
- Provider wire formats never checked live: TikTok, Snap, Resend domains, Tabby/Tamara/PayPal failure paths.

## Arabic

- Stripe's own payment page opens in English for a shopper reading Arabic. Stripe added Arabic in a later API version, so it needs the Stripe package and API version upgraded for the shops' payments, with a full payment test.
- AI translation drafts for the owner's own texts (products, pages, menu). Always shown as a draft to approve, never published by itself.
- Credit notes of a shop with a TRN are titled "Credit Note", not "Tax Credit Note". Ask an accountant.

## Front ends

- Bio-links reorder is drag only and does not work by touch.
- `storefront-api-ip-chain.e2e-spec.ts` can fail to start under a full local run and passes alone.
