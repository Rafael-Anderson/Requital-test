---
paths:
  - "backend/src/{suppliers,purchase-orders,buying,company-sales,books,bank,tax-returns,einvoices}/**"
  - "admin/{app,components}/{buying,suppliers,purchase-orders,company,money}/**"
  - "admin/app/orders/company/**"
  - "storefront/{app/*,components}/{company,company-invoice,quote}/**"
  - "admin/app/inventory/{suppliers,purchase-orders}/**"
---
# Buying, company sales and the books

Plan, tables, posting rules, open questions: `docs/plans/buying-sales-books.md`. How they work: `docs/reference/buying.md`, `docs/reference/company-sales.md`, `docs/reference/books.md`. Off per shop: `buying_plus`, `company_sales`, `books`. With a flag off, a shop's screens, answers and data stay exactly as before.

- Extend, never copy: one supplier list, one purchase order, one receipt path (`receipt-stock.ts`), one order through `DraftOrdersService.convert`, the till's price lists.
- The books never block a sale. The source's transaction writes one `bookevent` on its own `conn`; a job posts it. No flag lookup, no pool and no shared row lock inside the source's transaction.
- One event per (shop, source, source id, event): the unique key counts it once. Do not look first.
- Post captured amounts. Never recalculate a price, tax or rounding, and never add currencies. Unknown goes to "Needs a look", never to zero.
- Debit equals credit in the smallest unit, checked inside the transaction. A posted entry is never updated or deleted: reverse it.
- `DOCS` in `paper-docs.ts` says what the books should show for a paper; the job posts the difference. New kinds of papers go there, never a direct entry.
- Read orders, stock and shifts first, then insert. An `INSERT ... SELECT` from them locks the till out.
- Posting rules ask for an account's role, never its code.
- An unpaid order that was delivered is money owed. Only `paymentStatus = 'paid'` is money received.
- Selling a gift card is money owed to the customer. Using it, or store credit, settles the bill.
- Practice shops never reach events, bills, tax, reminders, reports or exports: `practiceOfShopId IS NULL`.
- Stock rows in ingredient id order, inside `retryOnLockConflict`, for receipts, reversals and bills too. Lock the purchase order, its lines, the bill, then stock.
- Stock stays in whole stock units. A buying unit is converted with the factor saved on the line.
- A company's invoice is never changed: a credit note puts it right. Lock the company's row first, then orders, invoices, payments.
- Only Company sales marks an `on_account` order paid.
- We record payments. Nothing here moves money or calls a bank.
- Bills, receipts and complaint photos are private files (`storage/private-uploads.ts`). Tokens in links never reach a log or analytics.
- Screens use plain words and explain each accountant word once. Never write that a tax or accounting rule is met; add the question to the plan's list.
