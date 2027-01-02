# CLAUDE.md

Requital is a multi-tenant "shop manager" SaaS (Salla/Zid style) for UAE and Gulf florists and gift shops. Real merchants run on it, so a mistake costs someone money or leaks their customers' data.

Three independent apps share nothing but the HTTP boundary. There is no shared package: a rule needed in two apps is mirrored by hand, so change both copies.

- `backend/`: NestJS + MySQL through raw `mysql2` (no ORM). The single source of truth.
- `admin/`: Next.js merchant panel, plus `/platform/*` for Requital staff.
- `storefront/`: Next.js shop front, one tree at `app/[shop]/...`. `proxy.ts` maps subdomains and custom domains onto it. It also serves the requital.io landing page.
- `mobile/`: the iPhone and Android app (Capacitor). A shell around the live admin, so an admin deploy reaches phones at once.
- `e2e/`: Playwright across all three. `tools/`: guardrails, CI and deploy scripts. `deploy/`: Caddy and cron config.

## House rules

- Never write to a live merchant's data. Test on `testadmin` (shop 1) or fixtures. Never print secrets.
- Tests never call a real third-party API. Fake the HTTP.
- Work on a branch from `origin/main` and open a PR; direct pushes to `main` are blocked. Merge only when the prompt says so and all five required checks are green on the PR head, then prove it with `git merge-base --is-ancestor`. Never use `--admin`. Never rename a CI job: branch protection and the deploy gate match the names.
- Deploy only when the prompt authorises it. One authorisation covers one deploy. Order: main's CI green, dry-run, deploy, then the standard checks (`docs/runbook.md`). If a gate fails, stop and report the exact output.
- Creating any user, credential or token in production needs the owner's explicit approval, every time.
- Sub-agents: only the Haiku `scout` (searches, long reads) and `runner` (tests, builds, lint, screenshots), one at a time. Never for edits, design, reviews, root-cause analysis, merges, deploys, production or secrets. If one reports a failure, re-run that command yourself and read the raw output.
- Plugins stay off unless the prompt names one.
- A cloud container can vanish: push the branch before the first file, then commit and push after every step and at least every 30 minutes ("WIP" is fine), and keep the progress file in `docs/plans/` current.
- Say what you verified and what you did not.

## Rules that cause real damage when broken

**Tenant and outlet isolation**
- Every query on a tenant table is scoped by `shopId`. `shopId` and `outletId` come from the authenticated user (`@CurrentUser()`, re-read from the DB on every request), never from a token claim or the request body.
- Route outlet-scoped reads and writes through `resolveOutletFilter(ctx, requested)`. A `branch` user is pinned to one outlet. Never build `{ id, ...(branch && { id: ctx.outletId }) }`: it silently swaps the requested outlet for the user's own. Compare and reject.
- A write that takes an `outletId`, or any other foreign id, first proves it belongs to `ctx.shopId`. Another shop's id answers the same 404 as a missing one.
- After touching such a path run `npm run test:e2e -- security-outlet-isolation`.

**Transactions and concurrency**
- Nothing inside a `db.transaction(async (conn) => ...)` callback may use the pool (`this.db.*`, or a service that does). It holds one connection while asking for another, and under load the whole API hangs. Use `conn`, or read before the transaction. Never hold a transaction open across a network call.
- Status changes and one-time effects are compare-and-swap: one `UPDATE ... WHERE status = <expected>`, then check `affectedRows`. Never read, decide, then write.
- Idempotency comes from a unique key that is allowed to fail, not from find-then-create.

**Money**
- Amounts are exact decimals in the row's own captured currency. Round once per stored column with `roundMoney(value, currency)`. KWD, BHD and OMR have three decimals: never hardcode `* 100` or two decimals.
- Never sum across currencies. Never reprice or re-tax history from today's settings.
- The server computes every price, discount, tax and fee. Client figures are display only.
- NULL means unknown, never zero. Do not backfill a guess.

**Stock**
- Stock lives in `outletingredientstock`, keyed by outlet and ingredient; a plain product has a hidden "shadow" ingredient. Every change writes a `stockmovement` row in the same transaction, so the ledger always sums to the stock.
- Cancel, return and edit-down release what `orderstockconsumption` says the order holds, not what today's recipe says.

**Schema**
- Migrations are additive, hand-written SQL, applied in folder-name order. Never edit one that has been applied. Check `docs/runbook.md` before any destructive database work.

