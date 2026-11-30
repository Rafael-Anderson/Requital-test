# Requital for Shopify: App Store review pack (unlisted public app)

Prepared 2026-11-30 from shopify.dev as it reads today. Everything marked **DRAFT** needs the owner's review before submission. Links point at the pages the requirement comes from.

Sources read:
- App Store requirements: https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements
- Pass app review (common rejections): https://shopify.dev/docs/apps/launch/app-store-review/pass-app-review
- App listing visibility (full or limited): https://shopify.dev/docs/apps/launch/distribution/visibility
- About app distribution: https://shopify.dev/docs/apps/launch/distribution
- About app authentication / choosing an approach: https://shopify.dev/docs/apps/build/authentication-authorization
- ID tokens (session tokens): https://shopify.dev/docs/apps/build/authentication-authorization/id-tokens
- Token exchange without a template: https://shopify.dev/docs/apps/build/authentication-authorization/implement-token-exchange
- App Bridge / App Home: https://shopify.dev/docs/api/app-home and https://shopify.dev/docs/api/app-home/apis
- Polaris web components (versioned script): https://shopify.dev/docs/api/app-home/latest/web-components/versioning
- Iframe protection (frame-ancestors): https://shopify.dev/docs/apps/build/security/app-server/set-up-iframe-protection
- App security checks: https://shopify.dev/docs/apps/build/security/app-security-checks
- Protected customer data: https://shopify.dev/docs/apps/launch/protected-customer-data
- Privacy law compliance (mandatory compliance webhooks): https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
- App configuration (shopify.app.toml): https://shopify.dev/docs/apps/tools/cli/configuration
- Shopify-managed installation: https://shopify.dev/docs/apps/build/authentication-authorization/app-installation

## 1. Requirements and where Requital stands

Status: **Met** (already true before this work), **Built** (added in this change), **Owner** (needs the owner, outside the code), **Risk** (a judgement Shopify may not share; decide now).

