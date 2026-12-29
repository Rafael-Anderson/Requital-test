import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import type { TenantContext } from '../common/tenant-context';
import { shopDay } from '../buying/buying-rules';

export type Exec = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;

export const execOn =
  (conn: PoolConnection): Exec =>
  async (sql, params) => {
    const [rows] = await conn.query<RowDataPacket[]>(sql, params);
    return rows;
  };

// What a quote is worth: with the chosen extras once the customer said yes, else as sent.
// Needs quote q and its last quoteversion v.
export const QUOTE_TOTAL = `COALESCE((SELECT CAST(e.choiceJson ->> '$.total' AS DECIMAL(14, 3)) FROM quoteevent e
  WHERE q.state = 'accepted' AND e.quoteId = q.id AND e.kind = 'accepted' ORDER BY e.id DESC LIMIT 1), v.total)`;

export const inList = (values: unknown[]) => values.map(() => '?').join(', ');

export type InvoicePolicy = 'ordered' | 'delivered';

export interface CompanySettings {
  quoteDays: number;
  invoicePolicy: InvoicePolicy;
  paymentDays: number;
  creditLimitAction: 'warn' | 'block';
  branchSeesMargin: boolean;
  quoteReminderDays: number | null;
  quoteTerms: string | null;
  bankDetails: string | null;
}

export interface ShopFacts {
  id: number;
  name: string;
  legalName: string | null;
  trn: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  currency: string;
  timezone: string;
  taxInclusive: boolean;
  today: string;
  // Everything needed for a link to the shop's own site and the language of a mail.
  row: RowDataPacket;
}

const OFF = 'Company sales is not available';

// What every part of company sales shares: is it switched on, the shop's choices, its own
// facts, and numbers.
@Injectable()
export class CompanyCoreService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
  ) {}

  readonly pool: Exec = (sql, params) =>
    this.db.query<RowDataPacket[]>(sql, params as never[]);

  isOn(shopId: number): Promise<boolean> {
    return this.features.isEnabled(shopId, 'company_sales');
  }

  // The practice copy of a shop has no companies: nobody owes it anything.
  async assertOn(shopId: number): Promise<ShopFacts> {
    if (!(await this.isOn(shopId))) throw new NotFoundException(OFF);
    const shop = await this.shop(shopId);
    if (shop.row.practiceOfShopId !== null) throw new NotFoundException(OFF);
    return shop;
  }

  // Invoices, payments and what is owed: for the people who run the whole shop.
  async assertMoney(ctx: TenantContext): Promise<ShopFacts> {
    const shop = await this.assertOn(ctx.shopId);
    if (ctx.role !== 'admin' && ctx.role !== 'manager')
      throw new ForbiddenException('Only an admin or a manager can do this');
    return shop;
  }

  async shop(shopId: number, exec = this.pool): Promise<ShopFacts> {
    const [r] = await exec(`SELECT * FROM shop WHERE id = ?`, [shopId]);
    if (!r) throw new NotFoundException(OFF);
    const text = (v: unknown) => ((v as string | null) ?? '').trim() || null;
    return {
      id: shopId,
      name: text(r.displayName) ?? (r.name as string),
      legalName: text(r.legalName),
      trn: text(r.trn),
      address: text(r.address),
      email: text(r.email),
      phone: r.whatsappNumber
        ? `${(r.whatsappCountryCode as string | null) ?? ''}${r.whatsappNumber as string}`
        : null,
      currency: r.currency as string,
      timezone: r.timezone as string,
      taxInclusive: Boolean(r.taxInclusive),
      today: shopDay(r.timezone as string),
      row: r,
    };
  }

  async settings(shopId: number, exec = this.pool): Promise<CompanySettings> {
    const [r] = await exec(`SELECT * FROM companysetting WHERE shopId = ?`, [
      shopId,
    ]);
    return {
      quoteDays: (r?.quoteDays as number | undefined) ?? 14,
      invoicePolicy:
        (r?.invoicePolicy as InvoicePolicy | undefined) ?? 'ordered',
      paymentDays: (r?.paymentDays as number | undefined) ?? 0,
      creditLimitAction:
        (r?.creditLimitAction as 'warn' | 'block' | undefined) ?? 'warn',
      branchSeesMargin: Boolean(r?.branchSeesMargin),
      quoteReminderDays: (r?.quoteReminderDays as number | null) ?? null,
      quoteTerms: (r?.quoteTerms as string | null) ?? null,
      bankDetails: (r?.bankDetails as string | null) ?? null,
    };
  }

  // One number after the other, per shop and kind of paper.
  async nextNumber(
    conn: PoolConnection,
    shopId: number,
    kind: 'quote' | 'proforma' | 'payment',
  ): Promise<string> {
    await conn.query(
      `INSERT INTO companycounter (shopId, kind, lastNumber)
       VALUES (?, ?, LAST_INSERT_ID(1))
       ON DUPLICATE KEY UPDATE lastNumber = LAST_INSERT_ID(lastNumber + 1)`,
      [shopId, kind],
    );
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT LAST_INSERT_ID() AS seq`,
    );
    const prefix = { quote: 'Q', proforma: 'PF', payment: 'RCV' }[kind];
    return `${prefix}-${String(rows[0].seq).padStart(4, '0')}`;
  }

  // Locks the company first. Whatever changes its money waits here, so two people never
  // invoice the same pieces or use the same credit.
  async lockCompany(
    conn: PoolConnection,
    shopId: number,
    companyId: number,
  ): Promise<RowDataPacket> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM company WHERE id = ? AND shopId = ? FOR UPDATE`,
      [companyId, shopId],
    );
    if (!rows[0]) throw new NotFoundException('Company not found');
    return rows[0];
  }

  async company(shopId: number, id: number, exec = this.pool) {
    const [r] = await exec(
      `SELECT * FROM company WHERE id = ? AND shopId = ?`,
      [id, shopId],
    );
    if (!r) throw new NotFoundException('Company not found');
    return r;
  }

  // A person of this company, or nobody.
  async person(
    shopId: number,
    companyId: number,
    id: number | null | undefined,
    exec = this.pool,
  ) {
    if (!id) return null;
    const [r] = await exec(
      `SELECT * FROM companyperson WHERE id = ? AND companyId = ? AND shopId = ?`,
      [id, companyId, shopId],
    );
    if (!r) throw new NotFoundException('Person not found');
    return r;
  }

  async assertStaff(shopId: number, userId: number | null | undefined) {
    if (!userId) return;
    const [r] = await this.pool(
      `SELECT id FROM user WHERE id = ? AND shopId = ?`,
      [userId, shopId],
    );
    if (!r) throw new NotFoundException('Staff member not found');
  }
}
