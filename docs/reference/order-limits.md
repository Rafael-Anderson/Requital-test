# Order limits

How many orders a branch takes, and when. The owner sets it on Settings > Fulfilment > Order limits; staff see the result on Orders > How full. Everything is off until somebody fills it in: a shop without a row in `fulfilmentlimit` or `fulfilmentday` behaves exactly as before.

## What can be set

| For | Settings |
|---|---|
| The whole shop, or one branch | Most orders in a slot, most in a day, notice (`leadMinutes`), smallest order; delivery and pickup apart |
| One date, whole shop or one branch | Closed, own hours and slot length, own limits, last time to order, smallest order, delivery fee (one fee, or extra on top) |
| A product | Longer notice (`product.leadMinutes`) |
| A delivery area | Smallest order (`deliveryzone.minOrderAmount`, existed before) |

NULL means "not set here": a date looks at its branch, then the shop's date, then the branch's normal number, then the shop's. 0 means no limit. Limits of the whole shop count per branch.

## The rules

- `fulfilment-limits/day-plan.ts` is pure and says what one day looks like. `fulfilment-limits.service.ts` adds the orders. The storefront and the admin only show what these answer.
- **A place is never stored.** It is counted from the orders each time, so a cancelled or moved order frees its place by itself and nothing can drift.
- **The last place.** `prepareClaim` runs before the order transaction; inside it `lockDay` locks one `fulfilmentdaylock` row (branch, way, day) and `assertPlaceLeft` counts again on the same connection. Two shoppers for one place: one gets it, the other gets 409 `slot_full` or `day_full`.
- **What counts:** every order that is not cancelled, wherever it was sold. An order without a date counts on the day it arrived, at the time it arrived.
- **Unpaid online orders** hold their place for `PLACE_HOLD_MINUTES` (30) from their last payment session. After that somebody else may have it. If the first one still pays, the order is kept, marked `order.overLimit = 'paid_late'`, and the branch gets a push. A paid order is never refused or cancelled because of a limit.
- **Payment links** hold nothing: the order is made when the customer pays, and is marked `payment_link` when its time was full by then.
- **Staff** (manual order, draft, moving an order) get 409 `over_limit` with the reasons and send again with `allowOverLimit`. The order is marked `staff`.
- **Marketplace orders** are never refused and always count.
- A shop that manages dates for a way of ordering asks every shopper for a date there. With only a product's notice set, just the carts with that product.
- The price of a moved order does not change.
- The smallest order is compared with the items after discounts, before the delivery fee. An area's own minimum replaces the shop's; a date's own minimum holds everywhere.

Shoppers are told full or free, never a number (`GET /public/:shop/availability`).

Tests: `fulfilment-limits.e2e-spec.ts` (including many shoppers for the last place), `managed-dates.test.tsx`, `MoveOrder.test.tsx`.
