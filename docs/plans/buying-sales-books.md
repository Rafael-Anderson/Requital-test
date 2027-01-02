# Buying, company sales and the books

Decided by the owner on 29 December 2026. This is the plan: what we have, what we reuse, what is new, how money is posted, in which order we build, and what can go wrong. The rules to follow while editing are in `.claude/rules/books.md`.

Three switches, off for every shop: `buying_plus`, `company_sales`, `books`. With a switch off, that shop sees and does exactly what it did before. Switching one off again hides the screens and stops new work; it never deletes anything.

Nothing here says that a tax or accounting rule is met. The open questions are under "What an accountant must confirm".

## The ideas that hold it together

1. **One of each.** One supplier list, one purchase order, one kind of order, one stock ledger, one tax setup, one price list system. The new work adds to these tables and never copies them.
2. **The books listen, they never decide.** An order, a payment or the till never waits for the books and never fails because of them. What happened is written down as an event in the same transaction; a job turns events into entries later.
3. **Captured amounts only.** An entry uses the amounts saved on the order, payment, receipt or bill. It never calculates a price, tax or rounding again.
4. **Unknown is a list, not a zero.** An unknown cost or tax goes to "Needs a look" with what is missing.
5. **Posted is final.** A mistake gets a new entry that turns it round.

## What exists and what we do with it

| Area | Today | Plan |
|---|---|---|
| Suppliers | `supplier`, `suppliercontact`, `supplieritem` (one cost per item, own currency, minimum, lead time) | Keep. `supplieritem` stays the link between supplier and item; prices with breaks and dates get their own table and win over `supplieritem.unitCost`. |
| Purchase orders | `purchaseorder` with lines, receipts, receipt lines. draft, sent, partially_received, received, cancelled. Whole units, no tax, no freight, no way back. | Extend with columns that are NULL for old rows. The service and its receipt path stay the only way to add stock from a purchase. |
| Reorder | `outletingredientstock.reorderPoint`, suggested orders | Keep. The new "from past sales" suggestion stands beside it and uses the same draft creation. |
| Scan reader | `ScanService.readDocument`, private files in `scans/`, monthly limit | Reuse the reader for supplier bills. Bills get their own private folder. |
| Stock | `outletingredientstock` and `stockmovement`, the sum of the ledger is the stock | Unchanged. Units are converted before the movement, so stock stays whole numbers in the stock unit. |
| Custom orders | `draftorder`, pay link with a frozen snapshot, one `convert()` | A quote is a draft order with a quote record on top. Accepting it goes through the same `convert()`. |
| Invoices | `invoice` with a frozen snapshot, `creditnote`, one number series per shop | One invoice per order stays as it is. Company invoices that cover part of an order or several orders are a separate document (`companyinvoice`) that takes its number from the same `invoicecounter`, so no number is used twice. |
| Returns, store credit, gift cards, loyalty | `orderreturn`, `storecreditentry`, `giftcard`, `giftcardredemption`, `loyaltyentry` | Read only. They are sources for the books. |
| Tax | `taxclass`, `orderitem.taxRate` and `taxAmount`, `order.taxAmount` | Read as captured. New documents (bills, expenses) use the same classes. |
| Payments | `paymenttransaction`, `pospayment`, `order.paidAmount`, `ordermoneyback`, `drivercashhandover` | Sources for the books. Nothing new takes money. |
| Till | `posshift`, `poscashmove`, `posshiftcount`, `pospayment.roundingAmount` | Sources. |
| Price lists | `pospricelist`, `pospricelistprice`, `pospricelistcustomer` | Extended to companies, quotes and company orders. The tables keep their names. |
| Reports | `reports/*` | Stay as they are. The books have their own reports and a nightly comparison with these. |

## Who may do what

| | Owner, manager | Branch manager | Accountant (new, stage 6) | Others |
|---|---|---|---|---|
| Ask for prices, make orders | yes | own branch | see | no |
| Approve above the limit | yes, not their own | no | no | no |
| Receive | yes | own branch | no | no |
| Type a bill | yes | own branch | yes | no |
| Record a payment to a supplier | yes | no | if allowed | no |
| Quotes and company orders | yes | own branch | see invoices | order managers yes |
| See margin on a quote | yes | if allowed | no | no |
| See the books | yes | no | yes | no |
| Post by hand | yes | no | if allowed | no |
| Set a lock date | yes | no | if allowed | no |
| Take a lock date back | owner only | no | no | no |

Permissions are checked on the server through `BranchRolesService`; a screen only hides buttons. A branch manager sees one branch; another branch and another shop both answer 404.

## New tables

Every table has `shopId`, and every foreign id is checked against it. Money is `DECIMAL(20,3)` with the currency on the row. A NULL is "not known".

**Stage 1, buying**

