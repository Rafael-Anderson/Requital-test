# requital.io landing page: verified feature inventory

Every claim on the landing page must appear in the first table, with the code that proves it is live
on production today (`main` at 2ed8b015, deployed 2026-12-12). "Live" means a merchant can use it
without Requital switching a feature flag on for them. Anything else is in the second table and is
NOT claimed on the page.

## Claimed (live)

| Claim on the page | Proof in the repo |
|---|---|
| Online storefront on its own subdomain, with a theme builder and four starter templates | `storefront/app/[shop]/`, `admin/app/theme/[themeId]/builder/`, `backend/src/themes/templates.ts` (Atelier, Market, Bloom, Heritage), `POST /themes { fromTemplate }` |
| Connect your own domain | `backend/src/shop/custom-domain-verification.service.ts` (DNS TXT check), `admin/app/settings/business/domain/page.tsx`, Caddy on-demand TLS `deploy/Caddyfile` |
| One order board for every order (kanban + history) | `admin/app/orders/page.tsx`, `admin/app/orders/history/`, `OrdersService.updateStatus` (CAS state machine) |
| Custom orders with a payment link sent to the customer | `backend/src/draft-orders/` (`payToken`, `/pay/<token>`), `storefront/app/[shop]/pay/[token]/page.tsx` |
| Card payments through Stripe or Nomod; Tabby and Tamara pay-later; PayPal | `backend/src/payments/payments.module.ts` registers all five; each provider in `payments/providers/`; Nomod selectable by default (`nomod_payments` default `true`, `features/feature-keys.ts`) |
| Cash on delivery and pay at pickup | `storefront/lib/payment-methods.ts` (`resolvePaymentMethods`), `cash_on_pickup` path in `public.service.ts` |
| Delivery zones with fees by area or map circle | `backend/src/delivery-zones/`, `matchDeliveryZone` / `matchDeliveryZoneByRegion` in `public/order-pricing.ts` |
| Your own drivers, with a run sheet, a driver web app, proof of delivery and cash collection | `backend/src/drivers/` (driver dispatch, T2), `admin/app/orders/runs`, `admin/app/orders/drivers`, `admin/app/driver/[token]` |
| Slider on-demand couriers in the UAE, with live tracking | `backend/src/delivery-providers/` (quote, dispatch, webhook, poll), `SliderTrackingModal` in admin. Per-shop: a Slider account id set by Requital (`PATCH /platform-admin/shops/:shopId/slider-account-id`), so the page says "set up with us" |
| Delivery and pickup slots, cut-offs in the shop's time zone | `storefront/lib/slots.ts`, `backend/src/public/time-slots.ts` (`assertValidTimeSlot`) |
| WhatsApp order confirmations from the merchant's own WhatsApp Business number | `backend/src/whatsapp/` (`send_whatsapp_order_confirmation`, `order-confirmation-template.ts`), Integrations > Messaging card |
| Scan a supplier invoice into stock (AI reading with the basic scanner as fallback) | `backend/src/scan/` (`VisionLlmExtractor`, `TesseractExtractor`), `admin/app/inventory/scan` |
| Recipe (ingredient) based stock: one rose bouquet takes stock from roses, wrap and ribbon | `productingredient`, `outletingredientstock`, `ProductBomService`, `consumeForOrderItems` |
| Several branches with their own stock, staff and delivery settings | `backend/src/outlets/`, `resolveOutletFilter`, branch roles (`common/permissions.ts`) |
| Suppliers and purchase orders | `backend/src/suppliers`, `backend/src/purchase-orders`, `admin/app/inventory/suppliers`, `purchase-orders` |
| Gift cards, discount codes, automatic discounts, affiliate links | `backend/src/gift-cards/`, `backend/src/discounts/` (code + auto), `backend/src/affiliate/` |
| VAT per product through tax classes, tax on invoices, credit notes | `backend/src/tax-classes/`, `invoices/invoice-tax.ts`, `invoices/credit-notes.service.ts` |
| Sell in AED, SAR, QAR, KWD, BHD, OMR or USD | `SUPPORTED_CURRENCIES` in `backend/src/shop/dto/update-shop.dto.ts`; `test/kwd-end-to-end.e2e-spec.ts` (3-decimal currencies) |
| Per-shop sitemap, robots.txt, product structured data | `backend/src/sitemap/`, `storefront/lib/rich-results.ts`, `e2e/tests/storefront-a11y-seo.spec.ts` |
| Google Merchant Center product feed | `backend/src/merchant-feed/`, `/feeds/google-merchant.xml` route |
| Reports: sales, products, margin, inventory, prep time, attribution | `backend/src/reports/`, `admin/app/reports/*` |
| Orders from a merchant's Udora (Flowwow) shop land on the board, once Requital connects it | `backend/src/udora/` (poll, webhook, import, status mirroring), `udora_integration` flag enabled per shop by platform staff (default off), so the page says "once we connect it". **Verified in production 2026-12-13** (deploy dry-run run 49131983804, read-only `udora report`): shop 11 flag override on, 1 active connection, 3 linked Udora shops polling `ok` at 16:07 UTC, 2 imported orders delivered, 1 accept write-back synced |
| Move from Shopify: product CSV importer | `products/product-shopify-import.service.ts` (`source=shopify` on `/products/import`) |
| Staff two-factor sign-in (authenticator app) | `backend/src/two-factor/`, `usertotp` table, `AuthGuard` |
| Payment and WhatsApp keys are encrypted at rest | `backend/src/common/crypto.ts` (`aes-256-gcm`) |
| Every staff view of customer details is logged | `backend/src/customer-data-access/` |
| Daily encrypted backups of the database, restore-tested on every deploy | `/etc/cron.d/requital-backup` (mirrored `deploy/requital-backup.cron`), `tools/backup-cron.sh`, deploy step 6 restore drill (`tools/deploy/deploy.sh`). **Encryption verified in production 2026-12-13**: the 2026-12-12 deploy log reads `backup encrypted: .../requital-shop_manager-20261212151512.sql.gz.age ... the plaintext is removed`; `tools/backup-cron.sh` encrypts the nightly dump with the same recipients file (`/home/deploy/.requital-backup.age-recipients`) when it is present |
| Free to start (no plan or card at signup) | No billing is built: `backend/src/billing/` is read-only, every shop is on `legacy_free`; `admin/app/signup/page.tsx` asks for no card |

