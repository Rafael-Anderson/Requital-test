---
paths:
  - "backend/src/{auth,customer-auth,customer-account,platform-auth,platform-admin,two-factor,branch-roles}/**"
  - "backend/src/common/{cookies,csrf,trust-proxy,permissions,outlet-scope,tenant-context}*.ts"
  - "backend/src/app.module.ts"
  - "backend/test/helpers/role-routes.ts"
  - "admin/components/team/**"
  - "admin/lib/{access,api,auth-context,platform-api,platform-auth-context,impersonation}.{ts,tsx}"
---
# Auth, sessions and roles

Background: `docs/reference/auth-and-platform-admin.md`, `docs/reference/staff-accounts.md`.

**Tiers.** Staff, customer and platform admin each have their own JWT secret and cookie names. Never add a fallback that lets one tier's token through another's guard, and never support two auth shapes in production.

**Cookies.** httpOnly, `SameSite=Strict`. `__Host-` names need `Path=/`, or the browser drops them silently. Customer cookies are `__Host-req-customer-{at,rt,csrf}-<slug>` at `Path=/`, because the browser calls `/api/public/...` through the storefront proxy. Access cookies carry `maxAge`.

**CSRF is required on top of SameSite**: any merchant can host HTML on a same-site `{shop}.requital.io`. The token travels in the `X-CSRF-Token` response header and lives in memory, never in storage. Matching uses `req.originalUrl` (`req.path` is `/` under `forRoutes('*')`). `customerSlugFromUrl` is the only slug extractor, shared by the middleware and `CustomerAuthGuard`. Only pre-session routes are exempt.

**Roles.** `admin` (one is the protected Owner), `manager`, `branch` (one outlet), `order_manager` (orders, shop-wide), `viewer` (read-only), `cashier` (one outlet), `rider`. `manager`, `cashier` and `rider` are refused on every route that does not name them; a rider gets in only through `@RiderRoute()` or `@AnyStaff()`. Opening a route to one of them means editing the pinned lists in `backend/test/helpers/role-routes.ts` on purpose. `admin/lib/access.ts` maps roles to pages; add every new page there. A branch role only narrows, by intersection. Call `BranchRolesService.assertPermission` against the fetched row's own outlet. A list with a resolved outlet checks it too; only an unresolved outlet skips.

**Staff sessions.** A session is a refresh-token family; `AuthGuard` checks it is alive on every request, so a revoke is immediate. While 2FA enrolment is required, only `@AllowPendingMfa` routes work. An impersonation token cannot refresh, revoke sessions or change 2FA. Never `SELECT` token or hash columns into a response.

**Platform admin.** Not `user` rows; created only by CLI. `PlatformAdminGuard` answers 404 to every failure, so use `@Public()` with `@UseGuards(PlatformAdminGuard)`. The audit row commits with the action. A session is a `platformadminsession` row, checked on every request: 12 hours, or 30 days (14 unused) on a device trusted at the 2FA step. `@RequiresFreshCode()` marks the dangerous actions; they need a code entered in the last ten minutes on that session, whatever the device. Put it on any new action that locks a shop out, enters a shop, changes 2FA, a switch or a price.

**CORS.** `common/cors.ts`: cookies are allowed for the admin's own addresses only. Shop pages get `/public/*` and `/uploads/*` without credentials. Never widen it to `*.requital.io`.

**Customers**
- Registering never touches the guest record with that phone. Earlier orders join an account only through `OrderClaimService`, one proof at a time (tracking code plus the same phone, or a link to the email on the order opened in the same session). Orders on another account never move.
- Several accounts may share a phone or an unconfirmed email; the password decides which one a login opens. A signed-in checkout belongs to the account.
- Checkout never edits a matched customer row: matching is by phone alone, and overwriting the email was an account takeover.
- Password reset mails `verifiedEmail` only; `CustomerEmailVerificationService.confirm` is its only writer. Verified, unverified and unknown addresses answer alike.
- Deleting an account anonymises the row. Clearing `passwordHash` is what ends its sessions.

**Login.** Email or phone. Check the password before revealing anything, including which shops a phone belongs to. An admin's password reset goes by email only, never as a link another admin could open.

**Passwords and email.** `common/password-policy` runs wherever a password is chosen, never at login, and fails open if the breach API is down. `@RequiresVerifiedEmail` gates a few actions (publish, password change, gateways, invites, custom domain) and never login.

**Client IP.** Read `req.ip` only. It is right because `TRUST_PROXY=loopback` is set in production and ports 3000 and 3002 are closed to the outside.
