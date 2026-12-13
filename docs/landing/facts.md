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
| Move from Shopify: product CSV importer | `products/product-shopify-import.service.ts` (`source=shopify` on `/products/import`) |
| Staff two-factor sign-in (authenticator app) | `backend/src/two-factor/`, `usertotp` table, `AuthGuard` |
| Payment and WhatsApp keys are encrypted at rest | `backend/src/common/crypto.ts` (`aes-256-gcm`) |
| Every staff view of customer details is logged | `backend/src/customer-data-access/` |
| Nightly database backups, restore-tested on every deploy | `/etc/cron.d/requital-backup` (mirrored `deploy/requital-backup.cron`), `tools/backup-cron.sh`, deploy step 6 restore drill (`tools/deploy/deploy.sh`) |
| Free to start (no plan or card at signup) | No billing is built: `backend/src/billing/` is read-only, every shop is on `legacy_free`; `admin/app/signup/page.tsx` asks for no card |

## Not claimed

| Feature | Why it is not on the page |
|---|---|
| Talabat, Deliveroo marketplace orders | Simulator / sandbox only, behind `marketplace_channels` (default off) |
| Shopify order sync (orders from a Shopify store into Requital) | Built, but behind `shopify_integration` (default off) and the app listing is not public |
| Udora order sync | Built, behind `udora_integration` (default off; on for one shop) |
| Arabic storefront / RTL | Not built (logical CSS properties are step 1 only; no translations) |
| TRN printed on invoices | The TRN is captured at signup but never printed (CLAUDE.md open follow-ups) |
| Encrypted backups | Built, inactive until the owner installs the age key (`docs/runbook.md`) |
| Telr, PayTabs | Structural stubs (`telr-payment.provider.ts`, `paytabs-payment.provider.ts` throw) |
| Apple Pay / Google Pay buttons | Investigation only (`docs/investigations/pay-1-wallet-buttons.md`) |
| Loyalty points, email campaigns, phone OTP | Behind flags that are off |
| Stripe card checkout in KWD, BHD, OMR | Blocked (`blocked-gateway-currencies.ts`); those shops use cash or another gateway |
| Pricing, plans, trial length | Billing model undecided (`docs/plans/phase3-billing.md`) |
| Merchant counts, order volumes, ratings, testimonials, customer logos | None that are real and permitted to show |
| "Daily encrypted backups", uptime figures | Not measured / not active |
