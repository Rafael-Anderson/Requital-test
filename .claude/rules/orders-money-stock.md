---
paths:
  - "backend/src/{orders,public,returns,invoices,draft-orders,discounts,fulfilment-limits,gift-cards,store-credit,tax-classes,loyalty,purchase-orders,ingredients,reports,analytics,dashboard}/**"
  - "backend/src/products/product-{order-items,stock,bom}.service.ts"
  - "storefront/lib/{cart,order-tax,auto-discounts,slots,payment-methods}*"
---
# Orders, money and stock

Background: `docs/reference/tax-invoices-currency.md`, `discounts-returns-credit.md`, `inventory-purchasing.md`, `checkout-payments.md` (same folder).

**Pricing has one path**
- `ProductsService.resolveOrderItems` prices lines and already applies automatic discounts. Do not apply them again. A staff `priceOverride` wins over them.
- `computeOrderTotals` takes lines, apportions the order discount, and rounds nothing. The caller rounds once per stored column.
- `PublicService.priceCheckout` serves both the quote and the order, and `priceForStaff` is the same function.
- `discounts/discount-eligibility.ts` is the only eligibility rule. A scoped code discounts only its own lines. Automatic discounts and typed codes stack unless either one has `combinable = false`: that line keeps its automatic price and the code works on the rest.
- Storefront helpers (`auto-discounts`, `order-tax`, `slots`) mirror the server for display. Change both sides.
- Validation and quote endpoints must not price a product that is not Available.

**Tax**
- A product's `taxClassId` NULL means the shop default, not untaxed. `zero` and `exempt` differ although both are 0%. Every shop keeps one default class.
- Lines capture `taxRate` and `taxAmount`. A delivery-fee change re-taxes at the captured rate.

**Invoices**
- An INVOICE renders from its frozen snapshot. Bump `INVOICE_SNAPSHOT_VERSION` when a field the renderer reads moves, and keep reading old versions from their own data. A PACKING_SLIP is always live and never marked superseded.
- Anything that changes an invoiced order calls `markInvoicesSuperseded` on its own connection.
- Credit notes together never exceed the invoice total, checked under a row lock.

**What is owed.** Gateways, slips and drivers ask for `amountDue*` (`common/amount-due.ts`), which subtracts gift card and store credit. Not `order.total`.

**Order limits** (`docs/reference/order-limits.md`)
- A place in a slot is counted from the orders, never stored. Anything that writes a shopper's order takes the day lock (`prepareClaim`, then `lockDay` and `assertPlaceLeft` on the same `conn`) first.
- A paid order is never refused, moved or cancelled over a limit: `flagIfOver` marks it. Marketplace orders are never refused. Staff may go over with `allowOverLimit`.
- NULL = not set here, 0 = no limit. A shop with no rows must behave as if this did not exist.

**When stock moves**
- Storefront checkout and draft completion reserve at creation with a floor (`stockQuantity >= qty`). An admin-created order takes stock on confirm and may go negative.
- `consumptionRecordedAt` NULL means an old order with the old recipe-driven behaviour. Set with no rows means it consumed nothing.
- Stock rows are always taken in the order of their ingredient id, so two orders that share products wait for each other instead of blocking each other.
- `trackInventory` off, or `continueSellingOutOfStock`, skips the floor. `GET /products` returns `stockQuantity: null` when no outlet is resolved.
- Purchase receipts use the same upsert plus movement and never touch consumption rows. Their unit cost is captured on the receipt line only, because `ingredient.costPerUnit` has no currency.

**Lock order:** order, customer, stock, ledger rows (the order's spend row first), gift card. Checkout and merge lock the customer first.

**Release and refund**
- Cancel and full refund release discount use, store credit and stock, each idempotently. An edit that lowers the total releases excess credit; a higher total never takes more.
- The default refund is the returned units' share of what was paid, computed as credit(all so far) minus credit(before), so partial returns sum exactly.
- What was paid is kept in `order.paidAmount` (NULL = not known, never guessed). An edit down or a cancel shows the difference (`MoneyBackService`); staff send it back with a button, never the system. The `ordermoneyback` row is written under the order lock before the gateway is asked, and a retry reuses its key.
- A cancel gives the gift card balance back (`GiftCardsService.releaseAllForOrder`), once. A return gives it back up to what the card paid.
- Reports and customer totals are in the shop's currency; other currencies go beside them (`common/report-currency.ts`), never added in.
- A return needs `orders.manage` at the order's outlet. Refund to store credit is admin-only and needs a paid order.
- Per-customer discount limits and credit spends lock the customer row first, then count.

**Reports.** Cancelled orders are excluded except in the General Report. Show orders by their per-shop number, never the global id.
- An order that should be paid online (chosen at checkout, a custom order's pay link, a pay link for a staff order) and is not paid cannot be prepared, sent out or delivered by staff until somebody gives a reason (`orders/unpaid-online.ts`, `POST /orders/unpaid-ok`, table `orderunpaidok`). A new way to start work on an order calls `assertPaidOnline`. In the admin every such call goes through `lib/unpaid-check.ts`. What a rider or courier reports is never refused.