- `buyingsetting`: approval limit and currency, may more be received than ordered and by how much, bill what was ordered or received, tax id used on orders.
- `supplierprice`: supplier, item, minimum quantity, price, discount, currency, delivery days, valid from and to, supplier's own code. `supplierrank`: order of suppliers per item.
- `pricerequest`, `pricerequestline`, `pricerequestsupplier`, `pricerequestquote`: one request, several suppliers, one answer per line and supplier.
- `supplieragreement` and lines: an agreed price for a period with a total quantity.
- `ordertemplate` and lines.
- `buyingunit`: item, name (box), how many stock units it holds. The factor is copied to the order line, so changing it later changes no old order.
- On `purchaseorder`: approval state, who asked and approved, freight and other costs, request and agreement it came from, closed short. On lines: buying unit, factor, tax class, tax, "bill what" override. On receipts: reversed at, by, why; receipt lines: `landedCost`.
- `buyingnote`: a note on a supplier or item that warns or blocks.
- `supplierbill`, `supplierbillline`, `supplierbillfile`: a bill or a supplier credit note. `supplierpayment` and `supplierpaymentpart`: one payment over several bills.
- `suppliercomplaint` with a private photo.

**Stage 2, company sales**

- `company`, `companyperson`, `companyaddress`, `companysetting` (reminder steps, block above the credit limit).
- `quote` (one per draft order: number, valid until, state, texts, deposit), `quoteversion` (frozen content), `quoteevent` (seen, question, accepted, declined with who, when, version, signature), `quotetemplate`.
- `companyinvoice`, `companyinvoiceline`, `companyinvoiceorder`: ordered or delivered quantities, deposit, part, several orders, pro forma with its own series.
- `companypayment` and `companypaymentpart`.
- `standingorder` and its runs. `duereminder`: one row per invoice and step, so a reminder goes once.
- `salestarget`.

**Stage 3, the books**

- `booksetting`: start date, currency, active, opening figures, the two lock dates.
- `bookaccount`: code, name, type, special role (`cash`, `bank`, `stock`, ...) or cost category. A posting rule asks for a role, never for a code, so an owner may renumber. `bookjournal`: sales, purchases, bank, cash, cards and gateways, general, with the next number.
- `bookevent`: unique on (shop, source, source id, event). `bookdoc`: what is posted for a paper so far. `bookwork`: one worker per shop.
- `bookentry` and `bookline`: account, debit, credit, branch, label, customer, company, supplier, staff, tax class.
- `stockvalue` and `bookstock`: quantity and worth per item, the last movement seen, and what each movement was worth.
- `bookrate`, `bookchoice` (the answer to "what was this for?"), `bookcheck` (the nightly comparison).
- `expense`, `repeatingcost`, `spreadcost`, `asset`, `loan`, `loanpayment`, `moneymove`, `booklabel`, `booklabellink`.

**Stage 4, bank**: `moneyaccount`, `bankimport`, `bankline` (unique fingerprint per account), `bankmatch`, `bankrule`, `bankmapping`.

**Stage 5, tax and e-invoices**: `taxreturn` (period, frozen figures, reference), `taxadjustment`, `einvoice` (document, structured file, checks, provider state).

**Stage 6**: `closing` and `closingstep`, `bookexport`.

## Accounts a new shop gets

Codes and names can be changed. The plain name is what an owner sees.

| Code | Name | Role | Kind |
|---|---|---|---|
| 1000 | Cash in tills | `cash` | asset |
| 1005 | Cash in the shop | `safe` | asset |
| 1010 | Cash with riders | `rider_cash` | asset |
| 1100 | Bank | `bank` | asset |
| 1200 | Card and online payments on the way | `gateway` | asset |
| 1210 | Delivery apps owe you | `marketplace` | asset |
| 1290 | Money to sort | `to_sort` | asset |
| 1300 | Customers owe you | `receivable` | asset |
| 1400 | Stock | `stock` | asset |
| 1500 | VAT on what you buy | `tax_in` | asset |
| 1600 | Paid ahead | `prepaid` | asset |
| 1700 | Things you own | `fixed` | asset |
| 1790 | Lost value of things you own | `fixed_loss` | asset, negative |
| 2000 | You owe suppliers | `payable` | liability |
| 2010 | Received, not billed yet | `unbilled` | liability |
| 2050 | Company card to pay off | `card` | liability |
| 2100 | VAT on what you sell | `tax_out` | liability |
| 2190 | VAT to pay | `tax_due` | liability |
| 2200 | Paid by customers, not delivered yet | `prepaid_sales` | liability |
| 2210 | Gift cards not used yet | `gift_cards` | liability |
| 2220 | Store credit not used yet | `store_credit` | liability |
| 2300 | You owe staff | `staff` | liability |
| 2400 | Loans | `loan` | liability |
| 3000 | Money put in by the owner | `capital` | equity |
| 3100 | Money taken out by the owner | `drawings` | equity |
| 3200 | Profit of earlier years | `retained` | equity |
| 3900 | Opening balances | `opening` | equity |
| 4000 | Sales | `sales` | income |
| 4010 | Delivery fees | `delivery` | income |
| 4020 | Service charge | `service` | income |
| 4100 | Discounts given | `discounts` | income, negative |
| 4110 | Returns | `returns` | income, negative |
| 4900 | Other income | `other_income` | income |
| 5000 | Cost of what you sold | `cogs` | cost |
| 5010 | Waste | `waste` | cost |
| 5020 | Stock count differences | `stock_diff` | cost |
| 5030 | Supplier price differences | `price_diff` | cost |
| 5100 | Card and gateway fees | `gateway_fee` | cost |
| 5110 | Delivery app commission | `commission` | cost |
| 5040, 5120 | Packaging, couriers | by category | cost |
| 6000 to 6900 | Rent, wages, power and water, phone and internet, fuel, marketing, software, licence, insurance, repairs, bank fees, lost value, interest | by category | cost |
| 6950 | Cash differences and rounding | `cash_diff` | cost |
| 6960 | Exchange differences | `exchange` | cost |

