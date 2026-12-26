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

## How much it can take

Load test, 2026-12-25, on a four-core development machine that also ran the shoppers: one shop, one branch, everyone booking 14 February, 23,000 past orders and 3,000 already booked for the day. Each shopper opened the list and a product, read the free slots, asked for a price and placed a gift order with cash on delivery.

- 600 orders a minute for a minute, none refused: half took 53 ms, 95% under 214 ms. At most about 740 full visits a minute.
- With 200 places left and 60 shoppers at once, exactly 200 got one.
- Not covered: the payment gateways, the storefront's own page rendering, and the live server, which was not tested.

Two things were in the way and are fixed. MySQL read the shop's whole history to count one day (now `FORCE INDEX (order_outletId_deliveryDate_idx)`; keep it). The job worker did at most 120 jobs a minute for all shops together, so messages fell behind (now `JobsWorkerService.drain`).

## Telling the customer when staff move an order

The "Move order" dialog has a "Tell the customer" tick box, on by default when the order has an email. `PATCH /orders/:id/schedule` with `tellCustomer: true` queues one email after the move has committed (`OrderNotificationsService.notifyOrderMoved`).

- It goes to the buyer's own address. A gift's receiver is never written to and never named in it.
- With no email the dialog says so and shows the buyer's phone number.
- The answer's `told` is `sent`, `no_email`, `not_ours` (a marketplace or Shopify order) or `failed`. The admin never says the customer was told unless it is `sent`.
- Staff ticked it for this one order, so it is sent even when the shop's automatic emails are off, like the email of a custom order.
