# Deliveroo Retail Platform Suite

Status: built behind the `marketplace_channels` flag, OFF for every shop. Sandbox only until the owner switches
`DELIVEROO_ENVIRONMENT` to `production`. Read 2026-12-20 from https://api-docs.deliveroo.com/v2.0/docs (pages
named below). **VERIFIED** = stated in the docs. **INFERRED** = our reading. **TODO-CONFIRM** = ask Deliveroo.

Account: the "Arabian Petal" Developer Portal account has the Retail Platform Suite approved and a sandbox active
(Catalogue, Menu, Orders and Picking APIs, plus Rider status, Sites and Promotions). The restaurant Partner Platform
suite is NOT activated. Sandbox site: "POS-test", location id 101, fulfilled by Deliveroo, not tabletless.

## 1. What Deliveroo documents

| Topic | What the docs say | Page |
|---|---|---|
| Site brand id | Get Site Brand ID: GET `https://API_HOST/site/v1/restaurant_locations/{site_id}`, 200 `{"id": "<site id>", "brand_id": ["<brand id>"]}` ("It always contains one element"), 400/401/404/500 as `{"error":{"code"}}`, OAuth2 client credentials, no documented scope. Read 2026-12-21. Used by Integrations > Deliveroo (`GET /deliveroo/site-brand?siteId=`) to fill the brand id. VERIFIED | https://api-docs.deliveroo.com/reference/get_v2-site-brand-id |
| Auth | OAuth2 client credentials: POST `https://AUTH_HOST/oauth2/token` with `client_id`, `client_secret`, `grant_type=client_credentials`. AUTH_HOST is `auth-sandbox.developers.deliveroo.com` (sandbox) or `auth.developers.deliveroo.com` (production). `expires_in` 300 s. VERIFIED | authentication |
| API hosts | `api-sandbox.developers.deliveroo.com` and `api.developers.deliveroo.com`. VERIFIED | Picking and Catalogue reference `servers` |
| Webhook signing | Headers `X-Deliveroo-Sequence-Guid` and `X-Deliveroo-Hmac-Sha256`: HMAC-SHA256, hex, over `<guid> + " " + <raw body>` (legacy POS order webhooks use `" \n "`). The **webhook secret** is shown in the portal's Webhooks section and is not the client secret. VERIFIED | securing-webhooks |
| Retries | Exponential backoff, given up after 30 minutes; duplicates are possible, so receivers must be idempotent. VERIFIED | webhooks, api-and-webhooks |
| Test webhooks | Use a different webhook URL for tests than for production, or test orders reach production. VERIFIED | test-webhooks |
| Picking flow | A placed order must get `start_picking` within 10 minutes or it is auto-rejected; `start_picking` resets the time to accept to 10 minutes. Then `accept` or `reject`. VERIFIED | picking, picking-api-overview |
| Picking endpoints | `PUT /picking/v1/orders/{id}/start_picking`, `PUT .../accept`, `PUT .../reject {reject_reason}` (INGREDIENT_UNAVAILABLE, CLOSING_EARLY, BUSY, OTHER, VALIDATION_FAILED, TECHNICAL_FAILURE), `PUT /picking/v2/orders/{id}` (item_amendments, final quantity lower than ordered, all amendments of an order in ONE call), `GET .../items/{item}/substitute`, `POST /picking/v1/orders/{id}/amendments` (substitution_id). Rate limit 2 requests per order per second. VERIFIED | ref/picking-v1-*, picking-v2-update-order |
| Picking webhook | `order.status_update` with the whole order: `id, location_id, brand_id, display_id, status (pending, placed, canceled, rejected, accepted, delivered), status_log, items[{id, pos_item_id, quantity, name, ...}], remake_details`. VERIFIED | picking-api-webhook |
| Performance | Retail partners are measured on order success rate (target 98%). VERIFIED | performance-standards |
| Cancel / remake | A cancellation arrives as status `canceled`; a remake is a NEW order whose `remake_details.parent_order_id` names the original. VERIFIED | cancelled-orders, remake-orders |
| Prep stages | `POST /v1/orders/{id}/prep_stage` (`in_kitchen`, `ready_for_collection_soon`, `ready_for_collection`, `collected`). VERIFIED | prep-stages-endpoint |
| Rider status | Three payload shapes are documented: `riders.update_status` (`riders[{rider_name, status{status, effective_at}}]`), the rider-status API (`order_id, riders[{full_name, status_log}]`) and `rider.status_update`. VERIFIED | rider-webhook, rider-status-api, listen-to-rider-status-webhook |
| Catalogue upload | `POST /brands/{brand}/catalogue/uploads` returns `{upload_url, upload_id}`; PUT the `catalogue-upload-v1` JSON to `upload_url` (no auth, single use, 3600 s, 200 MB max). Result arrives as a `catalogue_upload` webhook (`success` or `external_error` with `error_messages`). Do not upload again before the webhook. Keep the catalogue id stable. Item id at most 50 characters; category ids 3-50 letters, digits or underscores. VERIFIED | catalogue-api-integration, catalogue-api-guidelines, ref/uploadurl, ref/catalogueupload |
| Catalogue format | Schema `PartnerCatalogueUpload` and the guidelines. Required: `id` (3-50 letters, digits, `_`; a hyphen is refused, seen live 2026-12-22), `hero_image.url` (JPEG or PNG, 16:9, at least 1920x1080), `items`, `categories`; per item `id`, `name` (2-120), `price_info`, `tax_rate` (a string from a per-country list, AE `0.0` or `5.0`). Optional: `description` (1500, no HTML), `media` (one `main_image`, JPEG or PNG, 1920x1080), `barcodes` (GS1, 10 at most). At most 30,000 items, 350 item categories, 100 groups. Images are cached by URL and re-checked with HEAD and `ETag`. Read 2026-12-22. VERIFIED | catalogue-api-guidelines, ref/uploadurl |
| Listings | `PUT /brands/{brand}/catalogue/{catalogue}/listings {version: catalogue-listing-v1, site_ids, listed_items}`; 3 calls per site per 24 h. VERIFIED | ref/updatelistings |
| Availability | `PATCH /brands/{brand}/catalogue/{catalogue}/item_unavailabilities/{site} {version: unavailabilities-v1, reset_all_item_availabilities, item_unavailabilities[{item_id, status}]}`; 1 call per site per 100 ms. VERIFIED | ref/updateunavailabilities |
| Menu API | `PUT /menu/v1/brands/{brand}/menus/{id}` and item unavailabilities; result via `menu.upload_result`. VERIFIED | menu-api-overview |

