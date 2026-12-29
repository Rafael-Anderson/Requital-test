import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { isOutletPinned } from '../../common/outlet-scope';
import type { TenantContext } from '../../common/tenant-context';
import { DatabaseService } from '../../database/database.service';
import { FeaturesService } from '../../features/features.service';

export const PRACTICE_HEADER = 'x-practice';

// Practice mode: the same person, in the practice of their own shop. Only for the
// controllers that name this guard, and after AuthGuard has read who it is. The header
// says only "practice, please"; which shop that is comes from the person's own row.
@Injectable()
export class PracticeGuard implements CanActivate {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: TenantContext }>();
    const ctx = request.user;
    if (request.headers[PRACTICE_HEADER] !== '1' || !ctx) return true;
    if (!(await this.features.isEnabled(ctx.shopId, 'point_of_sale')))
      throw new NotFoundException('Point of sale is not available');
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.id AS shopId, o.id AS outletId
         FROM shop s JOIN outlet o ON o.shopId = s.id
        WHERE s.practiceOfShopId = ? ORDER BY o.id LIMIT 1`,
      [ctx.shopId],
    );
    if (!rows.length)
      throw new ConflictException({
        statusCode: 409,
        code: 'practice_empty',
        message: 'Practice mode is not set up yet.',
      });
    request.user = {
      ...ctx,
      shopId: rows[0].shopId as number,
      outletId: isOutletPinned(ctx) ? (rows[0].outletId as number) : null,
    };
    return true;
  }
}
