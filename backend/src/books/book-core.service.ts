import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { startOfDay } from '../buying/buying-insights.service';
import { shopDay } from '../buying/buying-rules';
import type { TenantContext } from '../common/tenant-context';
import type { Exec } from '../company-sales/company-core.service';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import {
  ACCOUNTS,
  JOURNALS,
  type AccountType,
  type Role,
} from './book-accounts';
import type { Target } from './book-lines';

export interface BookShop {
  id: number;
  // The currency of the books: the one of the first day, whatever the shop uses now.
  currency: string;
  timezone: string;
  active: boolean;
  startDate: string | null;
  // The first moment of that day, in the shop's own time.
  start: Date | null;
  startedAt: Date | null;
  lockedUntil: string | null;
  taxLockedUntil: string | null;
  today: string;
  row: RowDataPacket;
}

export interface Account {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  role: Role | null;
  category: string | null;
  archived: boolean;
}

const OFF = 'The books are not available';

// Which account a posting rule means. A shop may rename and renumber everything.
export function accountFinder(accounts: Account[]): (to: Target) => number {
  const ids = new Set(accounts.map((a) => a.id));
  const by = new Map<string, number>();
  for (const a of accounts) {
    if (a.role) by.set(a.role, a.id);
    if (a.category) by.set(`cat:${a.category}`, a.id);
  }
  return (to) => {
    if (to.startsWith('acc:')) {
      const id = Number(to.slice(4));
      if (ids.has(id)) return id;
    }
    const id = by.get(to) ?? (to.startsWith('cat:') ? by.get('cat:other') : 0);
    if (!id) throw new Error(`No account for ${to}`);
    return id;
  };
}

// What every part of the books shares: are they on, whose are they, which accounts.
@Injectable()
export class BookCoreService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
  ) {}

  readonly pool: Exec = (sql, params) =>
    this.db.query<RowDataPacket[]>(sql, params as never[]);

  // Off, or the practice copy of a shop: there are no books, and nothing says so.
  async assertOn(ctx: TenantContext): Promise<BookShop> {
    if (!(await this.features.isEnabled(ctx.shopId, 'books')))
      throw new NotFoundException(OFF);
    const shop = await this.shop(ctx.shopId);
    if (shop.row.practiceOfShopId !== null) throw new NotFoundException(OFF);
    return shop;
  }

  async assertStarted(ctx: TenantContext): Promise<BookShop> {
    const shop = await this.assertOn(ctx);
    if (!shop.active || !shop.startDate)
      throw new ConflictException({
        statusCode: 409,
        code: 'books_not_started',
        message: 'Start your books first',
      });
    return shop;
  }

  async shop(shopId: number, exec: Exec = this.pool): Promise<BookShop> {
    const [r] = await exec(
      `SELECT s.id, s.currency AS shopCurrency, s.timezone, s.practiceOfShopId, b.active, b.currency, b.openingJson, b.startedAt,
              DATE_FORMAT(b.startDate, '%Y-%m-%d') AS startDate, DATE_FORMAT(b.lockedUntil, '%Y-%m-%d') AS lockedUntil,
              DATE_FORMAT(b.taxLockedUntil, '%Y-%m-%d') AS taxLockedUntil
         FROM shop s LEFT JOIN booksetting b ON b.shopId = s.id WHERE s.id = ?`,
      [shopId],
    );
    if (!r) throw new NotFoundException(OFF);
    const timezone = r.timezone as string;
    return {
      id: shopId,
      currency: (r.currency as string | null) ?? (r.shopCurrency as string),
      timezone,
      active: Boolean(r.active),
      startDate: r.startDate as string | null,
      start: r.startDate ? this.startOf(r.startDate as string, timezone) : null,
      startedAt: r.startedAt as Date | null,
      lockedUntil: r.lockedUntil as string | null,
      taxLockedUntil: r.taxLockedUntil as string | null,
      today: shopDay(timezone),
      row: r,
    };
  }

  startOf(day: string, timezone: string): Date {
    return startOfDay(day, timezone);
  }

  async accounts(shopId: number, exec: Exec = this.pool): Promise<Account[]> {
    const rows = await exec(
      `SELECT id, code, name, type, role, category, archivedAt FROM bookaccount WHERE shopId = ? ORDER BY code`,
      [shopId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      code: r.code as string,
      name: r.name as string,
      type: r.type as AccountType,
      role: r.role as Role | null,
      category: r.category as string | null,
      archived: r.archivedAt !== null,
    }));
  }

  // The accounts, journals and the row the worker locks. What is there already stays.
  async ensureAccounts(conn: PoolConnection, shopId: number) {
    await conn.query(
      `INSERT IGNORE INTO bookaccount (shopId, code, name, type, role, category) VALUES ${ACCOUNTS.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
      ACCOUNTS.flatMap((a) => [
        shopId,
        a.code,
        a.name,
        a.type,
        a.role ?? null,
        a.category ?? null,
      ]),
    );
    await conn.query(
      `INSERT IGNORE INTO bookjournal (shopId, journal, prefix) VALUES ${JOURNALS.map(() => '(?, ?, ?)').join(', ')}`,
      JOURNALS.flatMap((j) => [shopId, j.journal, j.prefix]),
    );
    await conn.query(`INSERT IGNORE INTO bookwork (shopId) VALUES (?)`, [
      shopId,
    ]);
  }
}
