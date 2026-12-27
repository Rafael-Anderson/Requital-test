---
paths:
  - "backend/src/{delivery-zones,delivery-providers,external-deliveries,drivers,riders,regions,outlets,maps-health}/**"
  - "admin/app/driver/**"
  - "admin/components/**/*{Delivery,Slider,Zone,Map,Dropoff,Rider}*"
  - "{admin,storefront}/components/MapPicker.tsx"
---
# Delivery

Background: `docs/reference/delivery.md`. Slider evidence and triage: `docs/runbook.md`.

**Regions and zones**
- Every write of a region goes through `RegionsService.resolveForShop` / `resolveManyForShop`, which check the shop's own country. No hardcoded emirates. An unknown country is NULL, never assumed UAE.
- A shop matches zones by region once every active zone has `mappingConfirmedAt`; until then by name (legacy). Confirming is the merchant's act, never a backfill.
- A zone still centred on the default `UAE_CENTER` was never placed and must not match by circle (`UNPLACED_ZONE_CENTER`, mirrored in admin).
- Zones set the fee. The outlet's `deliveryRadiusKm` decides eligibility.
- `normalizePhoneToE164(raw, countryCode)`: pass the shop's country.

**Slider**
- One platform partner key. A shop has only `sliderAccountId`, set by platform staff. UAE only.
- Check the webhook token first, then match both our `order_id` and their `order_number`.
- `SliderTrackingService.apply` is the only status writer, for webhook and poll. Moves go forward only and unknown statuses are parked. Order effects run once.
- Enforce the caps before calling. Retry once, only on a real 5xx: a retried timeout can book two riders.
- Never log an address. No city-only geocoding.

**Drivers**
- A driver record may belong to a login (`driver.userId`, role `rider` or `canDeliver`), then it is edited on the Team page only. Run links still work without one: `X-Driver-Token` header only, hash stored, every failure the same 404.
- Proof photos are private: staff read them through the staff endpoint, the buyer only through `GET /public/orders/delivery-photo` under the one rule in `buyer-delivery-photo.ts`. Never send one to the receiver. If storage moves to S3, deny public reads of `delivery-proof/`.
- Dispatch is all or nothing. Cash is recorded through `OrdersService.collectCash`.

**Order offers** (`docs/reference/order-offers.md`)
- `OrderOffersService.give()` is the only way an order becomes a rider's: the rider's row lock, then one compare-and-swap on `orderoffer`. An accepted offer is an ordinary one-stop run.
- Before accepting, a rider's answer holds no name, phone, address or note. After the stop is closed, neither.
- Everything sits behind `rider_accounts`. A new rider route needs `@RiderRoute()` and a line in `test/helpers/role-routes.ts`.

**Maps.** `MapPicker.tsx` exists twice, on purpose. The loader's `onerror` does not catch billing or key errors: listen to `gm_authFailure`. Nominatim is called only from an explicit user action or the Slider dropoff lookup.
- An outlet that delivers needs its own circle or at least one active area, never neither: with neither it would deliver anywhere for the default fee.
