---
paths:
  - "backend/src/**/*.ts"
  - "backend/scripts/**/*.ts"
---
# Backend

Module-by-module notes: `docs/reference/backend-modules.md`.

**Database (`src/database/`)**
- `DatabaseService`: `.query` (SELECT), `.execute` (writes), `.transaction(async (conn) => ...)`. Row types in `src/db/types.ts` are hand-written; update them with the migration.
- Helpers: `upsert()`, `isDuplicateKeyError` / `isLockConflict` (1062, 1213, 1205), `trimDecimal()` for `DECIMAL(65,30)` columns at the response boundary.
- Real `JSON` and `TINYINT(1)` columns arrive parsed. A `LONGTEXT` with a `json_valid` check does not (`job.payload` is one): it needs its own `JSON.parse`.
- Lists load relations in batches (parallel `WHERE ... IN`, then a `Map`). Follow `ProductReadService.loadProductsWithRelations`.
- Set timestamps from the JS clock; the DB clock and timezone can differ.
- Wrap both branches of a counter upsert in `LAST_INSERT_ID(...)`, or the pooled connection returns an unrelated id.
- Many-to-many tables use a composite primary key.
- `order` is read with `SELECT *` in many places, so a new private column leaks unless it is stripped. `stripAttribution` is the existing filter.

**Requests**
- Every route is protected by default. `@Public()` opts out, `@Roles()` narrows. The global `ValidationPipe` answers 400 to unknown fields, so deploy the backend before a frontend that sends a new one.
- A type-only import used in a decorated class member needs `import type`.
- `throw new HttpException('text', status)` sends a bare JSON string and the admin loses the message. Use a built-in subclass or pass `{ statusCode, message }`.
- `main.ts` does not run under Jest. Wire middleware, filters and guards in `AppModule`.
- Each throttler in `ThrottlerModule.forRoot` applies to every route. Scope one with its own `skipIf`, which replaces the shared one, so repeat the test-environment skip in it. Storage is in memory: per process.
- Parse a URL for a security decision in one place only.
- `ProductsService` is a facade; the code is in `products/product-*.service.ts`.

**Side effects**
- Email goes through `sendEmail()` and never throws. Background work goes through `JobsService.enqueue`, with `{ tx }` when it must commit with the change and `{ sensitive: true }` when the body holds a token or code. Do not put a raw token in an idempotency key. The worker drops the text of every message once it is sent, and of a sensitive one also when it fails for good; `GET /jobs/failed` is an allowlist.
- Cron work runs under `SchedulerService.runLocked` and skips itself under `NODE_ENV=test`.
- `AuditLogService.log` swallows its own errors. `PlatformAuditLogService` does not, on purpose: no audit row, no action.
- Reading a customer's personal data in a new detail view or export must write a `customerdataaccess` row.
- No outbound fetch of a user-supplied URL except through `common/safe-fetch.ts`.
- `readTable` (`common/xlsx-reader.ts`) returns shared strings by reference: keep the cell and total text caps.
- Log with `createLogger`, never `console`.
