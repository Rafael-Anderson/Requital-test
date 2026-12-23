---
paths:
  - "backend/prisma/migrations/**"
  - "backend/src/db/types.ts"
  - "backend/scripts/migrate.ts"
---
# Migrations

- A folder `YYYYMMDDHHMMSS_name/migration.sql` of plain MySQL DDL. `npm run db:migrate` applies unrecorded folders in name order and records them in `_migrations`. (The `prisma` path is historical; Prisma is gone.)
- Folder order is the only ordering. A migration that needs a table from a later folder passes on your long-lived database and fails on CI's clean one: treat a CI migration failure as this first.
- Never edit an applied migration. To move SQL, empty the old folder to a no-op and add a new one.
- Additive only. For a new required column: nullable, backfill, `NOT NULL`, then key or index. If the old value was never recorded, leave NULL and say so.
- Lowercase singular table names. Production and CI are case-sensitive. A conditional rename compares with `BINARY table_name = '...'`.
- Use real `JSON` columns, not `LONGTEXT` plus a check. Clear invalid values before converting one.
- `KEY` is reserved: this repo uses `featureKey`, `fieldKey`.
- A new feature flag needs `planfeature` rows in the same migration.
- Never switch a new flag on in a release, not even for the test shop: no `shopfeatureoverride` write and no default that is on. The deploy stops at step 9 half done. Switch it on from Platform admin after the deploy.
- Text compared as an identifier wants `utf8mb4_bin`; the default collation matches different-looking strings.
- Update `src/db/types.ts` and add a row to the rollback table in `docs/runbook.md`.
