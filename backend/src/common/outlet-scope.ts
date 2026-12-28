import { ForbiddenException } from '@nestjs/common';
import type { TenantContext } from './tenant-context';

// Roles that work at exactly one outlet, their own.
export function isOutletPinned(ctx: Pick<TenantContext, 'role'>): boolean {
  return ['branch', 'cashier', 'waiter', 'kitchen'].includes(ctx.role);
}

// The branch-user outlet-override rule, shared by every outlet-scoped
// module (orders, dashboard, products/stock): a branch user is always
// forced onto their own outlet regardless of what a request asks for — an
// admin gets every outlet by default (`undefined` = no filter), or one
// specific outlet if they ask for it via `requestedOutletId`.
export function resolveOutletFilter(
  ctx: TenantContext,
  requestedOutletId?: number,
): number | undefined {
  // A rider works through the rider routes, which scope by driver. Reaching a
  // staff query as a rider is a bug: refuse rather than return shop-wide data.
  if (ctx.role === 'rider') throw new ForbiddenException('Not available');
  if (isOutletPinned(ctx)) return ctx.outletId!;
  return requestedOutletId;
}
