# Sending orders to the shop's own riders

A rider is staff (`docs/reference/staff-accounts.md`). This page is about how an order reaches one. Slider stays a separate choice, and orders a marketplace's own rider collects are never offered.

Everything is behind the shop flag `rider_accounts`. Off: every route here answers 404 and no screen shows it.

## The parts

- `orderoffer`: one round of asking for one order. `UNIQUE(activeOrderId)` allows one running offer per order. `orderofferdriver` holds each rider's answer.
- An accepted offer becomes a one-stop `deliveryrun`. From there everything is the run code that already existed: photo, code, cash, failure. No second system.
- `ridersetting`: one row for the shop (`scopeKey` 0) and one per branch that differs. NULL in a branch row means "same as the shop".
- "Ready" is `order.readyAt`, a time, not a new status.

## Ways to send

| Way | Who is asked |
|---|---|
| All | Every online rider of the branch |
| By area | Of those, the ones whose regions or zones cover the address. A rider with no areas covers everything. Nobody covers it: 409 `nobody_covers`, and staff choose |
| Direct, one rider | It is theirs at once, online or not |
| Direct, several | The online ones among them are asked, first to accept wins |

With accept switched off there is no offer: the order goes to the least busy rider of the group.

Online means the switch is on **and** the account has a live session, so a rider who was logged out or switched off is never asked.

## Accepting

`OrderOffersService.give()`: lock the rider's own row (the active-order limit), then one `UPDATE orderoffer ... WHERE status = 'open' AND expiresAt > NOW()`. The rider whose update changes a row has it; everybody else gets 409 `taken`. The run and stop are written in the same transaction. The rider who already won gets the same answer again when a retry arrives, never a second run.

## When nobody takes it

A 3 second tick closes offers whose time is up (`nobodyTook()`): alert staff, ask again up to `maxRounds`, or widen from an area to every rider and then alert. The alert (`attention`) stays on every staff page until the order is sent again or put away. The same tick sends the scheduled ones and closes stops of orders staff finished by hand.

## The Riders page

`GET /drivers/board` (admin, manager, branch) feeds Orders > Riders at `/orders/drivers`: who is online, orders in hand, delivered today (the shop's day), areas, cash held and the last 50 handovers. A branch user sees their own branch. A rider who moved away but still holds this branch's cash stays listed. Without `rider_accounts` the same address shows the plain Drivers list.

"Cash received" is `POST /delivery-runs/cash-received`. The screen sends the amount it showed: if a delivery closed meanwhile the answer is 409 `cash_changed` and nothing is settled. A different amount needs a note. Both amounts are kept in `drivercashhandover`.

## Taking back

Staff can cancel an offer, take an order back or send it to somebody else at any time; a rider can hand it back before pickup if the setting allows. The stop is closed, the history row stays.

## What a rider sees

Before accepting: area, distance from the branch (straight line, only when both pins are known), number of items, cash to collect, latest time. No name, phone, street or note. After accepting: what the delivery needs. After it is closed: their own history without phone or address.

Before accepting, the map shows the neighbourhood only: `areaPin` is the address rounded to 0.01 degree, about a kilometre.

## The rider's screens

`/deliveries` in the admin app: Today, My orders, Cash, Me, one delivery, and the full-screen offer over all of them. A Rider lands there after login; other staff reach it with "Can also deliver". The design is `docs/plans/mobile-design/approved.webp`.

- `RiderProvider` asks `/rider/offers` every 4 seconds while the app is open. A notification is only an extra.
- Every action goes through `keepTrying()`: a lost connection is retried, and the server answers a repeat with what already happened. A refusal (4xx) is never retried.
- `useRouteMap()` answers `none` without a key, a pin or a connection, and the screen uses the space for something else. The road route is asked for only after accepting, once per order, because it is paid per request.
- The sound is made in the page (`lib/ring.ts`). A browser stays silent until the page was touched once, and the screen says so.

## Notifications

`backend/src/push/` sends web push with one key pair for the whole platform. The owner makes it in Platform admin > Settings > Environment variables > Phone notifications > `WEB_PUSH_PRIVATE_KEY` > Replace > Make a key. The public half is derived from it. No key: the screens hide notifications and everything else works. A new key ends every phone's notifications until its owner turns them on again.

- A row in `pushsubscription` belongs to one login session. It is used only while that session is live, and logging out deletes it, so the next person on the phone gets nothing meant for the last one.
- The text is the area and the distance. Never a name, address, phone or amount: it shows on a locked screen.
- Only the push services of the browser makers are accepted as endpoints (`vapid.ts`), so a subscription cannot make the server call another address.
- An iPhone allows notifications only for an app on the Home Screen. The Me screen shows how.

**New orders for shop staff.** `NewOrderPushService` looks every 10 seconds at pending orders of the last 10 minutes and claims each once (`order.staffPushedAt`), so every channel is covered and nothing is sent twice. It goes to people who turned it on in Settings > Notifications (`GET/PUT/DELETE /push`), for branches where they may see orders, and only for orders that came after that. The text has no customer details. A phone has one subscription for the whole app: somebody who also delivers and turned notifications on in the rider screens gets new orders too. One event is one message for them: every message about an order has the tag `order-<id>`, so a newer one takes the older one's place; a rider who is asked again in the same press is not also told it was taken back; and nobody is told about an order they gave to themselves.

Signing out (`forgetPerson()` in `admin/lib/push.ts`) also clears browser storage and shown notifications and loads the login page fresh. The same happens when a different person signs in after a session ran out. `public/sw.js` stores no shop data, only the offline page.

## API for a native app

`/rider/me`, `/rider/online`, `/rider/offers`, `/rider/offers/:id/{accept,decline}`, `/rider/orders`, `/rider/orders/:stopId/{pickup,hand-back,code,photo,deliver,fail}`, `/rider/history`, `/rider/cash`, `/rider/push` (web only: a native app would add its own kind of subscription there). Every refusal carries a `code` (`taken`, `expired`, `cancelled`, `offline`, `full`, ...). Times left are sent as seconds, so a wrong phone clock does not matter.

**Live location is not built.** A web page cannot track in the background. A native app would add `POST /rider/location` (`lat`, `lng`, `accuracy`, `recordedAt`), accepted only while the rider is online, with its own table keyed by `driverId`. Nothing existing has to change.