## Posting rules

`net` is the amount without tax as captured. In a shop whose prices include tax, net is the captured line amount less the captured tax. All examples are AED with 5%.

| What happened | Debit | Credit | Example |
|---|---|---|---|
| Online payment before delivery | on the way 105 | not delivered yet 105 | card order of 105 |
| Order delivered, already paid | not delivered yet 105 | sales 100, VAT 5 | the same order |
| Order delivered, not paid | customers owe 105 | sales 100, VAT 5 | cash on delivery, or staff gave a reason |
| Delivery fee and order discount | (as above) | delivery net, discounts as a debit | items 200, discount 20, fee 10: sales 200, discounts 20, delivery 10, VAT 9.50, total 199.50 |
| Till sale | cash 42 or on the way 42 | sales 40, VAT 2 | paid and delivered at once: one entry |
| Till cash rounded | cash 5.00 | the bill 4.95, cash differences 0.05 | tax stays that of 4.95 |
| Rider collects cash | rider cash 105 | customers owe 105 | cash on delivery |
| Rider hands it in | cash 105 | rider cash 105 | |
| Gateway payout | bank 101.95, fees 2.90, VAT on fees 0.15 | on the way 105 | fee only from a payout or statement, never guessed |
| Marketplace order delivered | delivery apps owe 105 | sales 100, VAT 5 | |
| Marketplace payout | bank 79, commission 24.76, VAT 1.24 | delivery apps owe 105 | commission from the statement |
| Refund to card or cash | returns 40, VAT 2 | on the way or cash 42 | delivered order |
| Refund before delivery | not delivered yet 105 | on the way 105 | no sale, so no return |
| Refund to store credit | returns 40, VAT 2 | store credit 42 | |
| Gift card sold | cash 200 | gift cards 200 | not a sale |
| Gift card or store credit used | gift cards 50 | not delivered yet, or the till sale, 50 | |
| Loyalty points turned into credit | discounts 10 | store credit 10 | points have no value until then |
| Goods received | stock 300 | not billed yet 300 | 30 stems at 10 |
| Supplier bill as received | not billed yet 300, VAT 15 | suppliers 315 | |
| Bill differs in price | not billed yet 300, price difference 12, VAT 15.60 | suppliers 327.60 | after a person confirms |
| Supplier paid | suppliers 327.60 | bank 327.60 | recorded, never sent |
| Supplier credit note | suppliers 31.50 | not billed yet or price difference 30, VAT 1.50 | |
| Order delivered | cost of sales 60 | stock 60 | average cost. Until then it is still the shop's stock, on the shelf or not |
| Waste | waste 10 | stock 10 | reason "damaged" |
| Count difference | count differences 10 | stock 10 | or the other way round |
| Deposit invoice paid | bank 105 | not delivered yet 105 | tax on a deposit: see the accountant list |
| Expense | category 100, VAT 5 | bank, cash or staff 105 | |
| Cash into or out of the till | by what it was for | cash | "to the bank" goes to bank |
| Till counted short | cash differences 4.50 | cash 4.50 | |
| Paid ahead | paid ahead 12,000 | bank 12,000 | then rent 1,000 against it each month |
| Lost value | lost value 500 | lost value of things 500 | (32,000 less 2,000) over 60 months |
| Loan paid back | loan 900, interest 100 | bank 1,000 | |
| Exchange difference | exchange 3 | suppliers 3 | bill at 3.67, paid at 3.68 for USD 300 |

The full worked month, with every number done by hand, comes with stage 3 in `docs/plans/books-fixture-month.md`.

