# Company sales

Flag `company_sales`, off for every shop. Backend `src/company-sales/`, admin `/orders/company/*`, customer pages `/quote/[token]`, `/company-invoice/[token]` and `/account/companies/[id]`. With the flag off, staff routes answer 404 and nothing else changes. A practice shop never has it.

The chain is quote, yes, order, invoice, payment.

## One of each

A quote is a `draftorder` with a `quote` record on top. A yes goes through the same `DraftOrdersService.convert` as a custom order and makes one normal order, linked by `companyorder`, with the payment method `on_account`. The custom order's own pay link does not exist for a quote. Price lists are the till's (`pospricelist`), chosen on the company.

## Companies

`company` is a company or a person, with people (`companyperson`), addresses, payment days, a credit limit, a price list, a salesperson and whether it is invoiced for what was ordered or delivered. The tax number must be 15 digits starting with 1 for the UAE. A person can be linked to a customer account by an admin or manager; the link decides what that customer sees in their account, and "sees money" opens invoices, the statement and all quotes.

## Quotes

- The builder's content is one JSON document (`quote-content.ts`): sections, notes, items, extras, discounts, deposit, delivery. The server prices it every time (`quote-view.ts`), with the shop's own tax, zones and rounding.
- Sending freezes the content in `quoteversion`. The customer sees the last sent version, never a change in progress, and signs one version. What is signed later than that answers 409.
- `quoteevent` keeps who, when, which version, the signature and the chosen extras.
- States: draft, sent, seen, accepted, declined, expired, cancelled. "Seen" is set by the page itself, so a mail program that opens the link does not count.
- An accepted quote that cannot become an order yet (sold out, no region) stays accepted with the reason, and staff finish it.
- The margin is only in staff answers, and for branch staff only when the owner allows it. An unknown cost is named, not counted as zero.

## Invoices

`companyinvoice` with kinds `invoice`, `deposit`, `credit` and `proforma`. An invoice is written once and never changed. It covers all or a part of one or several orders of one company in one currency.

- What is left to invoice is read from the lines each time (`company-ledger.ts`), in the smallest unit of the currency. The last part takes the rest, so the parts add up to the order exactly, tax included.
- A deposit has its own invoice with tax. The final invoice takes it off again with the same tax.
- A credit note takes back all, some pieces, or a part of the price. Staff say whether the goods are invoiced again.
- A pro forma has its own number series, says that it is not a tax invoice, and nobody owes it.
- An order with an invoice cannot be edited or cancelled before a credit note (`company-order-guard.ts`).

## Money

- `companypayment` with one row per invoice in `companypaymentpart`. Left without a choice, money goes to the oldest invoice. The rest stays the company's, for a later invoice or to give back.
- An order is paid when everything on it is invoiced and those invoices are paid. This is the only place that sets `paymentStatus` for a company order.
- Card payments go through the shop's own gateway with `companycharge`, checked against the gateway and written once.
- Owed is sorted by how late: 0 to 30, 31 to 60, 61 to 90 and over 90 days.
- A credit limit counts open invoices and orders without one. It warns staff. It stops an order only when the shop chose that, and then also a customer's yes.
- Reminder steps are off until the owner turns them on, go out once per invoice and step between 9 and 18 in the shop's time, and only for days still to come at that moment.

## Repeating orders

`standingorder` puts days on a list (`standingrun`) some days ahead. Nothing is made by itself: staff confirm each one, and it is priced on that day.

## Salespeople

A monthly report. Commission counts on orders that are paid in full, without tax. Requital pays nobody.

## Roles

| | Admin | Manager | Order manager | Branch |
|---|---|---|---|---|
| Quotes, repeating orders | yes | yes | yes | own branch |
| Companies, people, addresses | yes | yes | yes, not the terms | yes, not the terms |
| Invoices, payments, statements, who owes, sales report | yes | yes | no | no |
| Settings, reminders, commission | yes | read | no | no |

## Two people at once

The company's row is locked first, then the orders, invoices, payments and events. A number comes from `companycounter` in the same transaction. Every write that could be pressed twice has a `clientKey` or a compare-and-swap.

Tests: `backend/test/company-sales.e2e-spec.ts`, `backend/src/company-sales/company-rules.spec.ts`, `e2e/tests/company-sales.spec.ts`.
