---
paths:
  - "backend/src/pos/**"
  - "admin/{app,components}/pos/**"
  - "storefront/components/guest/**"
  - "storefront/app/*/{table,kiosk,book-a-table}/**"
  - "storefront/lib/guest*"
  - "admin/lib/{pos-codes,useGuests,pos-types,pos-receipt,till,useTill,useDrawer,useReady,kitchen,cash-count,floor-plan}*"
---
# Point of sale

Plan, stages and limits: `docs/plans/point-of-sale.md`. Off per shop (`point_of_sale`).

- A `postab` is a bill, not an order. It becomes one normal order (`source = 'pos'`, already delivered and paid) when it is paid in full, through `OrdersService.create` with `options.pos`. Never count bills in sales.
- The till sends steps, never a whole bill and never a price. Each step and each payment has its own key; the unique key makes it count once. Everything that changes a bill takes the row lock (`PosTabsService.lock`) and uses only `conn` after that.
- The first payment writes `billJson`. From then on the bill cannot change, and the order is made from that copy. `order.posTabId` is unique: one bill, one order.
- Stock leaves when the bill is paid. Selling at zero needs a second, explicit yes.
- No payment, refund or closing without internet. The till keeps the bill and its unsent steps on the device (`admin/lib/till.ts`) and signing out clears them.
- What a person may do comes from `PosAccessService.can`, on the server. The screens only hide buttons.
- A new route goes in `backend/test/helpers/role-routes.ts`.
- Card payments are recorded by staff after the shop's own machine approves. Never ask for a card number.
- Every payment and refund names the open till it belongs to (`shiftId`) and holds it with `PosShiftsService.hold`, so none can slip into a till being closed. One open shift per till: `posshift.openTillId` is unique.
- A cashier never gets expected amounts before counting (`hidden` in the report). Keep it so in anything new that shows a till.
- Tables: `PosTablesService` locks the table rows first (lowest id first), then the bills. One table, one bill, except after a split. Everything there needs the internet.
- What is chosen with an item is a child line (`parentId`, `perParent`): it moves, splits and goes with its parent and cannot be changed by itself.
- The pool counts found rows, so `affectedRows` is 1 for a duplicate too: look for the line key inside the lock before inserting.
- The service charge is worked out by the server for bills at a table only, and becomes one order line without a product.
- A waiter sees the tables and nothing else. A new screen or amount for them is a decision, not a default.
- Kitchen: `postabline.sentQuantity` says what the kitchen knows; `rootId` keeps a line's identity through a split. Whatever takes quantity off a sent line calls `PosKitchenService.trimIn` or `cancelIn` with the same `conn`.
- Which screen an item goes to is `PosKitchenService.routes`, read before the transaction. A ticket for an online order is unique per order (`posticket.orderId`).
- Kitchen answers carry no price, phone or address. Keep it so.
- The kitchen screen (`admin/lib/kitchen.ts`) sends its marks first and reads the list after, so a mark never flickers back.
- Guests: the shop, branch and table come from the code (`guestToken`) matched with the shop, never from the body. A guest's order is a `posguestorder`; it reaches a bill only through `PosTabsService.apply` with step keys made from its id, so accepting it twice adds nothing.
- `/table` and `/kiosk` without a code, and `/book-a-table` with bookings off, are a 404 from the server. The first two are noindex. The phone keeps its own copy of what it sent, and never the code itself.
- Bookings: a table is chosen inside the lock on the branch's tables. No name or number in a push alert, and none for a waiter.
- Price lists: a line on a bill keeps the price for everybody; `PosTabsService.bill` puts the list on top (`listPrice` in `pos-bill.ts`, copied by hand in `admin/lib/till.ts` with the same test cases). Read prices from `bill.lines`, never from `postabline`.
- Practice mode is a hidden shop row (`shop.practiceOfShopId`), so everything scoped by shop stays apart by itself. The till asks for it with the header `X-Practice: 1` and `PracticeGuard` swaps the shop. Any query over ALL shops (reports, billing, platform lists, sweeps) says `practiceOfShopId IS NULL`. A table with a foreign key that does not cascade from the shop goes in `PosPracticeService.clear`.
- Gift cards and store credit (`PosCreditService`): the balance goes down in the payment's own transaction and is put back when the payment is taken off. The finished order carries them like a website order, so returns and cancels need nothing extra. One of each per bill. Lock the card before the payment row is written. They are on the till report, never in a count, and a code is never in an address, a log or the activity log.
- A percentage on a bill goes through `percentOf` (`pos-bill.ts`, copied in `admin/lib/till.ts`): it counts in the smallest coin, so half a coin always goes up.
- `backend/test/pos-busy-evening.e2e-spec.ts` plays a whole evening with many people at once and checks items, money, stock and drawers against its own paper. After a change to bills, payments, stock or the kitchen run it with a few seeds: `SEED=7 EVENING_REPORT=1 npm run test:e2e -- pos-busy-evening`.
- `admin/lib/till.ts` writes what is still to be sent at once, and the bills themselves shortly after the last change (`KEEP_MS`). Never delay the first one: it is what a lost connection or a flat battery would lose.
- The role guides are `admin/lib/pos-guides.ts`. When a till, table or kitchen button changes its name, change the guide too. Each guide prints on one A4 page.