**How an entry is made.** See `docs/reference/books.md`. In short: the transaction that changes a paper writes one `bookevent`; a job works out what the books should show for that paper and posts the difference. A nightly pass derives the events that should exist from the sources and adds any that are missing, so a forgotten place in the code becomes a line in a list and not a hole in the books.

**Average cost.** Movements are taken in the order of their id, per shop and item. Receipts add quantity and value; everything else leaves at value divided by quantity. Stock below zero leaves at the last known average and is listed. An item without a known cost is listed and posts nothing for its cost.

**Locks.** An entry dated on or before a lock date goes to the first open day, and says which day it belongs to.

## Lock order for stock and money

Purchase order, then its lines, then bill, then stock rows by ingredient id, then ledger rows, then events. This is the same order as today (`order, customer, stock, ledger, gift card`) with buying in front, because no transaction takes both an order and a purchase order. Every write that takes stock retries on a lock conflict (`retryOnLockConflict`).

## Stages

Each is one pull request, one deploy, one report.

- **0. Plan and small fixes.** Done 2026-12-29. This file, the rule file, a hint on the till's discount, rounding of cash to the smallest coin.
- **1. Buying.** Built 2026-12-29, see `docs/reference/buying.md`. Requests, comparing, prices, agreements, templates, units, suggestions, approval, notes, reversing a receipt, closing short, receiving more, shared costs, bills with file and three-way check, payments with a bank list, supplier score.
- **2. Company sales.** Companies, quotes and the customer's page, invoicing, repeating orders, money owed, price lists, salespeople, the company's own area.
- **3. The books.** Built 2027-01-02, see `docs/reference/books.md`. Accounts, events, posting, opening balances, expenses, spread costs, things you own, loans, labels, locks, nightly check.
- **4. Bank.** Import, matching, rules, payouts.
- **5. Tax and e-invoices.** Return helper, checks, e-invoice file and a fake provider.
- **6. Reports, closing, accountant.** Reports, the money page, closing, the accountant role, exports, the fixture months, speed.

## What can go wrong

| Risk | What we do |
|---|---|
| The books slow down or block a sale | One insert on the open connection, no lookups, no lock on a shared row. Everything else in a job. |
| Something counted twice | A unique key per event; an entry has the event id, unique. |
| Something forgotten | The nightly pass and the comparison with orders, payments and stock. |
| Rounding | Whole numbers of the smallest unit while adding. A leftover never appears silently: an entry that does not balance is not posted. |
| Two people at once | Compare-and-swap on states, unique keys, row locks in one order. |
| A practice shop in the figures | Every pass over all shops says `practiceOfShopId IS NULL`, and `bookevent` refuses a practice shop. Tested. |
| Money unpaid shown as received | A payment event needs `paymentStatus = 'paid'` from the server. Delivered and unpaid is "Customers owe you", with the reason staff gave. |
| Files with private data | Own folders behind staff sign-in (`storage/private-uploads.ts`). |
| Tokens in links | Same handling as the pay page: no analytics, no log, `noindex`. |
| Slow reports | Monthly totals per account and branch, rebuilt from the lines; a test with 50,000 orders. |
| Trusting us as an accountant | Plain wording, a list of open questions, export at any time. |

## What an accountant must confirm

The list grows with each stage.

- the account list and which costs belong where;
- that a sale counts when the order is delivered, and money before that is owed to the customer;
- when tax is due on a deposit and on money paid before delivery (the tax invoice may have to come first);
- how to book cash rounding, and whether cash may be rounded at all;
- the service charge and its tax;
- average cost as the way to value stock, and what to do with stock below zero;
- when unused gift cards and store credit may become income;
- tax on gateway fees and delivery app commission, and who issues the invoice;
- who is the seller on a delivery app order;
- recovering tax without a proper tax invoice, and on which costs it cannot be recovered;
- a supplier bill whose printed tax differs by a few fils from our sum, and which of the two counts;
- reverse charge on goods and services from abroad: we work it out and keep it apart from what is paid;
- sharing freight and customs over the items, and when their bill comes later than the goods;
- a deposit from a company: whether its invoice must be a tax invoice, and which tax it carries when the order mixes rates;
- the wording and fields of company invoices, credit notes and pro formas;
- a credit note that lowers a price after payment;
- commission counted on the amount without tax of orders that are paid in full;
- exchange rates and the day they are taken from;
- straight-line loss of value and the years to use;
- what a gift card switched off unused is (we count it as other income), and when;
- store credit given by hand, and credit for loyalty points: we count both as a discount on the day they are given, without tax;
- a loss of value that takes whole months, the month of buying included;
- that the tax of an order stays as it was saved, and the sale takes a difference of one fils;
- a correction for a locked month: we put it into the first open day;
- which costs of the owner's card or own money belong in the shop's books;
- how long everything must be kept.