## 1b. Endpoints per step for a Retail location (2026-12-21)

The Retail Platform Suite credentials are issued for the Catalogue, Menu, Orders (webhooks) and Picking APIs plus
the Site API; the Partner Platform (restaurant) Order API is NOT included. Live evidence on the sandbox: the token
and `GET /site/v1/restaurant_locations/101` work, while the old Turn on test,
`GET /order/v2/brand/{brand}/restaurant/{location}/orders?live_orders=true`, answered **403 invalid_credentials**.
Deliveroo's reference does not document a 403 on any of these endpoints and the guide index has no "suite" page
(https://api-docs.deliveroo.com/reference, https://api-docs.deliveroo.com/v2.0/docs); the 403 is read as "this
endpoint is not part of the suite the credentials were issued for" and shown to the merchant in those words.

| Step | Request (sandbox host `api-sandbox.developers.deliveroo.com`) | Reference |
|---|---|---|
| Turn on (connection test) | token, then `GET /site/v1/restaurant_locations/{site or location}`; the returned brand must equal the saved brand | https://api-docs.deliveroo.com/reference/get_v2-site-brand-id |
| Brand id lookup | `GET /site/v1/restaurant_locations/{site}` | same |
| New order | Picking webhook (inbound), then `PUT /picking/v1/orders/{id}/start_picking` | https://api-docs.deliveroo.com/reference/picking-v1-start-picking |
| Accept / reject | `PUT /picking/v1/orders/{id}/accept`, `PUT .../reject` | picking-v1-accept-order, picking-v1-reject-order |
| Status read-back (after a 409, overdue reconcile) | `GET /picking/v2/orders/{id}` (order at top level, `status`) | https://api-docs.deliveroo.com/reference/picking-v2-get-order |
| Polling fallback | `GET /picking/v1/sites/{site}/orders/active?page=&per_page=50` (`{orders, meta.page_count}`, PLACED only; INFERRED: the path id is the site / location id) | https://api-docs.deliveroo.com/reference/picking-v1-get-active-orders |
| Item removal / substitution | `PUT /picking/v2/orders/{id}`, `GET .../items/{item}/substitute`, `POST /picking/v1/orders/{id}/amendments` | picking references |
| Preparation state | `GET /picking/v1/orders/{id}/prep-state`, `GET` and `PUT .../prep-state/items/{item}` | https://api-docs.deliveroo.com/docs/order-prep-state |
| Need more time | `PUT /picking/v1/orders/{id}/request-more-time {additional_minutes}` | https://api-docs.deliveroo.com/docs/needs-more-time |
| Catalogue | `POST /brands/{brand}/catalogue/uploads`, PUT to the presigned URL, `PUT .../listings`, `PATCH .../item_unavailabilities/{site}` | Catalogue API references |

Partner Platform calls a Retail location no longer makes (answered locally, no request): Order API status PATCH
(`/order/v1/orders/{id}`: scheduled confirm), prep stage (`/order/v1/orders/{id}/prep_stage`: mark ready), the
Order API order list and single read (`/order/v2/...`), and the generic Menu API pushes (`/menu/v1/...`: the Retail
catalogue goes through the Catalogue API with Sync to Deliveroo).

## 2. What was built

- **Environment** (`backend/src/channels/providers/deliveroo/deliveroo-environment.ts`). Platform setting
  `DELIVEROO_ENVIRONMENT` (`sandbox` default, `production`), editable in Platform admin > Settings with a 2FA code.
  A shop uses the sandbox ONLY when platform staff set its `deliveroo_sandbox` feature override; otherwise it uses
  production only when the switch says `production`, and has no Deliveroo at all before that. Each environment has
  its own client id/secret and webhook secret (`DELIVEROO_SANDBOX_*`, `DELIVEROO_PRODUCTION_*`). The HTTP client
  refuses any host of the other environment, so a sandbox credential never reaches production and the reverse.
  The old rule "`DELIVEROO_SANDBOX_*` ignored when NODE_ENV=production" is gone: it made the sandbox unusable on
  the production server; the per-shop flag replaces it.
- **Webhook secrets.** The portal's Webhook secrets page lists sandbox, production and test. `DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET`
  (optional) holds "test": it counts on `/sandbox/` addresses only, never on `/production/`. Which messages Deliveroo signs
  with it is not documented (UNCONFIRMED); the call record shows which secret matched.
- **Webhooks** (public, 240/min per IP, 100 KB, every refusal the same plain 401, the rate limit, a body that is too big and
  bad JSON included; success a fast 200):

  | Event (portal field) | URL |
  |---|---|
  | Orders API order events | `https://api.requital.io/channels/deliveroo/sandbox/orders` |
  | Picking API order events | `https://api.requital.io/channels/deliveroo/sandbox/picking` |
  | Rider status events | `https://api.requital.io/channels/deliveroo/sandbox/riders` |
  | Menu events | `https://api.requital.io/channels/deliveroo/sandbox/menu` |
  | Catalogue API events | `https://api.requital.io/channels/deliveroo/sandbox/catalogue` |

  Production uses the same paths with `production`. `/channels/deliveroo/webhook` still works (same as
  `sandbox/orders`). Order events go through the channel framework: route by `location_id`, refuse unless the
  shop's environment equals the URL's, verify the signature with that environment's webhook secret, store in the
  durable inbox (dedupe on guid + body hash), process after the response. Rider, menu and catalogue events: signature
  first, stored once in `deliverooevent` (minimal summary: rider FIRST name and status only, never a phone), applied
  after the response, retried by the sweep up to 5 times.
- **Sites**: a `channelconnection` per outlet with `apiSuite = 'retail'`, `externalLocationId` (Deliveroo location
  id, 101 for the sandbox site), `externalBrandId`, optional `externalSiteId`. Platform staff verify the location
  before it can be enabled.
- **Orders via Picking**: source "Deliveroo", stock reserved through the existing consumption path. A placed order
  gets `start_picking` at once, whether it arrived by webhook or was found by the poll (every 2 minutes); one claim
  on `deliverooorder.startPickingAt` covers both, so it is sent once per order. A failed call is tried again after 15, 30,
  then every 60 seconds until 10 minutes after the first try (`startPickingRetryAt`, a 15-second job); a repeat is safe because
  409 counts as done. While it fails the order shows the error. Accept and reject from the
  Marketplace desk go to the Picking endpoints (reject reasons mapped to the Picking enum). Item removal (one batched
  `PUT /picking/v2`) and substitution from the order's Deliveroo panel, only while the order is `placed`; they
  change our order too, once Deliveroo confirms (section 2c).
  Rider status is stored and written to the order timeline. Cancellations come through the existing status path;
  a remake is a new order showing its parent.
- **Picking an order item by item** (`deliveroo-picking.service.ts`). The order's Deliveroo panel has a tick per item
  (`PUT .../prep-state/items/{item}`, method MANUAL), "Change quantity" or "Remove", "Replace", and for a just-in-time order
  "Need more time?" (1 to 10 minutes, once per order, before a rider is assigned; Deliveroo decides and its reason is shown).
  "Replace" opens a search box: `GET .../substitute` needs `limit` (we send 5) and `quantity`, and takes a search word
  (`needle`, 10 characters or fewer works best); its refusals stay in the box.
  An item can be changed only once and gets a new id, so the answer of every change is stored at once.
- **No ready step**: accepting IS "packed and ready" in the Picking flow, and after it the preparation state is closed (422
  `ORDER_NOT_PICKABLE`). So `capabilitiesFor('retail')` turns `markReady` and `scheduledConfirm` off and the desk hides both.
- **Just-in-time orders**: `rider_assignment_flow`, `prepare_for`, `eta` (the accept deadline) and the earliest rider arrival
  are stored and shown. When every rider still on the order has left, Requital reads the status back, because Deliveroo then
  accepts the order by itself.
- **Who collects**: `channelorder.handover`. A Deliveroo rider's order is stored as `pickup` but shown as "Deliveroo rider
  collects" everywhere the order type is shown. Orders from before 2026-12-28's migration have no handover and still say Pickup.
- **Refusals** (`deliveroo-refusals.ts`): each documented code in plain words, with the status and code at the end.
- **Sandbox tests** (Platform admin > Shops > the shop > Deliveroo sandbox tests): calls merchants never make. Refused unless
  the shop is in sandbox mode; each one is written to the platform audit log.
- **Webhook calls** (`deliveroo-webhook-log.service.ts`, table `deliveroowebhookcall`, shown under the sandbox tests): every
  call to the addresses above, accepted or refused, with time, address, status, reason, `x-deliveroo-payload-type`, body size
  and which secret matched. Never a body, signature, secret or location id. Refusals are written by the global exception
  filter, which also sees what never reaches a handler. Capped for floods: 5 rows a minute per address and reason (60 for
  accepted), the rest only counted on the last row; the newest 1,000 refused and 1,000 accepted, 14 days at most. The list is
  for all shops, because a refused call does not say which shop it was for.
- **Catalogue** (`buildItems`, `deliveroo-catalogue-format.ts`): every Available product (each variant its own item, id
  and PLU `rq-<product>[-<variant>]`, price in minor units of the shop currency, VAT included: added with the product's own rate when the shop's prices exclude it) in one category and one group, catalogue id
  `requital_<shopId>`. At most 5,000 items.
  - **Tax rate**: the product's own tax class, else the shop's default one. A rate Deliveroo does not list for the shop's
    country is never rounded: the product is left out and the merchant sees why. So is a product with no rate, a name under
    2 characters or an invalid price, because one bad item rejects the whole catalogue. A shop with no country uses the one
    country of its currency (AED, KWD, QAR, SGD, GBP).
  - **Images** (`deliveroo-images.service.ts`): `GET /channels/deliveroo/images/products/<product>-<signature>.jpg` makes a
    1920x1080 JPEG from the main photo (the variant's own photo when it has one), whole on a white background. The URL is
    signed with a key derived from `JWT_SECRET` and names the source photo, so a new photo is a new URL. Nothing is stored.
    HEAD answers with an `ETag` without rendering.
  - **Cover** (`hero_image`): the merchant's upload (`deliveroosetting.coverImageUrl`, at least 1920x1080, cropped to 16:9),
    else one made from the shop's banner (when wide enough and close to 16:9), logo, first product photo or colour.
  - **Order of calls**: upload when anything in the document changed and no upload is pending; on its success webhook the
    listing, only when the set of items changed (3 a day); on the listing's webhook, or 10 minutes later, the availability
    (batches of 500, 150 ms apart). Availability alone when only stock changed. Sweep every 5 minutes plus "Sync to Deliveroo
    now". Deliveroo's own failure (`internal_error`) is retried after an hour.
  - **Answers in plain language** (`deliveroo-catalogue-problems.ts`): errors name an item by its position, so each upload's
    items are kept in order (`sentItemsJson`) to give the product's name. Photo and barcode warnings are shown too.
  - Pushed items are mapped back to their products so incoming orders match.
- **Admin**: Integrations > Deliveroo (environment, Requital access and webhook signing status, webhook addresses,
  locations with catalogue state and errors, Sync now, recent deliveries without customer data) and a Deliveroo panel
  on the order (see Picking above).

## 2a. The 12 Picking scenarios of the Developer Portal

Read from the picking guides and references on 2026-12-22. The portal's own pass criteria are not public, so "what to click"
is INFERRED from the documented call each scenario is named after.

| # | Scenario | Call | What to click while it runs |
|---|---|---|---|
| 1 | Start picking | `PUT .../start_picking` | Nothing: sent when the order arrives |
| 2 | Accept | `PUT .../accept` | Orders > Marketplace, Accept |
| 3 | Reject | `PUT .../reject` | Orders > Marketplace, Reject, choose a reason |
| 4 | Amend order | `POST .../amendments` | Open the order, Deliveroo panel, Replace on an item with 2 or more. Search word `Orange`, `Cookies` or `Wine`, "How many" lower than was ordered, Search, choose a product, Replace. The sandbox answers 500 to an amendment sent before this search |
| 5 | Fetch active orders | `GET .../sites/{site}/orders/active` | Nothing (every 2 minutes), or Platform admin, "Fetch active orders" |
| 6 | Update order items | `PUT /picking/v2/orders/{id}` | Deliveroo panel, "Change quantity" and Save, or "Remove" |
| 7 | Accept JIT order | `PUT .../accept` | Orders > Marketplace, Accept |
| 8 | Auto-complete JIT order | none; order webhook | Do NOT accept. (On 2026-12-23 the sandbox sent no rider and no `rider_assignment_flow` for two such orders; asked Deliveroo.) Wait: the rider leaves and the order turns to accepted |
| 9 | Get order preparation state | `GET .../prep-state` | Tick one item in the panel, then Platform admin, "Get order preparation state" |
| 10 | Get item preparation state | `GET .../prep-state/items/{item}` | Tick the item, then Platform admin, choose it, "Get item preparation state" |
| 11 | Add or update item preparation state | `PUT .../prep-state/items/{item}` | Tick the item. If a scan is asked: Platform admin, "Send item as scanned" |
| 12 | Request more time | `PUT .../request-more-time` | Panel, "Need more time?", Ask Deliveroo, before accepting and before a rider is assigned |

All of 4, 6 and 9 to 12 must happen before the order is accepted.

## 2c. Item changes update the Requital order

`deliveroo-order-sync.service.ts`. Every order Deliveroo sends (the answer to a change, a webhook, the poll) is stored as the
newest snapshot on `deliverooorder` (lines and total, no customer data), then applied to our order in one transaction:
lines, total, VAT, stock (what was removed is released, what was added is reserved), a superseded invoice and one timeline row,
"Items changed on Deliveroo". Reports, refunds and invoices read the updated order.

- **Once only**: `snapshotVersion` goes up when the content changes and `appliedVersion` follows it inside the same transaction,
  so the same order by answer, webhook and poll is applied once. A changed item gets a new id at Deliveroo; a payload that still
  names a retired id, or with an older `updated_at`, is stale and ignored.
- **A missing item is not a removed item.** An item leaves our order only when Deliveroo says so (`archived_items`, or `amends` /
  `original` on another item, or quantity 0), when we asked for its removal or replacement, or when its product came back under a
  new id. Anything else a payload leaves out stays, and its id is not retired. A payload that names a retired id but is newer than
  what is stored makes us read the order from Deliveroo (`readBack`), and that answer wins.
- **Total**: Deliveroo's own figure is kept even when it does not fit the items. The Marketplace desk and the order then show the
  difference and ask staff to check (`totalBelowItems`), never a negative delivery fee.
- **Items without ids never change an order.** The Orders webhook sends `{event, body: {order}}` whose items have no `id` (and
  no `archived_items` or `updated_at_epoch_ms`); the Picking webhook and polling send the same order with ids (seen live,
  2026-12-23). A list in which any item lacks its id only updates the status. Matching by product, quantity and modifiers was
  rejected: two equal lines, or a payload from before a change, look like a real change. Nothing is lost, because every item
  change also arrives with ids. Before this rule, accepting an order doubled it (order 101).
- **Replacement quantity.** We send `final_quantity`; the sandbox answered 3 to a request for 2 (order 103, 2026-12-23), as it
  also ignores quantities in totals. Deliveroo's number is kept. Not known whether production does the same.
- **What the sandbox really sends** (read 2026-12-23, site 101): the answer to PUT and to POST, and the GET afterwards, hold ONLY the
  changed item, under its old id, with an empty `archived_items`, `total_after_substitutions` 0 and `updated_at_epoch_ms` 0 (we read
  both zeros as "not said"). `total_price` ignores quantities (3 x 8.00 + 3 x 9.00 is sent as 17.00). A call that does not belong to
  the scenario the order was made for answers 500 `unknown_error`.
- **Refused**: nothing changes. **Answer lost** (timeout, 5xx, or a success without the order): nothing is guessed, the order is
  read back from Deliveroo first (`readBack`), for up to 24 hours.
- **Not applied yet**: tried again every minute, every 15 minutes after an hour, for 7 days (`syncRetryAt`, a 15-second job). The
  order's Deliveroo panel shows why (`syncError`).
- **VAT**: Deliveroo sends none. New Retail orders capture it at arrival from each product's own rate, contained in the price
  (`inclusive-vat.ts`, `channelorder.taxInclusive`). An unknown rate, or an order from before this, stays unknown (NULL).

**Our order can still differ from Deliveroo's when**

- the replacement is not linked to a Requital product: the order is left as it was with a warning, and is updated once linked;
- the order already has a return, or is in another currency: it is left for a person to check;
- the order was cancelled: it keeps the figures it had;
- a change was made on Deliveroo's own tablet: we learn it from the webhook, or from the poll (open orders only, every 2 minutes);
- Deliveroo stayed unreachable past the limits above.

Also: a Deliveroo offer discount stays as it was when the order was placed, fees such as a bag fee are only inside the total, and
the nightly analytics rollup of a past day is not recomputed.

## 2b. Guidelines not met yet

- Just-in-time screens: Deliveroo asks for sorting by rider arrival, an alert when a rider arrives and a repeated notice every 3
  minutes for an overdue order. Requital shows the rider and the times on the order but does none of these. A polled order can take
  2 minutes to appear (30 seconds are asked); a webhook order is immediate.

- Categories: one category ("All products") in one group. The schema accepts it, but Deliveroo asks for two levels of the
  partner's own categories, and at most 50 categories per group.
- Allergens, dietary information, ingredients, alcohol percentage, age restriction and classifications (`non_muslim`,
  `alcohol_product`) are not sent: Requital has no such fields. A product that needs one must not be sold there yet.
- English text only. Brand, weight, dimensions, manufacturer and country of origin are not sent.
- Before an availability update Deliveroo advises reading the current state first, because staff can change it in Partner
  Hub. Requital sends its own stock and overwrites such a change.
- Listing every item, not only what was in stock in the last two weeks.

## 3. TODO-CONFIRM with Deliveroo

1. Whether a Catalogue `site_id` equals the Picking `location_id` (we use the site id when set, else the location id).
2. The presigned upload host (we allow only `*.amazonaws.com` over https).
3. Decided by the owner on 2026-12-22: prices sent to Deliveroo include VAT.
4. Whether a retail partner should publish through the Catalogue API, the Menu API, or both (we use Catalogue).
5. Whether `GET /order/v2/...` (used for polling and to read back a status after a 409) serves retail orders.
6. Substitution by our own id (`substitution_external_id`) needs enablement; we use Deliveroo's `substitution_id`.
7. Which rider payload shape the Retail suite sends (all three are read).
8. Whether `start_picking` needs a `batch_context` body (we send `{}`).
9. Whether "need more time" is enabled for the site (`NMT_NOT_ENABLED` otherwise), and its limit: the guide says both 10 and 20
   minutes, the portal 1 to 10 (we allow 10).
10. Whether just-in-time orders will be used in production. Deliveroo's Technical Integration Manager adds test sites and extends
    the auto-rejection time.
11. Whether substitutions are enabled for the site, so that Get substitutes returns products.
