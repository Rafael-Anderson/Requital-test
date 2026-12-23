import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RIDER_ROUTE_KEY, ROLES_KEY } from '../decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import {
  EXPLICIT_ROLES,
  type TenantContext,
  type UserRole,
} from '../../common/tenant-context';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const targets = [context.getHandler(), context.getClass()];
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: TenantContext }>();
    if (!roles?.length) {
      // No @Roles: open to the four original roles. The newer ones must be
      // named, so a new route is closed to a rider until someone opens it.
      const role = request.user?.role;
      if (
        role &&
        EXPLICIT_ROLES.has(role) &&
        !this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)
      ) {
        throw new ForbiddenException('Your account cannot do this');
      }
      return true;
    }
    if (
      request.user?.canDeliver &&
      this.reflector.getAllAndOverride<boolean>(RIDER_ROUTE_KEY, targets)
    ) {
      return true;
    }
    if (!request.user || !roles.includes(request.user.role)) {
      throw new ForbiddenException(
        `This action requires one of the following roles: ${roles.join(', ')}`,
      );
    }
    return true;
  }
}
