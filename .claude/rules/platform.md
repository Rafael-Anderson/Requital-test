---
paths:
  - "backend/src/{features,platform-config,billing,jobs,storage,customer-data-access,integrations}/**"
  - "backend/src/platform-admin/**"
  - "backend/src/platform-health/**"
  - "tools/outside-check*.mjs"
  - "backend/src/common/{credential-sanitize,crypto,sanitize-env-at-boot}*"
  - "admin/app/platform/**"
---
# Platform: flags, keys, billing, jobs

Background: `docs/reference/platform.md`, `docs/reference/billing.md`.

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

**Billing** (`docs/reference/billing.md`).
- Order creation never touches billing tables. A missing subscription, or `source = 'legacy'`, is free for good: never charge, limit, remind or suspend it.
- Only `BillingLifecycleService.apply` writes `shopsubscription`. A Stripe message is a hint: read the truth from Stripe, never from the event.
- Ask `BillingAccessService` before anything a shop sees or Stripe hears. No price in code, and none in the phone app.
- Its keys are `BILLING_STRIPE_*`, never the shops' payment keys.

**Uploads** (`storage/private-uploads.ts`). Every kind of file is either for shoppers or for staff, and is listed there. A folder in neither list stays closed. Staff files keep their `/uploads/...` address and open with a staff sign-in and the right role.

**Jobs.** A sensitive job is scrubbed when it completes or dies. `GET /jobs/failed` must never show a live link.

**Privacy.** `customerdataaccess` records who opened what, never the data.

**Health** (`platform-health/`, docs/runbook.md "Knowing when something breaks"). A new part is one `PartCheck` in `health-checks.ts`; `digest` and `notify` do the rest. Never send these emails through the job queue. The outside check's log is public: page names and results only.

**Ready to sell** (`ready-to-sell/`, Platform admin). Per shop, what stops a real order today. Read-only: it never places an order, calls a shop's gateway or writes. A finding carries a link to the owner's own screen. Results stay on the page: never in a log, an email or a workflow.

**Naming a shop.** Two shops can have the same name. Platform screens use `components/platform/ShopName.tsx` (name and web address) and `ShopPicker`, never the name or the id alone.
