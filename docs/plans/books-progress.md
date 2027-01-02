# Stage 3, the books: progress

Branch `feat/books`. A new container continues from here without asking. Helpers: `tools/local-stack.sh` (database, servers), `tools/live-compare/` (six live shops, read-only), `e2e/playwright.local.config.ts` (screenshots).

## Done
- Stage 2 is live (deploy run 53292085407) and reported. Do not report it again.
- Backend of the books with all tests: `books`, `books-month`, `books-edges`, `books-speed`, `books.spec`, `pos-busy-evening` with the books on.
- All Money screens, looked at on phone, tablet, desktop, light and dark. `e2e/tests/money.spec.ts`, phone rules in `phone-pages.spec.ts` with `e2e/books-seed.ts`.
- `docs/reference/books.md`, plan and accountant list.

## Next
Stage 3 is live (PR 447, deploy run 53305389415, `books` off for every shop) and reported. Do not report it again. STOP: the owner tests Stages 1 to 3 on testadmin first. Stage 4 (bank) starts only when the owner says so, on a new branch from `origin/main`.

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
- Busy evening: a deadlock from `INSERT ... SELECT` on the stock ledger. Read first, then insert.
- 50,000 orders: the history of each order was read without an index. `AuditLog_shopId_entity_idx` is in the migration.
- A refresh token used twice ends the session: picture scripts carry the cookies on, two tabs at most.
- Four jest runs at once are twelve workers on four processors. Use one run with `--maxWorkers=4`.
