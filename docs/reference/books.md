# The books

Flag `books`, off for every shop. Backend `src/books/`, admin `/money/*`. With the flag off, staff routes answer 404, no menu changes and nothing is written down. A practice shop never has it. Nothing here says that a tax or accounting rule is met: the open questions are in `docs/plans/buying-sales-books.md`.

Every posting rule with its numbers: the table in `docs/plans/buying-sales-books.md`. The month worked out by hand: `docs/plans/books-fixture-month.md`, played through the real routes by `books-month.e2e-spec.ts`.

## How a sale gets there

1. The transaction that changes a paper (order, bill, till shift, expense) calls `noteForBooks(conn, shop, source, id, event)`. That is one look at a primary key for a shop without books, one `INSERT IGNORE` for a shop with them. It never throws, except for a lock conflict that has already ended the transaction.
2. A job (`book-worker.service.ts`, every 20 seconds, and at once after something was typed under Money) takes the events of one shop at a time. The row in `bookwork` makes sure that only one worker posts for a shop.
3. `DOCS` in `paper-docs.ts` says for each kind of paper what the books **should** show for it now. The job posts that, less what is posted already (`bookdoc`). So a repeat, a retry or a second worker finds nothing to do, and a change posts the difference.
4. `book-posting.service.ts` checks in the same transaction that debit equals credit in the smallest unit, and gives the next number of the journal. An entry is never updated or deleted.
5. A problem stays on its event with the reason, is tried again, and shows under "Needs a look". The order or payment never knows.

Every night, and with "Look again", `book-scan.ts` finds papers without an event, and `book-check.service.ts` compares the books with orders, payments, till, riders, suppliers, gift cards, store credit and stock. A shop sees each difference in words.

**Read first, then insert.** The scans never use `INSERT ... SELECT` from orders, stock or shifts: that keeps those rows locked while tills write. The busy evening test found it.

## Amounts

- What was captured on the paper, never today's price, tax or rounding. Lines are whole numbers of the smallest unit inside the code.
- The books have one currency, the shop's. A paper in another one uses the shop's own rate (`bookrate`), else the platform's, frozen for that paper. Without any it waits under "Needs a look".
- A missing cost is never zero. The piece is listed, and the cost is added for all of them once somebody says it.

## Stock

`stockvalue` keeps quantity and worth of each item for the whole shop. Ledger rows are taken in the order of their id. Goods in add worth, everything else leaves at the average of that moment (`stock-value.ts`), rounded once. Freight and customs move to the items that are still there.

## The start

Three steps: first day, what you had, check. The preview counts stock, open orders, gift cards, store credit, suppliers and till from the records of that day; bank, cash, VAT, loans and the owner's money are typed, or pasted as a list. Starting needs the fingerprint of the preview that was seen, and locks the shop's row, so two people start it once. Money that came in before that day is part of the opening balances and never posted again (`baseline` in `DOCS`).

The typed figures can be corrected later under Settings.

## Typed by people

| What | Kept in | What it does |
|---|---|---|
| Cost | `expense` | category, VAT as on the receipt, photo in a private folder, who paid. Owed to staff until paid back |
| Repeating cost | `repeatingcost` | makes a cost that waits for a yes on its day |
| Paid ahead | `spreadcost` | the same part each month, the rest in the last |
| Thing you own | `asset` | straight line, whole months, down to the value at the end. Sold: the difference is income or cost |
| Loan | `loan`, `loanpayment` | only interest is a cost |
| Money moved | `moneymove` | payout with its fee, bank, safe, card, owner, VAT |
| Label | `booklabel`, `booklabellink` | an event or a wedding, with a budget |
| Entry | journal "general" | admins only. Not for accounts that papers fill (cash in tills, rider cash, stock, gift cards, store credit, not billed) |

"Take back" turns what was posted round and leaves the paper crossed out. Each of them has a `clientKey`, so a double press counts once.

## Locks

Two dates: tax, and everything. A change that belongs to a locked day goes into the first open day and says so. An admin locks; only the owner opens again. Both are in the activity log.

## Who

Admins and managers. Starting, accounts, entries, rates, locks and the opening figures are for admins. Cashiers, waiters, kitchen, riders, branch users and viewers have no access. Branch and label are filters on the lines, so a cost without a branch belongs to the whole shop.

"Accountant view" (codes, debit, credit, the pages Accounts and Entries) is a switch per device.

## Known limits

- An order delivered before the start and brought back after it, or cancelled after it, shows a stock difference that one press under "Needs a look" puts right.
- A company invoice in another currency leaves its exchange difference on "Customers owe you".
- "Also owed to you" from the start is one sum, without names.
- Received goods that never get a bill stay under "Received, not billed yet".

## Tests and speed

`books.e2e-spec` (each rule), `books-month` (the three months), `books-edges` (isolation, two at once, practice, locks, photo), `books-speed` (`BOOKS_ORDERS=50000`), `pos-busy-evening` with the books on (`EVENING_BOOKS=0` without). Browser: `e2e/tests/money.spec.ts`. Pictures of every page: `e2e/money-shots.mjs`.
