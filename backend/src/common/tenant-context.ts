// 'order_manager': shop-wide (not outlet-pinned, unlike 'branch') access to
// the Orders/Draft Orders domain only — no pricing, catalog, or settings
// access. 'viewer': shop-wide read-only — reports, orders, customers, but
// no mutation of anything. Both are additive on top of the original
// admin/branch split; 'branch' keeps its existing outlet-pinned semantics
// unchanged (see resolveOutletFilter) rather than being folded into these.
//
// 'manager': shop-wide, everything day to day; no billing, keys, domain or admin
// accounts. 'cashier': one outlet, orders only. 'rider': delivers; reaches only
// routes made for riders. 'waiter': one outlet, the tables and their bills only (point of
// sale). 'kitchen': one outlet, the kitchen screen only. These five are deny-by-default (RolesGuard): a route
// that does not name them refuses them, even when it has no @Roles at all.
export type UserRole =
  | 'admin'
  | 'manager'
  | 'branch'
  | 'order_manager'
  | 'viewer'
  | 'cashier'
  | 'waiter'
  | 'kitchen'
  | 'rider';

export const ALL_STAFF_ROLES: readonly UserRole[] = [
  'admin',
  'manager',
  'branch',
  'order_manager',
  'viewer',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
];

export const EXPLICIT_ROLES: ReadonlySet<UserRole> = new Set<UserRole>([
  'manager',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
]);

// Resolved by AuthGuard from the authenticated request (re-read from the DB
// on every request, not trusted off the JWT payload — see auth.guard.ts) and
// handed to controllers via @CurrentUser(). Every tenant-scoped query must
// be built from this, never a client-supplied shopId/outletId: `role` and
// `outletId` are what the branch-user outlet-override rule is enforced
// against in each module's service (branch users always get forced to their
// own outletId regardless of what a request asks for).
export interface TenantContext {
  userId: number;
  shopId: number;
  role: UserRole;
  outletId: number | null; // set for the one-outlet roles (branch, cashier, waiter, kitchen), else null
  // The shop's one protected Owner (an admin nobody else can demote or remove).
  isOwner?: boolean;
  // Staff who also deliver: they keep their role and may use the rider routes.
  canDeliver?: boolean;
  // Set only on a token AuthService.issueImpersonationTokenForShop issued
  // (read off the JWT's own `imp` claim by AuthGuard, not re-derived from
  // the DB) — the platform admin id currently impersonating this session.
  // Undefined for every normal merchant session.
  impersonatedByPlatformAdminId?: number;
  // The caller's session (refresh-token family) id, from the access token's
  // `sid` claim, verified live by AuthGuard. Absent on an impersonation token,
  // which has no refresh row and therefore no session.
  sessionId?: string;
  // Set ONLY by DriverAppService, on a context it builds itself from a
  // verified delivery-run link (never from a request). It marks the actor as a
  // delivery-run DRIVER: not a staff user (userId is 0, no such row, so any code
  // that tried to use it as an FK would fail loudly rather than mis-attribute).
  // AuditLogService.logCtx attributes the entry to "driver <name>" and
  // OrdersService.collectCash records the driver instead of a user.
  driver?: { id: number; name: string };
  // The user's display name at the time of the request, from the same per-request
  // user re-read AuthGuard already does. AuditLogService.logCtx snapshots it into
  // auditlog.actorLabel so history survives a later rename.
  userName?: string;
  // Set ONLY on a context the server builds itself for a system action (a payment
  // gateway webhook, a courier webhook). AuditLogService.logCtx then records this
  // label and NO user: the action was not personally done by the borrowed admin.
  systemActorLabel?: string;
}
