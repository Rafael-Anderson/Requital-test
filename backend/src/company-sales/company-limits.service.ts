import { ConflictException, Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { minorUnitDecimals, roundMoney } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import { CompanyCoreService } from './company-core.service';
import { exposureOf } from './company-ledger';

// How much a company may owe. A warning unless the shop chose to stop.
@Injectable()
export class CompanyLimitsService {
  constructor(private readonly core: CompanyCoreService) {}

  async state(company: RowDataPacket, currency: string) {
    const owes = await exposureOf(
      this.core.pool,
      company.shopId as number,
      company.id as number,
      currency,
    );
    // A limit in another currency says nothing about this one.
    const limit =
      company.creditLimit !== null && company.creditCurrency === currency
        ? Number(company.creditLimit)
        : null;
    return { ...owes, limit };
  }

  // A customer who says yes on the page is not stopped by a warning: staff see it.
  async check(
    ctx: TenantContext,
    company: RowDataPacket,
    more: number,
    currency: string,
    allow?: boolean,
  ) {
    const s = await this.state(company, currency);
    if (s.limit === null) return;
    const would = roundMoney(s.total + more, currency);
    if (would <= s.limit) return;
    const { creditLimitAction } = await this.core.settings(ctx.shopId);
    const blocks = creditLimitAction === 'block';
    if (!blocks && (allow || ctx.systemActorLabel)) return;
    const d = minorUnitDecimals(currency);
    throw new ConflictException({
      statusCode: 409,
      code: blocks ? 'credit_blocked' : 'credit_over',
      message: `With this order ${company.name as string} would owe ${currency} ${would.toFixed(d)}. The limit is ${currency} ${s.limit.toFixed(d)}.`,
    });
  }
}