| # | Requirement (source) | Status | How Requital meets it / what is left |
|---|---|---|---|
| 1.1.1 | Embedded apps use session tokens (ID tokens), work without third-party cookies or local storage, also in Chrome incognito (requirements 1.1.1, ID tokens) | **Built** | The App Home (`GET /shopify/app`, served by the API) calls `shopify.idToken()` for every request and sends it as `Authorization: Bearer`. The backend verifies HS256 with the client secret, `exp`, `nbf`, `aud` = client id, `iss`/`dest` same host, `dest` a myshopify.com store (`backend/src/shopify/shopify-id-token.ts`). No cookie is read or set; nothing uses localStorage. A rejected token answers 401 with `X-Shopify-Retry-Invalid-Session-Request: 1` so App Bridge retries with a fresh token. |
| 1.2 | Charges only through Shopify Billing or Shopify App Pricing (requirement 1.2) | **Risk / Owner** | The Shopify app itself is free: list it as **Free**. Requital's own subscription (PLT-1) is not charging anyone today. If Requital later charges merchants who came through Shopify, Shopify may see that as off-platform billing. Decide before charging (see section 7). |
| 2.1.1-2.1.3 | No 404/500 or broken UI; a UI merchants can interact with (2.1) | **Built** | App Home has five states (loading, linked, unlinked, unavailable, error) with clear copy; every error path renders a message, never a blank page. |
| 2.1.4 | Synchronise data accurately (2.1.4) | **Met** | Orders import with exact amounts (minor units, no float rounding), updates follow `orders/updated`, fulfil and cancel write back; see CLAUDE.md "Shopify integration". |
| 2.2.1 | Uses Shopify APIs (2.2.1) | **Met** | GraphQL Admin API 2026-10 and webhooks. |
| 2.2.2 | Consistent embedded experience (2.2.2) | **Built / Risk** | Embedded App Home shows the connection and links to the Requital dashboard for daily work. Requital is a separate order-management platform, so day-to-day work stays in Requital; Shopify may ask for more inside admin. See section 7. |
| 2.2.3 | Latest App Bridge, `app-bridge.js` script before any other script (2.2.3) | **Built** | The page's first script tag is `https://cdn.shopify.com/shopifycloud/app-bridge.js` with `<meta name="shopify-api-key">`, then Polaris `polaris-2.js`. Pinned by `test/shopify-app-home.e2e-spec.ts`. |
| 2.2.4 | GraphQL Admin API only for new public apps (2.2.4) | **Met** | Every Admin API call is GraphQL (`/admin/api/2026-10/graphql.json`); webhooks are JSON. Note: the order query reads `Customer.email`/`phone`, which are deprecated (still present in 2026-10). Follow-up: switch to `defaultEmailAddress`/`defaultPhoneNumber`. |
| 2.3.1 | Install starts on a Shopify surface; never ask for the myshopify.com domain (2.3.1) | **Built** | The Requital card no longer has a store-address field. `POST /shopify/connect` answers 410. The merchant installs from the App Store listing; Shopify-managed installation approves scopes. |
| 2.3.2 | Authenticate immediately after install, before any UI (2.3.2) | **Built** | Managed installation does OAuth in Shopify. The App Home shows only "Loading" until the ID token is verified server-side; it then exchanges the token when linking. |
| 2.3.3 | Redirect to the app UI after accepting permissions (2.3.3) | **Built** | With managed installation Shopify opens `application_url` in admin right after approval. |
| 2.3.4 | OAuth immediately after reinstall (2.3.4) | **Built** | Reinstall goes through the same managed install. An unlinked store sees the link form; a store still linked to the same shop and marked `needs_reauth` is healed by a token exchange when the App Home opens (tested). After an uninstall, the store is unlinked (tokens dropped) and needs a new code. |
| 3.1.1 | Valid TLS (3.1.1) | **Met** | `api.requital.io` behind Caddy with a valid certificate. |
| 3.1.2 | Expiring offline access tokens (3.1.2) | **Met / Built** | Token exchange asks for `expiring=1` (1 h access, 90 day refresh); refresh is rotated atomically (existing). |
| 3.2 | Only necessary scopes; no `read_all_orders` (3.2) | **Met** | `write_orders` (read orders, `orderCancel`) and `write_merchant_managed_fulfillment_orders` (`fulfillmentCreate` on merchant-managed fulfilment orders). The import reads the last 60 days, which `read_orders` covers; no `read_all_orders`. Justification text in section 4. |
| iframe | `frame-ancestors https://<shop> https://admin.shopify.com` on every HTML route; no wildcard (iframe protection, security checks STATIC_FRAME_ANCESTORS / MISSING_EMBEDDED_CSP) | **Built** | Per-request CSP from the `shop` parameter (`'none'` when it is not a myshopify.com host); helmet's `X-Frame-Options` is removed for this route only. |
| compliance | Subscribe to `customers/data_request`, `customers/redact`, `shop/redact`; 401 on a bad HMAC; act within 30 days (privacy law compliance) | **Met / Owner** | Handler existed: HMAC first (401), redact anonymises the imported orders, data_request alerts the merchant. **Owner:** the three topics must be in `shopify.app.toml` (section 2). |
| PCD | Protected customer data Level 2: name, email, phone, address (protected customer data) | **Owner + partly Met** | Requital reads all four fields. Level 1 and 2 answers are drafted in section 5. Built 2026-11-30: encrypted backups (active after the owner's setup), a customer-data access log, and a draft incident response policy. |
| 4.1 | App name consistent between toml and listing, unique (4.1) | **Owner** | Use "Requital" in both (toml `name`, listing). |
| 4.2-4.4 | Pricing only in pricing details; no stats, guarantees, reviews or Shopify trademarks in listing or images (4.2-4.4) | **Owner** | Draft copy in section 6 follows these rules. |
| 4.5.3 | Demo screencast in English (4.5.3) | **Owner** | Script in section 6. |
| 4.5.4-4.5.5 | Test credentials that work without 2FA, kept valid after publishing (4.5.4, 4.5.5) | **Owner** | Needs a Requital reviewer account on production (owner approval: creating a user on production) with `shopify_integration` enabled for its shop and 2FA not required. |
| 4.5.6 | Emergency developer contact in the Partner Dashboard (4.5.6) | **Owner** | Partner account settings. |
| 4.5.2 | Submit as a regular app, not a sales channel (4.5.1-4.5.2) | **Met** | No sales channel configuration. |
| visibility | Unlisted = "Limit visibility" (visibility) | **Owner** | Same requirements and review as a listed app; only search, categories and search engines are skipped. Merchants install from the listing URL. |
| privacy | Privacy policy and support contact | **Built (DRAFT)** | Public pages `https://admin.requital.io/legal/privacy` and `https://admin.requital.io/support`, linked from the App Home footer. Legal text is a draft; Contact: `info.requital.support@gmail.com` (owner-confirmed real and monitored, 2026-11-30). |
| security check | `shopify app security check` (app security checks) | **Owner** | Run it in the CLI app folder before submitting; it scans that folder, not this repository. |

## 2. shopify.app.toml (owner: replace the client id placeholder, then deploy)

The repository does not hold the current file, so this is the complete file to put at `C:\RequitalShopifyApp\requital\shopify.app.toml`. Keep the `client_id` and `handle` you already have (changing an existing handle breaks admin links); `handle` must equal the platform setting `SHOPIFY_APP_HANDLE`.

```toml
# Requital for Shopify. Embedded app, Shopify-managed installation.
client_id = "<YOUR_CLIENT_ID>"
name = "Requital"
handle = "requital"
application_url = "https://api.requital.io/shopify/app"
embedded = true

[build]
automatically_update_urls_on_dev = false

[access_scopes]
# write_orders: read orders and cancel them in Shopify when the merchant asks.
# write_merchant_managed_fulfillment_orders: mark delivered orders fulfilled.
scopes = "write_orders,write_merchant_managed_fulfillment_orders"
# false (the default) = Shopify-managed installation: Shopify asks for these
# scopes at install and opens application_url afterwards.
use_legacy_install_flow = false

[auth]
# Required for a public app. Used only by the retired authorization-code flow.
redirect_urls = [
  "https://api.requital.io/shopify/oauth/callback",
]

[webhooks]
api_version = "2026-10"

# Mandatory compliance topics. Order and app/uninstalled topics are registered
# per store by Requital after the store is linked, at the same URL.
[[webhooks.subscriptions]]
compliance_topics = ["customers/data_request", "customers/redact", "shop/redact"]
uri = "https://api.requital.io/shopify/webhooks"

[pos]
embedded = false
```

Changes this implies compared with a non-embedded configuration: `embedded = true`; `application_url` is the App Home at `/shopify/app` (it was not used before); `use_legacy_install_flow = false`; the compliance subscription is declared here. Then run, in `C:\RequitalShopifyApp\requital`:

```bash
npx shopify app deploy
```

Platform settings to set in Requital (Platform admin > Settings > Environment variables, or the server `.env`): `SHOPIFY_API_KEY` (client id), `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL=https://api.requital.io`, `SHOPIFY_APP_HANDLE=<the toml handle>`, and after Shopify approves the listing `SHOPIFY_APP_STORE_URL=https://apps.shopify.com/<listing>`.

## 3. Owner submission steps, in order

1. Deploy this change (done by the deploy in this PR) and set the platform settings above.
2. Update `shopify.app.toml` (section 2) and run `npx shopify app deploy`.
3. Enable `shopify_integration` for the test Requital shop (Platform admin > the shop > Feature flags).
4. On the **development store only**: install the app from the Dev Dashboard (Apps > Requital > Install app). Check, with the browser's developer tools open:
   - Shopify asks for the two scopes, then opens Requital inside admin without any login screen.
   - The page shows "Link this store to your Requital shop". The Console has no CSP errors (if App Bridge or Polaris loads something the CSP blocks, report it and we widen exactly that source).
   - The document response has `Content-Security-Policy: ... frame-ancestors https://<dev-store>.myshopify.com https://admin.shopify.com`.
   - In Requital: Integrations > Sales channels > Get link code; enter it in Shopify; the page turns to "Connected to <shop>"; orders from the last 60 days import.
   - Open the app in a Chrome incognito window too (requirement 1.1.1).
   - Uninstall, reinstall: the OAuth screen appears again, then the link form (use a new code).
5. In the Dev Dashboard: Settings > Access requests > Protected customer data > Manage. Select Customer data plus the Name, Email, Phone and Address fields with the reasons in section 5, fill the Data protection details with section 5's answers, Save.
6. Partner Dashboard: add the emergency developer contact; create the listing with section 6's copy and screenshots; App Store visibility: **Limit visibility**; pricing: Free; add a demo screencast and test credentials (section 6).
7. Run `shopify app security check` in the app folder and fix anything it reports.
8. Submit for review.

## 4. Scope justification (DRAFT, for the submission form)

- **write_orders**: Requital imports the merchant's orders (read access is included in this scope) so the merchant can prepare and deliver them in Requital, and cancels an order in Shopify only when the merchant cancels it in Requital and ticks "Also cancel in Shopify". Requital never refunds, edits line items or changes prices in Shopify.
- **write_merchant_managed_fulfillment_orders**: when the merchant marks an order delivered in Requital, Requital creates the fulfilment on the order's merchant-managed fulfilment orders so the order shows as fulfilled in Shopify (with the Requital tracking link). No other fulfilment changes are made.
- Not requested: `read_all_orders` (Requital imports only the last 60 days), products, customers, inventory.

## 5. Protected customer data form (DRAFT answers)

**Customer data, reason:** Requital is an order management and delivery tool. It needs each order's customer to prepare and deliver it and to contact the customer about that order.

| Field | Reason |
|---|---|
| Name | Shown on the order and the delivery run so staff and drivers know who the order is for. |
| Email | Lets the merchant contact the customer about their order from Requital. |
| Phone | Drivers call the customer or the receiver to complete the delivery. |
| Address | The delivery address of the order. |

**Level 1**

1. Minimum data: only order fields needed to fulfil and deliver are read (see the privacy policy); no products, inventory or customer lists; no billing address on Requital orders.
2. Inform merchants: privacy policy at https://admin.requital.io/legal/privacy (DRAFT).
3. Limit to stated purposes: used only to show, prepare, deliver, fulfil and cancel orders. Not sold, not used for advertising, not used to train models.
4. Consent decisions: Requital sends no marketing on its own; merchant marketing from Requital requires the customer's recorded consent (consent-gated campaigns).
5. Opt out of data sale: no data is sold or shared for advertising.
6. Automated decisions with legal effects: none.
7. Agreements with merchants: privacy policy (DRAFT); a data processing agreement is **owner action** if merchants ask for one.
8. Retention: raw webhook payloads purged after 30 days; tokens deleted on disconnect or uninstall; customer personal data removed from imported orders on `shop/redact` (48 h after uninstall) and `customers/redact`; orders otherwise kept as the merchant's records while the account is active. **Owner:** decide whether imported orders' personal data should also be removed after a fixed period (for example 24 months).
9. Encryption: TLS in transit; access and refresh tokens encrypted at rest (AES-GCM). **Owner:** confirm disk or database encryption at rest on the VPS; if there is none, state "credentials encrypted at rest; database on an access-controlled server".

**Level 2**

1. Encrypted backups: **built, active only after the owner's one-time setup** (`docs/runbook.md`, "Encrypted backups"). Every backup path (nightly cron, the deploy's backup, the PC pull) encrypts to the owner's age public key; the server holds only the public key and cannot decrypt. Until the owner installs age and places the public key on the VPS, backups stay plaintext `mysqldump | gzip` (as before). **Answer "Yes" only after** the setup is done, the existing plaintext backups are encrypted (`tools/encrypt-existing-backups.sh --apply`) and `BACKUP_REQUIRE_ENCRYPTION=1` is set; otherwise answer that it is in progress.
2. Test and production separate: yes; development and CI use separate databases; production smoke tests use the dedicated `testadmin` shop.
3. Data loss prevention: role-based staff access, tenant isolation enforced in every query, rate limits, no data exports beyond the merchant's own; **owner** to confirm the wording.
4. Limit staff access: merchant staff roles (admin, branch, order manager, viewer) and per-outlet roles; Requital platform staff access is a separate, audited tier.
5. Strong passwords: minimum 8 characters, 72-byte cap, rejects common and breached passwords (HIBP k-anonymity); optional TOTP two-factor, which a shop can require. Note: no composition rules (current NIST guidance), say so if asked.
6. Access log: **yes, from this release.** Every staff access to customer personal data is logged: opening an order's detail, a customer's profile, a customer/order/subscriber export, and the order list in the Shopify App Home. One row per access: shop, staff user (and the Requital staff member when impersonating), what was opened (record id or export type), when, IP address. The personal data itself is never logged. Kept 12 months (nightly purge). Visible to the shop's admins (Settings > Security) and to Requital platform staff. List and kanban views are not logged. Staff actions are also audit-logged, and platform-admin impersonation is logged before it is granted.
7. Incident response policy: **drafted, owner to approve.** `docs/incident-response.md` (DRAFT): detection sources, contacts, first-hour containment, assessment, notifying affected merchants and Shopify within 72 hours, record keeping for 5 years. The owner must fill in the contacts, confirm Shopify's current notification requirement and legal advice before relying on it.

