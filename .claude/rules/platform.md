---
paths:
  - "backend/src/{features,platform-config,billing,jobs,storage,customer-data-access,integrations}/**"
  - "backend/src/platform-admin/**"
  - "backend/src/common/{credential-sanitize,crypto,sanitize-env-at-boot}*"
  - "admin/app/platform/**"
---
# Platform: flags, keys, billing, jobs

Background: `docs/reference/platform.md`, `docs/plans/phase3-billing.md`.

**Feature flags**
- Read through `FeaturesService` only; a direct read of the shop column ignores the platform override. Order: override, then plan entitlement and shop preference, then default.
- Overrides are written by Requital staff, with the audit row in the same transaction.
- A new key ships with its consumer and `planfeature` rows. Money, tax and policy settings are not flags.
- Never mark `auto_deduct_ingredient_stock` unentitled on a plan: stock would stop moving.

**Platform keys**
- Read a managed key with `platformEnv('NAME')` (platform setting, else `.env`), at call time. Never cache it on an instance or module.
- Keys whose change could send tokens to another host, and all JWT, CSRF, DB and encryption secrets, stay server-only.
- No route returns a value. Saving needs a fresh 2FA code; a wrong code is a 400, since a 401 would sign the admin out.

**Credentials.** Clean pasted values with `common/credential-sanitize.ts` on save and again on use: invisible characters from Meta broke every send once.

**Billing.** Order creation never touches billing tables. A missing subscription counts as entitled. No prices, trials or enforcement exist.

**Jobs.** A sensitive job is scrubbed when it completes or dies. `GET /jobs/failed` must never show a live link.

**Privacy.** `customerdataaccess` records who opened what, never the data.