## Not claimed

| Feature | Why it is not on the page |
|---|---|
| Talabat, Deliveroo marketplace orders | Simulator / sandbox only, behind `marketplace_channels` (default off) |
| Shopify order sync (orders from a Shopify store into Requital) | Built, but behind `shopify_integration` (default off) and the app listing is not public |
| Arabic storefront / RTL | Not built (logical CSS properties are step 1 only; no translations) |
| TRN printed on invoices | The TRN is captured at signup but never printed (CLAUDE.md open follow-ups) |
| Telr, PayTabs | Structural stubs (`telr-payment.provider.ts`, `paytabs-payment.provider.ts` throw) |
| Apple Pay / Google Pay buttons | Investigation only (`docs/investigations/pay-1-wallet-buttons.md`) |
| Loyalty points, email campaigns, phone OTP | Behind flags that are off |
| Stripe card checkout in KWD, BHD, OMR | Blocked (`blocked-gateway-currencies.ts`); those shops use cash or another gateway |
| Pricing, plans, trial length | Billing model undecided (`docs/plans/phase3-billing.md`) |
| Merchant counts, order volumes, ratings, testimonials, customer logos | None that are real and permitted to show |
| Uptime figures | Not measured |

## Changes 2026-12-13 (owner decisions)

- **Claimed now:** Udora order sync (production evidence above) and daily encrypted backups (production evidence above).
- **Still not claimed:** Shopify order sync (the Shopify app is not publicly approved), Talabat, Deliveroo.
- **Demo contact:** "Book a demo on WhatsApp" opens `https://wa.me/<WHATSAPP_NUMBER>?text=...` (the number is one constant, `WHATSAPP_NUMBER` in `storefront/landing/copy.en.ts`, given by the owner); the email stays in the footer and the FAQ.

## Changes 2026-12-13 (landing v2)

- **Corrected: a custom order's pay link is paid by card only.** v1 said the customer pays "by card or Tabby". The pay link mints its session through `PaymentsService.getCheckoutSession` with the shop's card processor (`backend/src/draft-orders/draft-pay.service.ts`, `createSession`; Stripe or Nomod), so Tabby is not offered there. v2 says "pays by card". Tabby is still claimed where it is real: storefront checkout and the product page banner.
- **Shown as text, not logos:** the payment and delivery partners Requital works with (Stripe, Nomod, Tabby, Tamara, PayPal, Slider, Udora), each already claimed above. Udora stays "once we connect it" in the copy.
- **Storefront mock:** an HTML drawing of the invented shop "Demo Flowers" replaces the theme-builder screenshot; the Tabby line on its product page mirrors the storefront's real Tabby banner (`components/TabbyPromoBanner.tsx`), the delivery slot the real slot picker.

## Changes 2026-12-14 (polish)

- The pinned "Follow an order" board now shows other demo orders around #1047. Every chip and line on
  them already appears on the hero board (pay link sent, paid by card or Tabby, pickup, cash on
  delivery, cash collected, Slider rider, driver stop, photo proof, VAT invoice), so no new claim.
- FAQ line "Short answers about price, payments, delivery and moving your shop." describes the
  questions already on the page (cost, payment methods, who delivers, moving from Shopify).
