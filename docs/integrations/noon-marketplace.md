# noon marketplace (FBPI) integration

Status: research complete, integration built and shipped OFF (platform setting
`NOON_MARKETPLACE_ENABLED` in Platform admin > Settings, backend/.env as the
fallback, and a per-shop `noon_marketplace` feature, both off).
Source: noon's partner documentation at https://noon-docs.noonpartners.dev
(`llms.txt` index, 108 pages read on 2026-12-19). This is the **noon.com
marketplace**, not Noon Food: nothing in those docs mentions food, restaurants
or food delivery (see `noon-food.md`).

Points the docs do not settle are marked **TODO-CONFIRM**; the same marker is in
the code at each place that depends on the answer.

## 1. Model: Fulfilled by Partner Integration (FBPI)

- The seller lists products on noon; noon sells them; **the seller (Requital)
  receives the order, picks, packs and ships it**, either with noon logistics
  AWBs or its own courier.
- A seller's stock lives in a **warehouse** the seller creates in Seller Lab
  (Fulfilled by Partner > Warehouses > Add New Warehouse; name and country of the
  seller's choice; starts Inactive). The warehouse is configured with a
  **webhook URL plus an API key** (direct integration) or with an approved
  integrator, and then switched Active.
- One noon warehouse maps to one Requital outlet.
- Orders arrive as a webhook `FBPI::ORDER_SYNC` carrying only `order_nr`; the
  order itself is read with GetFbpiOrder.

## 2. Authentication

Two options exist:

| Option | Who | How | Fit |
|---|---|---|---|
| **Service account key (recommended now)** | the seller themselves | Partner account > API Users > Add Service Account, download the `.json` key (1 service account per partner, at most 5 keys, optional IP allowlist and expiry) | Works today, no noon approval of Requital needed. The seller uploads the `.json` once per shop. |
| OAuth (integrator) | Requital as an approved integrator | Client registration with noon (about two weeks), then the seller grants access to their project | Better long term (no key handling), but needs Requital to be approved as an integrator first. |

Login: build an RS256 JWT signed with the key's private key, claims `sub` =
`key_id`, `iat` (whole seconds, within 5 minutes of noon's clock), `jti` (UUID),
then `POST https://noon-api-gateway.noon.partners/identity/public/v1/api/login`
with `{ "token": <jwt>, "default_project_code": <project> }`. The answer sets a
session cookie (lifetime documented as 30 days for this build) used on every
call, together with a `User-Agent` header (required) and the project code.
`GET /identity/v1/whoami` checks the session. Login always uses the production
identity host, also for sandbox calls.

**Recommendation:** service-account key per shop now; move to OAuth once noon
approves Requital as an integrator (owner step).

## 3. Approval flow for products

1. `ListCategories` then `ListCategoryAttributes { category_code }` give the
   mandatory attributes (`is_mandatory`, type, allowed options).
2. `UpsertProduct` with `skus[{partner_sku, size}]`, brand, category, images,
   attributes. API creation is allowed for FBPI sellers (also possible by hand in
   Seller Lab).
3. `GetContent { sku_parent }` reports progress: content completeness must reach
   100%, then at least one valid visible image, then QC
   (`QC_STATUS_PENDING / APPROVED / REJECTED`, reasons in `qc.rejection_reasons`
   and `qc.comment`). No review time is documented and it cannot be sped up;
   noon advises planning for at least two cycles.
4. Variants are grouped with `UpsertProductGroup`.

## 4. Attributes

Category-specific, discovered per category with ListCategoryAttributes. Values are
sent as `attributes: { <code>: { values: [{ value, language }] } }`. Requital keeps
the chosen category and the merchant's answers per product; nothing is guessed.

## 5. Pricing per country

`BatchUpsertPricing items[{ partner_sku, country_code, price, msrp, is_active }]`.
Countries: `ae`, `sa`, `eg` (Requital offers AE first, SA optional). `price` is
the selling price, `msrp` the crossed-out reference price; a field left out or
null is unchanged (null never clears). `is_active` declares the intent to sell;
whether the offer is actually live comes from `GetProductOffers` (`live_status`,
`offer_issues`). **TODO-CONFIRM:** the currency of `price` is not stated (we send
the country's currency: AED for ae, SAR for sa).

Requital default: the product's own price in the shop currency, optional markup
%; a compare-at price becomes `msrp`. Prices are debounced and batched, plus a
"Sync prices now" button.

## 6. Stock per warehouse

`UpdateStock items[{ warehouse_code, partner_sku, qty, processing_time }]` sets the
**absolute** available quantity for that warehouse (not a delta); noon deducts its
own reservations. A per-item status can be non-OK inside an HTTP 200, so every
item result is read. `GetStock` reads it back. **TODO-CONFIRM:** batch size limit
(not documented; we send at most 100 items per call).

Requital pushes the outlet's real sellable quantity (including recipe-backed
products, resolved through the ingredient stock), minus an optional safety
buffer, debounced, and reconciles every 15 minutes against GetStock.

## 7. Orders and the acknowledgement SLA

- Webhook `FBPI::ORDER_SYNC`, payload `{ event_schema_version: 1, event_type,
  metadata { message_id, published_at, project_code, ... }, payload { order_nr } }`.
  Delivery is at least once and may be delayed or duplicated: dedupe on
  `order_nr` (and `message_id`). The endpoint must answer **200 even when the
  payload is invalid**.
- **Returning 200 is the acknowledgement**: the order becomes Acknowledged
  (`INTEGRATION_ITEM_STATUS_ACKNOWLEDGED`). Without a valid answer noon retries
  and finally marks the order **Killed**, which cannot be recovered.
- **TODO-CONFIRM: the acknowledgement SLA.** The docs say "SLA window" and
  "timeout window" without a number. Event notifications in general retry up to
  50 times (immediately, then 2, 4, 8, 16, 32, 60 minutes, then hourly).
  Requital acknowledges immediately (200 before any processing) and alerts the
  merchant if an order is still unprocessed after 30 minutes.
- Then `GetFbpiOrder` (items with `mp_item_nr`, `partner_sku`, `mp_status`,
  `integration_status`, `delivered_invoice_price`, `estimated_shipping_date`;
  `currency_code`, `warehouse_code`) and the customer endpoint (first and last
  name, city, region; no phone in the documented fields).
- Out of stock: `UpdateOrder` with `UPDATE_ORDER_REQUEST_ITEM_STATUS_OUT_OF_STOCK`
  for the item; noon cancels that item.
- A marketplace cancel appears as `mp_status = MP_ITEM_STATUS_CANCELLED` with a
  `cancellation_reason_code` on a later ORDER_SYNC.

## 8. Shipments and AWBs

- noon logistics: `POST /fbpi/v1/shipment/noon-logistics-awbs/get
  { country_code, qty }` (max 1000) returns AWB numbers. Own courier: send the
  courier name and its AWB.
- `POST /fbpi/v1/shipment/create { warehouse_code, integration_shipment_nr
  (ours, unique), fbpi_order_nr, awbs[], items[mp_item_nr] }`; success is 200 with
  an empty body. "AWB already used" is the typical failure.
- Invoice: `UploadFbpiOrderInvoice` or `UploadShipmentInvoice`, PDF only, base64,
  at most 5 MiB, `invoice_nr`, `issued_at` (YYYY-MM-DD), `idempotency_key` (max
  64); a re-upload supersedes. Rate limit 120 per minute.
- `POST /fbpi/v1/shipment/cancel { warehouse_code, integration_shipment_nr }`
  cancels the shipment and its items. **TODO-CONFIRM:** until when a cancel is
  allowed.
- Manifests are manual in Seller Lab. **TODO-CONFIRM:** delivered / returned
  status updates (the docs describe no transition after SHIPPED).

**TODO-CONFIRM:** our invoice is HTML (print to PDF); noon needs a PDF file. Until a
PDF renderer exists the merchant uploads the PDF they printed.

## 9. Rate limits

Fixed window plus burst, per project code, both must be under the limit, 429 when
either is exceeded. Headers: `X-Ratelimit-Remaining`,
`X-Ratelimit-Burst-Remaining`, `X-Ratelimit-Retry-After` (on a 429). Usage plans:
1500 requests per 60 s for most FBPI, stock, pricing and offer endpoints; 120 per
60 s for invoice uploads; 30 per 60 s for ListWarehouses. Requital's client reads
the headers, waits out `Retry-After`, and backs off with jitter on 429 and 5xx.

## 10. Sandbox

`noon-sandbox-api-gateway.noon.partners`: mock responses, no side effects, no 5xx,
same rate limits; login still on production identity. For a real end-to-end test
noon provides `POST /fbpi/v1/sandbox-order/create` on the **production** gateway
(warehouse must already be receiving webhooks; `idempotency_key` max 10
characters; items CONFIRMED / CANCELLED); it fires a real ORDER_SYNC webhook to
the warehouse, with untrackable AWBs and no fulfilment.

## 11. Webhook security

- noon sends the destination's configured **credentials as HTTP headers** (up to
  3 key-value pairs) on every call. No signature (HMAC) scheme is documented.
- Source IPs: 34.76.219.109, 35.233.95.217, 104.155.39.2.
- Requital: one webhook URL per connection with an unguessable path token, plus
  the API key in a header, compared in constant time. **TODO-CONFIRM:** the
  header name noon uses for the warehouse "API Key" field (we accept
  `X-Api-Key`, `Authorization: Bearer`, `X-Noon-Api-Key`).
- Never log the payload's customer data; the stored inbox row keeps only
  `order_nr`, `message_id` and the event type.

## What we need from noon

1. **The acknowledgement SLA in minutes** before an unacknowledged order is
   Killed, and whether FBPI order webhooks use the 50-attempt retry schedule.
2. **How the warehouse "API Key" is sent** (header name and format), and whether
   a signature is planned.
3. **Integrator approval** for Requital (OAuth client), so merchants stop handling
   `.json` keys; the timeline and requirements.
4. The **API access page URL** to give merchants (the docs only name "noon API
   access portal"; the owner was given https://access.noon.partners/en/api-access).
5. The **currency** of `price` in BatchUpsertPricing per country, and whether a
   sale price exists separately from `price`/`msrp`.
6. **UpdateStock batch limit** and recommended update frequency.
7. **Shipment lifecycle after SHIPPED**: delivered, returned, RTO events or
   fields, and the cancel-shipment cutoff.
8. Whether an **HTML invoice** is acceptable, or PDF only (it is documented as PDF
   only).
9. Whether a seller may run **more than one warehouse per country** for one
   project (multi-outlet shops).
10. Sandbox order retention and whether sandbox orders can be cancelled.

## Owner steps (one shop, sandbox first)

1. The merchant has (or opens) a noon seller account.
2. In Seller Lab: Fulfilled by Partner > Warehouses > Add New Warehouse (for
   example "Requital"), country UAE. Leave it Inactive.
3. API access (https://access.noon.partners/en/api-access): API Users > Add
   Service Account; download the `.json` key.
4. Platform admin sets Settings > `NOON_MARKETPLACE_ENABLED` to `on` (2FA) and
   turns on the shop's `noon_marketplace` feature (one shop).
5. In Requital: Integrations > noon: upload the `.json`, enter the project code,
   pick AE, Test connection (login, whoami, list warehouses), map the warehouse to
   an outlet, copy the webhook URL and API key.
6. In Seller Lab: paste the webhook URL and API key into the warehouse, switch it
   Active.
7. Run noon's sandbox order (CreateSandboxOrder) and check it arrives in Requital
   as a "noon" order and is acknowledged.
