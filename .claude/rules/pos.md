---
paths:
  - "backend/src/pos/**"
  - "admin/{app,components}/pos/**"
  - "admin/lib/{pos-types,pos-receipt,till,useTill,useDrawer,cash-count,floor-plan}*"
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