**Privacy and secrets**
- Credentials are encrypted at rest, write-only in the API, and never appear in a log, job payload, audit row or error.
- Public responses are explicit allowlists, never a spread row: no costs, suppliers or internal columns.
- A token in a URL (order, pay, driver, survey) must never reach analytics or a log.

## Conventions everywhere

- No em dashes in user-facing copy. No browser `alert`, `confirm` or `prompt`.
- No invented reviews, ratings, statistics, offers or delivery promises in templates, seeds, defaults or marketing copy.
- Arabic text ships only after a native speaker has reviewed it.
- Layout uses logical properties (`ms-`, `pe-`, `text-start`), never left or right.
- This is Next 16: read `node_modules/next/dist/docs/` before relying on an API. `params` and `searchParams` are Promises, and middleware is `proxy.ts`.

## Commands

```bash
# backend/ (start it first: no app pins a port, and it expects 3000)
npm run start:dev
npm run build                      # if dist/main.js is missing after a "good" build: rm -rf dist, rebuild
npm run test -- <name>             # unit, *.spec.ts
npm run test:e2e -- <name>         # real AppModule and a real MySQL database
npm run db:migrate
npm run db:seed                    # dev login admin@test-shop.com / dev-password-123

# admin/ and storefront/ (next free ports: 3001, 3002)
npm run dev                        # dev:clean wipes .next first: use it before trusting a visual check
npm run build
npm run test -- <name>             # vitest

# repo root
node tools/check-lint-baseline.js <backend|admin|storefront>
```

- Backend `npm run lint` is `eslint --fix` and rewrites unrelated files. Use the baseline check instead; it writes nothing. A new finding gets fixed. Raise a `lint-baseline.txt` only for an accepted pattern, and say why in the PR. Trust CI's count over a local one.
- The `tools/check-*.js` guardrails run in CI. Each explains itself in its header; an allowlist entry needs a reason.
- Env vars are listed in `backend/.env.example`. Percent-encode special characters in `DATABASE_URL`'s password.

## Where the rest lives

Area rules in `.claude/rules/` load by themselves when you read a matching file. Open the relevant one first when planning, or when editing only through shell commands.

| Rule file | Covers |
|---|---|
| `backend.md` | Database layer, modules, jobs, email, errors |
| `migrations.md` | Writing a migration |
| `testing.md` | Test seams, shared-database traps, Playwright |
| `auth.md` | Sessions, cookies, CSRF, 2FA, roles, platform admin |
| `orders-money-stock.md` | Pricing, tax, discounts, invoices, returns, stock |
| `pos.md` | The till: bills, steps, payments, receipts |
| `payments.md` | Gateways, webhooks, reconciliation, custom orders |
| `books.md` | Buying, company sales, the books, bank, tax returns |
| `delivery.md` | Zones, regions, Slider, drivers |
| `channels.md` | Deliveroo, Talabat, noon, Shopify, Udora |
| `customers-marketing.md` | CRM, consent, store credit, campaigns, pixels, reviews |
| `catalog.md` | Products, collections, metafields, imports, merchant feed |
| `platform.md` | Feature flags, platform keys, billing, AI scan |
| `domains-urls.md` | Custom domains, `proxy.ts`, redirects, sitemaps |
| `admin-ui.md`, `storefront.md`, `theming.md`, `landing.md` | The front ends |
| `mobile-app.md` | The phone app, its secure sign-in, its builds |
| `ci-deploy.md` | CI scope, deploy tooling, VPS |

- `docs/open-follow-ups.md`: known gaps, blockers and owner decisions. Check it before calling something a new bug.
- `docs/reference/`: how each feature works and why, in depth. `docs/integrations/`: marketplaces and Shopify.
- `docs/runbook.md`: deploy, backup and restore, rollback, triage. `docs/incident-response.md`: incidents.
- `docs/plans/`, `docs/investigations/`, `docs/landing/`: designs and findings. `docs/audit-2026-08.md`: the last full audit.
- `BUILD_BRIEF.md` names `REQUITAL_SRS.md` as the spec, but that file is not in the repo. Ask rather than guess.

Skills in `.claude/skills/`: `frontend-design` for UI work, `apple-design` and `review-animations` for motion, `handoff` only when asked. They work inside these rules, not against them.

Keep this file under 200 lines and 20 KB (CI checks). A rule belongs here only if breaking it does real damage and the code does not show it; otherwise use a rule file or `docs/`.
