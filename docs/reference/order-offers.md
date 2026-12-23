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

## Taking back

Staff can cancel an offer, take an order back or send it to somebody else at any time; a rider can hand it back before pickup if the setting allows. The stop is closed, the history row stays.

## What a rider sees

Before accepting: area, distance from the branch (straight line, only when both pins are known), number of items, cash to collect, latest time. No name, phone, street or note. After accepting: what the delivery needs. After it is closed: their own history without phone or address.

## API for a native app

`/rider/me`, `/rider/online`, `/rider/offers`, `/rider/offers/:id/{accept,decline}`, `/rider/orders`, `/rider/orders/:stopId/{pickup,hand-back,code,photo,deliver,fail}`, `/rider/history`, `/rider/cash`. Every refusal carries a `code` (`taken`, `expired`, `cancelled`, `offline`, `full`, ...). Times left are sent as seconds, so a wrong phone clock does not matter.

**Live location is not built.** A web page cannot track in the background. A native app would add `POST /rider/location` (`lat`, `lng`, `accuracy`, `recordedAt`), accepted only while the rider is online, with its own table keyed by `driverId`. Nothing existing has to change.