## 6. Listing (DRAFT)

**Name:** Requital

**App card subtitle:** Prepare and deliver your Shopify orders in Requital

**App introduction:** Requital brings your Shopify orders into one dashboard for preparing, scheduling and delivering them, and marks them fulfilled in Shopify when they are delivered.

**App details:** Requital is order management built for florists and gift shops that deliver. After you install the app and link it to your Requital shop, every new Shopify order appears in Requital with its items, delivery address, receiver and gift message, and your last 60 days of orders are imported. Your team prepares orders on the Requital board, plans delivery runs, and records the delivery. When an order is delivered, Requital marks it fulfilled in Shopify, and when you cancel an order in Requital you can choose to cancel it in Shopify too. Prices, tax and delivery fees stay exactly as Shopify charged them.

**Feature list:**
- Shopify orders arrive in Requital automatically
- Imports your last 60 days of orders on connection
- Marks delivered orders fulfilled in Shopify
- Optional cancel in Shopify when you cancel in Requital
- Handles Shopify privacy requests for imported orders

**Pricing:** Free (the Shopify app). Requires a Requital account.

**Geographic and other requirements:** state "Requires a Requital account" in the details; Requital serves the UAE and Gulf (decide whether to restrict install countries).

**Languages:** English only.

**Support:** `info.requital.support@gmail.com`, support URL https://admin.requital.io/support, privacy policy https://admin.requital.io/legal/privacy.

