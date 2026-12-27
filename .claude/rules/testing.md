---
paths:
  - "backend/test/**"
  - "backend/src/**/*.spec.ts"
  - "e2e/**"
  - "admin/**/*.test.{ts,tsx}"
  - "storefront/**/*.test.{ts,tsx}"
---
# Testing

- A bug fix starts with a test that fails without it. Prove it by reverting the fix once.
- Backend e2e specs boot the real `AppModule` on a shared MySQL database that is full of old rows locally and empty in CI, with two spec files running at once. Never assume ids are large, small or differ from a per-shop number. Never assert exact global counts, or `not.toContain('<small number>')`.
- Do not change rows other specs own (other connections' sync times, for example).
- Third parties stay silent under `NODE_ENV=test` unless the spec installs a fake: `UdoraHttp.useFetch`, `NoonHttp.useFetch`, `ShopifyHttp.useFetch`, `useAnthropicFetchForTests`, `provider.api.fetchImpl` (Deliveroo). Opt-in switches: `PAYMENT_AUTOTEST_IN_TESTS`, `WHATSAPP_AUTOTEST_IN_TESTS`, `PASSWORD_POLICY_IN_TESTS`, `THROTTLE_IN_TESTS`.
- Outside production every provider call is refused (`backend/src/common/outbound-guard.ts`, `OutboundBlockedError`) unless `ALLOW_OUTBOUND_PROVIDERS` names it, for example `ALLOW_OUTBOUND_PROVIDERS=deliveroo`. Name one only for a deliberate live check: background jobs then use every enabled connection in the local database, leftovers of old specs included. A new provider call goes through `outboundFetch('<provider>')`; `tools/check-outbound-guard.js` checks it.
- `RESEND_API_KEY=test` keeps email local.
- `cross-shop-ids.e2e` calls every staff route that has an id with another shop's row. A new route with an id needs its table named in `TABLES` there.
- A spec that runs as `NODE_ENV=production` needs a strong password and `PASSWORD_BREACH_CHECK=off`.
- The staff bearer-token fallback in `AuthGuard` exists for Jest only.
- CI's database user cannot read `performance_schema`, and a socket address may be `::ffff:127.0.0.1`.
- Specs start with `import 'dotenv/config'`. `PLATFORM_JWT_SECRET` must be in `.env`: it is read at import time.
- Admin tests answer dialogs with `test-helpers/dialogs.ts`. A vitest run fails on a rejection that lands after teardown, so guard late `setState`.

**Playwright (`e2e/README.md`)**
- Needs all three apps running. One worker, because the kanban spec moves the one seeded order.
- Signup is limited to 5 a minute per IP and `seedShop()` waits it out: call `test.setTimeout(150_000)` in a `beforeAll` that seeds. The whole suite is also limited to 20 signups an hour and uses 18: a new spec should share a shop with `seedShopOnce(name)`, which a retry reuses as well. `00-merchant-onboarding` must stay first.
- A confirmation URL ends in 32 hex characters, not a number.
- Test overflow as `documentElement.scrollWidth <= clientWidth`. Judge fixed elements from viewport screenshots, never `fullPage`.
- `theme-settings.spec.ts` checks every theme setting on the real storefront (about four minutes). Its iframe must be held by a page from the admin's own address: Chromium refuses a made-up page that frames localhost.
- Sign in once per spec and share the cookies: the API allows ten logins a minute.
