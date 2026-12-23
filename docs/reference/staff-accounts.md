# Staff accounts, roles and riders

One table (`user`), one login page, one kind of session. The role decides what a person may do and which interface opens. A rider is staff with the role `rider`, not a separate tier.

## Roles

| Role | Where | In short |
|---|---|---|
| Owner | whole shop | An admin with `isOwner = 1`. One per shop. Nobody else can demote, switch off, reset or delete it. Handed over only by the Owner, with their password, to another admin |
| `admin` | whole shop | Everything |
| `manager` (Store manager) | whole shop | Day to day: orders, refunds, products, stock, discounts, customers, reports, delivery and pickup settings, outlets (edit), team (not admins or managers). No billing, payment or integration keys, domain, money and tax, design, security policy |
| `branch` | one branch | Orders, stock, purchasing, runs and drivers of that branch |
| `order_manager` | whole shop | Orders and draft orders |
| `viewer` | whole shop | Reads |
| `cashier` | one branch | Orders, status, cash, payment links, draft orders at catalogue prices, Slider booking. Cancels unpaid orders only. Never sees costs or suppliers |
| `rider` | their branches | Routes marked `@RiderRoute()` and their own account |

`branch` roles can be narrowed further with branch-role bundles (admin only).

## How it is enforced

- `RolesGuard` treats `manager`, `cashier` and `rider` as **explicit roles**: a route with no role list, or one that does not name them, refuses them. The four older roles keep the old rule (no `@Roles` means any staff), so nobody lost or gained access when the new ones arrived.
- `@AnyStaff()` marks the few own-account routes everyone needs (`/auth/me`, sessions, 2FA, password). `@RiderRoute()` marks the rider's routes; it also admits staff with `canDeliver`.
- `backend/test/staff-role-routes.e2e-spec.ts` walks every route the app registers, as each new role. The lists it compares with are pinned in `test/helpers/role-routes.ts`. A new route a rider can reach fails the build until someone adds it there on purpose.
- `HideCostsInterceptor` removes cost and supplier fields from every response to a cashier.
- `cashier` is pinned to `outletId` through `resolveOutletFilter`, exactly like `branch`.
- `admin/lib/access.ts` is the one map of role to page. The route guard, home tiles, tabs and the settings menu all read it. A page that is not listed is admin only. It decides only what is shown.

## Logging in

- By email or phone. Phones are normalised with the shop's country. `UNIQUE(shopId, phone)`: one phone can have an account at several shops.
- With several shops the password is checked first. Only shops whose account accepts it are listed, and the person picks one. An unknown login, a wrong password and an account without a password answer the same.
- A switched-off account is told so only after the right password.
- `rider` and `cashier` may have no email. Everyone else needs one.

## Invites and resets

- `staff_invite`: emailed, single use, also proves the address. `staff_invite_link`: handed over by the shop (copy or WhatsApp), single use, proves nothing about an email. A new link replaces the old one.
- A password reset can be emailed or handed over as a link. **An admin's reset goes by email only**, so one admin cannot take over another. Changing the password ends every session.
- `invitePending` is true until a password is set.

## Switching off, signing out

`disabledAt` ends every session at once (`AuthGuard` re-reads the user on each request) and kills open run links. "Sign out everywhere" revokes the sessions and leaves the account on. Both, and every other change to an account, write a `staff.*` audit row.

## Riders and drivers

- `driver.userId` links the existing driver record to a login. Runs, photos and cash stay on the driver. Inviting an existing driver sets the link; a driver without an account keeps working through run links.
- `driveroutlet` holds every branch; `driver.outletId` stays the first one. `driverregion` and `driverzone` hold the areas. No area rows means every area.
- A linked driver's name, phone and state are edited on Settings > Team and roles, not on the drivers page.
- `canDeliver` gives any other role the same driver record and the "My deliveries" screen.
- The feature flag is `rider_accounts`: off by default, on for `testadmin`. It gates creating riders and "Can also deliver", nothing else about staff.