**Screenshots to capture (1600 x 900, app UI only, no browser frame, no pricing, no stats):**
1. The App Home inside Shopify admin, linked: "Connected to Requital" with last sync.
2. The App Home, not linked: the three steps and the link code field.
3. Requital Integrations > Sales channels: the Shopify card with a link code shown.
4. Requital Orders board with Shopify-tagged orders.
5. A Shopify order's detail in Requital (Shopify panel: order number, payment status, fulfilment sync).
6. The cancel dialog with "Also cancel in Shopify".

**App icon:** 1200 x 1200, Requital mark only, no Shopify logo, no text about price.

**Demo screencast (English, 2-3 minutes):** install from the listing on a development store, approve scopes, the App Home opens; in Requital get a link code; enter it; the page shows Connected; place a test order in Shopify and show it arriving in Requital; mark it delivered in Requital and show it fulfilled in Shopify; cancel another with "Also cancel in Shopify"; uninstall.

**Testing instructions for reviewers (fill in the credentials):**
1. Install the app on your test store from the listing and approve the permissions. Requital opens in your admin.
2. Sign in at https://admin.requital.io with `<reviewer email>` / `<password>` (two-factor is off for this account).
3. Open Integrations > Sales channels and press Get link code in the Shopify card.
4. Back in the Requital app in your Shopify admin, enter the code and press Link store.
5. Place an order in your test store: it appears on Requital's Orders page within a minute. Mark it Delivered in Requital: it becomes fulfilled in Shopify.

