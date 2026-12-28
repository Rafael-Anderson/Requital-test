import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';
import type { TenantContext } from './tenant-context';

const COST_FIELDS = new Set([
  'costPrice',
  'costPerUnit',
  'unitCost',
  'supplier',
  'supplierId',
]);

export function withoutCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (
    value === null ||
    typeof value !== 'object' ||
    value instanceof Date ||
    value instanceof StreamableFile ||
    Buffer.isBuffer(value)
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !COST_FIELDS.has(key))
      .map(([key, v]) => [key, withoutCosts(v)]),
  );
}

// A cashier sells at the shop's prices and never sees what things cost it. Done
// once here, for every response, so a new route cannot forget it.
@Injectable()
export class HideCostsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: TenantContext }>();
    return ['cashier', 'waiter', 'kitchen'].includes(req.user?.role ?? '')
      ? next.handle().pipe(map(withoutCosts))
      : next.handle();
  }
}
