# Stage 3, the books: progress

Branch `feat/books`. A new container continues from here without asking. Helpers: `tools/local-stack.sh` (database, servers), `tools/live-compare/` (six live shops, read-only), `e2e/playwright.local.config.ts` (screenshots).

## Done
- Stage 2 is live (deploy run 53292085407) and reported. Do not report it again.
- Lost code put back from the session log into `backend/src/books/`, and the links in orders, payments, till, buying and company money. Raw pieces: `docs/plans/books-recovery/` (delete before the PR).
- `docs/plans/books-fixture-month.md`: every number worked out by hand, before the posting code.
- Migration `20270225100000_books`.

## Next, in this order (push after each)
1. Files that were not in the log: `book-core.service.ts`, `book-view.service.ts`, `costs.service.ts`, `ledger.service.ts`, `books.module.ts`; the head and middle of `paper-docs.ts`; the rest of `book-start.service.ts`; the head of `book-check.service.ts`; decorators in `books.dto.ts`.
2. Flag `books` in `feature-keys.ts`, module in `app.module.ts`, `expenses` folder in `storage/private-uploads.ts`, noon orders, loyalty credit.
3. Tests: `books.e2e-spec.ts` (each rule), `books-month.e2e-spec.ts` (fixture months), unit tests, isolation, roles, two at once, retries, locks, practice shop, speed.
4. The four hard cases: two tills with the same credit at once, a card refund that waits, a gift card sold online and used at the till, practice shops kept out.
5. Busy evening test, times before and after.
6. Screens (Money area), phone, tablet, desktop. Arabic review texts.
7. Docs, PR, merge, dry-run, deploy, compare six shops (`before` pictures first), Stage 3 report. Then stop.

## Decisions
- Posting by difference: each paper says what the books should show; the job posts what is missing. A repeat finds nothing to do.
- A paper that can begin before the books and go on after (order, company, till shift, shared purchase costs) has `baseline: true`: what was so before the start is in the opening balances. One-time papers must not have it, or they cancel themselves.
- Extra accounts: 1005 cash in the shop, 1290 money to sort, 2050 company card.
- A count difference upwards counts at average cost, not at the cost on the product.
- `moneymove.amount` is what arrived; a payout clears amount + fee + tax on the fee.
- A card refund that waits is owed to the customer under "Paid, not delivered yet".
- Tills do not sell gift cards; they are sold online and used at the till.
- An online total can differ by a fils from price plus tax. The saved total and tax count, the sale takes the fils.

## Mistakes already solved
- Test shops have prices with tax inside by default: set `taxInclusive = 0`, and `taxOnDelivery = 1` for tax on delivery.
- Five wrong expectations of the first round: till opening, short till, waiting refund, status of the shared-cost route (200), storefront gift card order (400, still to find out why).
- A controller or service must never have a method called `then`: Nest awaits it and the app never starts.
- jest cannot do `await import()`.