## 7. What Shopify may reject, to decide now

1. **Embedded experience (2.2.2).** The App Home shows the connection; real work happens in the Requital dashboard in a new tab. Shopify may want more inside admin (for example a list of recent orders and their sync status). Decide: accept the risk for the first submission, or add a read-only "recent Shopify orders" table to the App Home first.
2. **Off-platform billing (1.2).** The app is free; Requital's subscription is billed elsewhere (nothing is charged today). Decide before charging Shopify-sourced merchants whether to use Shopify App Pricing for them.
3. **Reviewer account (4.5.4-4.5.5).** Needs a production Requital user with no 2FA and `shopify_integration` on for its shop; creating it needs your approval. Decide whether to switch `shopify_integration` on by default for all shops when the listing goes live (an authorised flag change in its own deploy), otherwise every new merchant waits for staff to enable it.
4. **Encrypted backups (PCD Level 2).** Built; becomes true only once the owner finishes the setup in `docs/runbook.md` (age installed, public key on the VPS, old backups encrypted).
5. **Read access logging (PCD Level 2).** Built 2026-11-30 (detail views and exports, 12 months).
6. **CSP inside admin.** The App Home's Content-Security-Policy is strict (scripts from this origin and cdn.shopify.com only). Checked against shopify.dev, not against a live admin; confirm no Console CSP errors on the dev store (step 4).
7. **One store per Requital shop.** Linking a second Shopify store with a new code replaces the first link for that shop. Multi-store shops would need a model change.
8. **Deprecated customer fields.** `Customer.email` and `Customer.phone` are deprecated in 2026-10; plan the switch to `defaultEmailAddress` / `defaultPhoneNumber` before Shopify removes them.
