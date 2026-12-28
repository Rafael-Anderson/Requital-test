import type { TenantContext, UserRole } from '../common/tenant-context';

// Who a Store manager may add, edit or switch off: never an admin (the Owner
// included) and never another manager.
const MANAGER_CAN_MANAGE: ReadonlySet<string> = new Set<UserRole>([
  'branch',
  'order_manager',
  'viewer',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
]);

export const ONE_OUTLET_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'branch',
  'cashier',
  'waiter',
  'kitchen',
]);

// Can log in with a phone alone. Every other role needs an email.
export const PHONE_ONLY_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'cashier',
  'waiter',
  'kitchen',
  'rider',
]);

// Exist only for a shop that uses the point of sale.
export const POS_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'waiter',
  'kitchen',
]);

export function canAssignRole(ctx: TenantContext, role: string): boolean {
  if (ctx.role === 'admin') return true;
  return ctx.role === 'manager' && MANAGER_CAN_MANAGE.has(role);
}

// The Owner is nobody else's to change; a person's own account goes through
// their own pages (and a short list of fields in StaffAccountsService.update).
export function canManageAccount(
  ctx: TenantContext,
  target: { id: number; role: string; isOwner: number | boolean | null },
): boolean {
  if (target.id === ctx.userId || target.isOwner) return false;
  return canAssignRole(ctx, target.role);
}
