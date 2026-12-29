# Buying

Flag `buying_plus`, off for every shop. Backend `src/buying/`, admin `/buying/*`. With the flag off every route under `/buying` answers 404, and suppliers, purchase orders and reorder work as described in `inventory-purchasing.md`. A practice shop never has it.

The chain is ask, order, receive, bill, pay. `/buying/orders/:id` is the one page for a purchase: five steps, what comes next, the lines with ordered, received and billed side by side.

## One of each

It extends what was there. A purchase is still `purchaseorder`, goods still arrive through `PurchaseOrdersService.receive` and `receipt-stock.ts`, suppliers are still `supplier` and `supplieritem`. For a shop with the flag, suppliers and purchase orders move from Inventory to Buying; the old addresses go on to the new ones.

## Units

`ingredientunit` holds what an item is bought in: "Box" is 25 stems. A line saves the unit's name and factor when it is made, so a later change of the unit changes nothing old. Stock, receipts and `quantityOrdered` are always whole stock units. Bill lines count in the unit of the order line.

## Prices

The price of a line is, in this order: what was typed, a running agreement with enough left, the supplier's price list, `supplieritem.unitCost`. In the list (`supplierprice`) the same unit wins, then the highest quantity step that was reached, then the lowest price. A date range limits a price. The CSV export is also the import template.

Suggested quantities are sold in the chosen days, times the days to cover, less stock, less what is on order (drafts count). The screen shows that sum. Sales are `CONSUMED` minus `RETURN` movements in the shop's own days. Less than one box is priced as one box (`priceOrSmallest`). The first supplier in the shop's order is offered; without an order the lowest price, when all are in one currency. Nothing is ordered by itself.

## Approval

`buyingsetting.approvalLimit` with its currency. An order above it, or in another currency, cannot be sent until another admin or manager approves. Neither the person who made it nor the one who asked may decide. A change to the lines takes the approval away.

A note on a supplier or item warns, or blocks new orders.

## Receiving

- More than ordered is accepted up to `overReceivePercent` of the line and marked. Empty means not at all.
- A receipt is taken back with a second receipt of negative quantities and `PURCHASE_REVERSAL` movements, in full or in part, only while the goods are still in stock.
- "Close without the rest" makes a part-received order `received` with `closedShortAt`. It counts as a short delivery.
- Freight, customs and other costs (`purchasecost`) are shared by value or quantity with the largest remainder, so the parts add up exactly. They show what an item really costs. They do not change a saved cost price.

## Bills

`supplierbill` and its lines: for an order line, an item, or an expense without an order. One bill can cover several orders and an order can have several bills. A credit note is a bill of kind `credit`.

- Typed, uploaded or photographed. The file goes through the scan reader when the shop has it, and the result is only a proposal: a person fills in the tax and confirms. The file is private (`storage/private-uploads.ts`).
- The same supplier with the same number (letters and digits compared) gives a warning that a person can answer.
- Only a confirmed bill counts. The check compares each line with the order: quantity against received or ordered (`billPolicy`, an item can differ), price within `priceTolerancePercent`. The answer is Pay, Wait (not all arrived yet) or Look. An admin or manager can accept a difference with a reason.
- Tax on a line is standard, zero, exempt, reverse charge or none. Reverse charge is worked out and saved but is not part of what is paid. The tax on the paper wins when it differs by at most 5 smallest units, or one per line if that is more.

## Paying

`supplierpayment` with one row per bill in `supplierpaymentbill`. Part payments, several bills at once, or a credit note used against a bill. We only record it. A request key makes a double tap count once. The bank list is a CSV the person takes to their bank.

A supplier's bank details are for admins and managers. A change is in the activity log with the last digits only.

## Roles

| | Admin | Manager | Branch |
|---|---|---|---|
| Requests, orders, receiving, typing and confirming bills | yes | yes | own branch |
| Prices, notes, agreements, templates | yes | yes | order from them |
| Approve, accept a difference, pay, see bank details | yes | yes | no |
| Settings | yes | no | no |

A bill for several branches belongs to the whole shop, and branch users do not see it.

## Two people at once

Lock order: purchase order, its lines, the bill, stock rows by ingredient id, ledger. The supplier row is locked before a bill is saved, so two copies of the same bill meet. Payments lock bills in id order and read the request key after the lock. Everything runs in `retryOnLockConflict`.

## Tests

`backend/src/buying/buying-rules.spec.ts` for the sums, `backend/test/buying.e2e-spec.ts` for the rest, `e2e/tests/buying.spec.ts` for a whole purchase on a computer and a phone. `e2e/buying-seed.ts` makes a full set of data.
