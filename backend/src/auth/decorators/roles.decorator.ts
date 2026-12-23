import { SetMetadata, applyDecorators } from '@nestjs/common';
import { ALL_STAFF_ROLES, type UserRole } from '../../common/tenant-context';

export const ROLES_KEY = 'roles';
export const RIDER_ROUTE_KEY = 'riderRoute';

// Restricts a route to the given roles. Absence of this decorator means no
// role restriction for the four original roles, just the ordinary shop/outlet
// scoping every route already gets from AuthGuard. 'manager', 'cashier' and
// 'rider' are refused unless a route names them (see RolesGuard).
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

// Every signed-in account, riders included: only for a person's own account
// (me, password, two-factor, own sessions).
export const AnyStaff = () => Roles(...ALL_STAFF_ROLES);

// The rider interface: the rider role, and any staff member who can also
// deliver. The service still resolves the caller's own driver record.
export const RiderRoute = () =>
  applyDecorators(SetMetadata(RIDER_ROUTE_KEY, true), Roles('rider'));
