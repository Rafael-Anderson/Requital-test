import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { AuditLogService } from '../audit-log/audit-log.service';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import { normalizePhoneToE164 } from '../common/phone';
import type { TenantContext } from '../common/tenant-context';
import { RegionsService } from '../regions/regions.service';
import { cleanTrn, trnProblem } from './company-rules';
import { CompanyCoreService, inList } from './company-core.service';
import { CompanyLimitsService } from './company-limits.service';
import { unusedCredit } from './company-ledger';
import type {
  AddressDto,
  CompanyDto,
  CompanySettingsDto,
  ListCompaniesDto,
  PersonDto,
  ReminderStepDto,
} from './company-sales.dto';

const PAGE = 30;
const MAX_STEPS = 8;
const text = (v: string | null | undefined) => v?.trim() || null;

// Fields only the people who look after the shop's money may set.
const MONEY_FIELDS = [
  'paymentDays',
  'creditLimit',
  'priceListId',
  'salespersonUserId',
  'invoicePolicy',
  'monthlyInvoice',
  'noReminders',
] as const;

// Who the shop sells to on account: companies, the people there, where to deliver, and
// what was agreed. And the shop's own choices for company sales.
@Injectable()
export class CompaniesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly limits: CompanyLimitsService,
    private readonly regions: RegionsService,
    private readonly audit: AuditLogService,
  ) {}

  private seesMoney(ctx: TenantContext) {
    return ctx.role === 'admin' || ctx.role === 'manager';
  }

  // ------------------------------------------------------------ settings

  async getSettings(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    return this.core.settings(ctx.shopId);
  }

  async saveSettings(ctx: TenantContext, dto: CompanySettingsDto) {
    await this.core.assertOn(ctx.shopId);
    const before = await this.core.settings(ctx.shopId);
    const next = { ...before };
    for (const [k, v] of Object.entries(dto))
      if (v !== undefined)
        (next as Record<string, unknown>)[k] =
          typeof v === 'string' ? v.trim() || null : v;
    if (next.invoicePolicy === null || next.creditLimitAction === null)
      throw new BadRequestException('That choice cannot be empty');
    const cols = Object.keys(next) as (keyof typeof next)[];
    await this.db.execute(
      `INSERT INTO companysetting (shopId, ${cols.join(', ')}) VALUES (?, ${inList(cols)})
       ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}, updatedAt = NOW(3)`,
      [ctx.shopId, ...cols.map((c) => next[c])],
    );
    await this.audit.logCtx(ctx, {
      action: 'company_settings.updated',
      entityType: 'shop',
      entityId: ctx.shopId,
      before: { ...before, bankDetails: undefined },
      after: { ...next, bankDetails: undefined },
    });
    return next;
  }

  async steps(ctx: TenantContext) {
    await this.core.assertMoney(ctx);
    const rows = await this.core.pool(
      `SELECT id, days, subject, body, isOn, turnedOnAt FROM duereminderstep WHERE shopId = ? ORDER BY days`,
      [ctx.shopId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      days: r.days as number,
      subject: r.subject as string,
      body: r.body as string,
      isOn: Boolean(r.isOn),
      turnedOnAt: r.turnedOnAt as Date | null,
    }));
  }

  // Turning a step on starts it from today: invoices that were late before get nothing.
  async saveStep(ctx: TenantContext, id: number | null, dto: ReminderStepDto) {
    await this.core.assertOn(ctx.shopId);
    try {
      if (id === null) {
        const [n] = await this.core.pool(
          `SELECT COUNT(*) AS n FROM duereminderstep WHERE shopId = ?`,
          [ctx.shopId],
        );
        if (Number(n.n) >= MAX_STEPS)
          throw new BadRequestException(`At most ${MAX_STEPS} steps`);
        await this.db.execute(
          `INSERT INTO duereminderstep (shopId, days, subject, body, isOn, turnedOnAt) VALUES (?, ?, ?, ?, ?, IF(? = 1, NOW(3), NULL))`,
          [
            ctx.shopId,
            dto.days,
            dto.subject.trim(),
            dto.body.trim(),
            dto.isOn ? 1 : 0,
            dto.isOn ? 1 : 0,
          ],
        );
      } else {
        const res = await this.db.execute(
          `UPDATE duereminderstep SET turnedOnAt = IF(? = 1, IF(isOn = 1, turnedOnAt, NOW(3)), NULL),
                  days = ?, subject = ?, body = ?, isOn = ? WHERE id = ? AND shopId = ?`,
          [
            dto.isOn ? 1 : 0,
            dto.days,
            dto.subject.trim(),
            dto.body.trim(),
            dto.isOn ? 1 : 0,
            id,
            ctx.shopId,
          ],
        );
        if (!res.affectedRows) throw new NotFoundException('Step not found');
      }
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw new ConflictException('There is a step for that day already');
      throw err;
    }
    await this.audit.logCtx(ctx, {
      action: 'company_reminder_step.saved',
      entityType: 'shop',
      entityId: ctx.shopId,
      after: { days: dto.days, isOn: dto.isOn },
    });
    return this.steps(ctx);
  }

  async removeStep(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const res = await this.db.execute(
      `DELETE FROM duereminderstep WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!res.affectedRows) throw new NotFoundException('Step not found');
    return this.steps(ctx);
  }

  // ----------------------------------------------------------- companies

  async list(ctx: TenantContext, q: ListCompaniesDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const where = [
      'c.shopId = ?',
      q.state === 'archived'
        ? 'c.archivedAt IS NOT NULL'
        : 'c.archivedAt IS NULL',
    ];
    const params: unknown[] = [ctx.shopId];
    if (q.search?.trim()) {
      const like = `%${q.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(
        `(c.name LIKE ? OR c.legalName LIKE ? OR c.trn LIKE ? OR c.email LIKE ? OR c.phone LIKE ?
          OR EXISTS (SELECT 1 FROM companyperson p WHERE p.companyId = c.id AND (p.name LIKE ? OR p.email LIKE ? OR p.phone LIKE ?)))`,
      );
      params.push(...Array<string>(8).fill(like));
    }
    const page = q.page ?? 1;
    const [[n], rows] = await Promise.all([
      this.core.pool(
        `SELECT COUNT(*) AS n FROM company c WHERE ${where.join(' AND ')}`,
        params,
      ),
      this.core.pool(
        `SELECT c.*, (SELECT COUNT(*) FROM companyperson p WHERE p.companyId = c.id) AS people
           FROM company c WHERE ${where.join(' AND ')} ORDER BY c.name, c.id LIMIT ? OFFSET ?`,
        [...params, PAGE, (page - 1) * PAGE],
      ),
    ]);
    const ids = rows.map((r) => r.id as number);
    const owed =
      this.seesMoney(ctx) && ids.length
        ? await this.core.pool(
            `SELECT companyId, currency, SUM(total - paidAmount - creditedAmount) AS open,
                    SUM(IF(dueOn < ?, total - paidAmount - creditedAmount, 0)) AS late
               FROM companyinvoice WHERE shopId = ? AND kind IN ('invoice', 'deposit') AND companyId IN (${inList(ids)})
              GROUP BY companyId, currency HAVING open <> 0`,
            [shop.today, ctx.shopId, ...ids],
          )
        : [];
    return {
      page,
      pageSize: PAGE,
      total: Number(n.n),
      data: rows.map((r) => ({
        id: r.id as number,
        kind: r.kind as 'company' | 'person',
        name: r.name as string,
        legalName: r.legalName as string | null,
        trn: r.trn as string | null,
        email: r.email as string | null,
        phone: r.phone as string | null,
        people: Number(r.people),
        archived: r.archivedAt !== null,
        // NULL for somebody who does not see money.
        owes: this.seesMoney(ctx)
          ? owed
              .filter((o) => o.companyId === r.id)
              .map((o) => ({
                currency: o.currency as string,
                open: Number(o.open),
                late: Number(o.late),
              }))
          : null,
      })),
    };
  }

  // A short list for a picker.
  async names(ctx: TenantContext, search?: string) {
    await this.core.assertOn(ctx.shopId);
    const like = `%${(search ?? '').trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.core.pool(
      `SELECT id, kind, name FROM company WHERE shopId = ? AND archivedAt IS NULL AND (name LIKE ? OR legalName LIKE ?)
        ORDER BY name LIMIT 20`,
      [ctx.shopId, like, like],
    );
    return rows.map((r) => ({
      id: r.id as number,
      kind: r.kind as string,
      name: r.name as string,
    }));
  }

  async get(ctx: TenantContext, id: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    const c = await this.core.company(ctx.shopId, id);
    const [people, addresses, credit, limit, list, seller] = await Promise.all([
      this.core.pool(
        `SELECT p.*, k.name AS accountName, k.email AS accountEmail, f.id AS foundId, f.name AS foundName, f.verifiedEmail = f.email AS foundProven
           FROM companyperson p LEFT JOIN customer k ON k.id = p.customerId
           LEFT JOIN customer f ON p.customerId IS NULL AND f.id = (
             SELECT x.id FROM customer x WHERE x.shopId = p.shopId AND x.email = p.email AND x.registeredAt IS NOT NULL
              ORDER BY (x.verifiedEmail = x.email) DESC, x.id LIMIT 1)
          WHERE p.companyId = ? AND p.shopId = ? ORDER BY p.id`,
        [id, ctx.shopId],
      ),
      this.core.pool(
        `SELECT a.*, r.nameEn AS regionName FROM companyaddress a LEFT JOIN region r ON r.id = a.regionId
          WHERE a.companyId = ? AND a.shopId = ? ORDER BY a.id`,
        [id, ctx.shopId],
      ),
      this.seesMoney(ctx)
        ? unusedCredit(this.core.pool, ctx.shopId, [id])
        : null,
      this.seesMoney(ctx) ? this.limits.state(c, shop.currency) : null,
      c.priceListId
        ? this.core.pool(`SELECT name FROM pospricelist WHERE id = ?`, [
            c.priceListId,
          ])
        : [],
      c.salespersonUserId
        ? this.core.pool(`SELECT name FROM user WHERE id = ? AND shopId = ?`, [
            c.salespersonUserId,
            ctx.shopId,
          ])
        : [],
    ]);
    return {
      id: c.id as number,
      kind: c.kind as 'company' | 'person',
      name: c.name as string,
      legalName: c.legalName as string | null,
      trn: c.trn as string | null,
      email: c.email as string | null,
      phone: c.phone as string | null,
      address: c.address as string | null,
      countryCode: c.countryCode as string | null,
      language: c.language as 'en' | 'ar' | null,
      notes: c.notes as string | null,
      archived: c.archivedAt !== null,
      paymentDays: c.paymentDays as number | null,
      creditLimit: c.creditLimit === null ? null : Number(c.creditLimit),
      creditCurrency: c.creditCurrency as string | null,
      priceListId: c.priceListId as number | null,
      priceListName: (list[0]?.name as string | undefined) ?? null,
      salespersonUserId: c.salespersonUserId as number | null,
      salespersonName: (seller[0]?.name as string | undefined) ?? null,
      invoicePolicy: c.invoicePolicy as 'ordered' | 'delivered' | null,
      monthlyInvoice: Boolean(c.monthlyInvoice),
      noReminders: Boolean(c.noReminders),
      people: people.map((p) => ({
        id: p.id as number,
        name: p.name as string,
        role: p.role as string | null,
        email: p.email as string | null,
        phone: p.phone as string | null,
        getsInvoices: Boolean(p.getsInvoices),
        seesMoney: Boolean(p.seesMoney),
        account: p.customerId
          ? {
              id: p.customerId as number,
              name: p.accountName as string,
              email: p.accountEmail as string | null,
            }
          : null,
        // A shop account with the same email. Anybody can type an email when they sign up,
        // so it is offered to staff, and only once its owner has opened our mail.
        found:
          p.foundId && this.seesMoney(ctx)
            ? {
                id: p.foundId as number,
                name: p.foundName as string,
                proven: Boolean(p.foundProven),
              }
            : null,
      })),
      addresses: addresses.map((a) => ({
        id: a.id as number,
        label: a.label as string,
        address: a.address as string,
        regionId: a.regionId as number | null,
        regionName: a.regionName as string | null,
        area: a.area as string | null,
        receiverName: a.receiverName as string | null,
        receiverPhone: a.receiverPhone as string | null,
      })),
      money: limit && {
        ...limit,
        unusedCredit: [...(credit ?? new Map<string, number>())].map(
          ([key, v]) => {
            const currency = key.split(':')[1];
            return { currency, amount: v / minorUnitFactor(currency) };
          },
        ),
      },
    };
  }

  private phone(raw: string | null | undefined, shop: RowDataPacket) {
    if (!text(raw)) return null;
    const done = normalizePhoneToE164(
      raw!,
      (shop.countryCode as string | null) ?? undefined,
    );
    if (!done) throw new BadRequestException('That phone number is not right');
    return done;
  }

  private async values(ctx: TenantContext, dto: CompanyDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const trn = cleanTrn(dto.trn);
    const country =
      dto.countryCode ?? (shop.row.countryCode as string | null) ?? null;
    const problem = trnProblem(trn, country);
    if (problem) throw new BadRequestException(problem);
    const v: Record<string, unknown> = {
      kind: dto.kind,
      name: dto.name.trim(),
      legalName: text(dto.legalName),
      trn,
      email: text(dto.email)?.toLowerCase() ?? null,
      phone: this.phone(dto.phone, shop.row),
      address: text(dto.address),
      countryCode: country,
      language: dto.language ?? null,
      notes: text(dto.notes),
    };
    if (!v.name) throw new BadRequestException('Enter a name');
    const money = MONEY_FIELDS.filter((f) => dto[f] !== undefined);
    if (money.length && !this.seesMoney(ctx))
      throw new ForbiddenException(
        'Only an admin or a manager can change terms, limits and prices',
      );
    for (const f of money) {
      const x = dto[f];
      v[f] = typeof x === 'boolean' ? (x ? 1 : 0) : (x ?? null);
    }
    if (dto.creditLimit !== undefined) {
      v.creditLimit =
        dto.creditLimit === null
          ? null
          : roundMoney(dto.creditLimit, shop.currency);
      v.creditCurrency = dto.creditLimit === null ? null : shop.currency;
    }
    if (dto.priceListId) {
      const [l] = await this.core.pool(
        `SELECT id FROM pospricelist WHERE id = ? AND shopId = ?`,
        [dto.priceListId, ctx.shopId],
      );
      if (!l) throw new NotFoundException('Price list not found');
    }
    await this.core.assertStaff(ctx.shopId, dto.salespersonUserId);
    return v;
  }

  async create(ctx: TenantContext, dto: CompanyDto) {
    const v = await this.values(ctx, dto);
    const cols = Object.keys(v);
    const res = await this.db.execute(
      `INSERT INTO company (shopId, createdByUserId, ${cols.join(', ')}) VALUES (?, ?, ${inList(cols)})`,
      [ctx.shopId, ctx.userId, ...cols.map((c) => v[c])] as never[],
    );
    await this.audit.logCtx(ctx, {
      action: 'company.created',
      entityType: 'company',
      entityId: res.insertId,
      after: { name: v.name },
    });
    return this.get(ctx, res.insertId);
  }

  async update(ctx: TenantContext, id: number, dto: CompanyDto) {
    const before = await this.core.company(ctx.shopId, id);
    const v = await this.values(ctx, dto);
    const cols = Object.keys(v);
    await this.db.execute(
      `UPDATE company SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND shopId = ?`,
      [...cols.map((c) => v[c]), id, ctx.shopId] as never[],
    );
    const logged = ['name', 'trn', ...MONEY_FIELDS].filter((f) => f in v);
    await this.audit.logCtx(ctx, {
      action: 'company.updated',
      entityType: 'company',
      entityId: id,
      before: Object.fromEntries(logged.map((f) => [f, before[f] as unknown])),
      after: Object.fromEntries(logged.map((f) => [f, v[f]])),
    });
    return this.get(ctx, id);
  }

  // Archived: out of the lists, everything it owes and bought stays.
  async archive(ctx: TenantContext, id: number, archived: boolean) {
    await this.core.assertOn(ctx.shopId);
    await this.core.company(ctx.shopId, id);
    await this.db.execute(
      `UPDATE company SET archivedAt = ${archived ? 'COALESCE(archivedAt, NOW(3))' : 'NULL'} WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    await this.audit.logCtx(ctx, {
      action: archived ? 'company.archived' : 'company.restored',
      entityType: 'company',
      entityId: id,
    });
    return this.get(ctx, id);
  }

  // -------------------------------------------------------------- people

  async savePerson(
    ctx: TenantContext,
    companyId: number,
    id: number | null,
    dto: PersonDto,
  ) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.core.company(ctx.shopId, companyId);
    const before = await this.core.person(ctx.shopId, companyId, id);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Enter a name');
    // What is not sent stays as it is.
    const customerId =
      dto.customerId === undefined
        ? ((before?.customerId as number | null | undefined) ?? null)
        : dto.customerId;
    const seesMoney = dto.seesMoney ?? Boolean(before?.seesMoney);
    const getsInvoices = dto.getsInvoices ?? Boolean(before?.getsInvoices);
    // An account sees what the company ordered, and with a tick what it owes.
    const gives =
      customerId !== ((before?.customerId as number | undefined) ?? null) ||
      seesMoney !== Boolean(before?.seesMoney);
    if (gives && !this.seesMoney(ctx))
      throw new ForbiddenException(
        'Only an admin or a manager can link an account or show invoices to it',
      );
    if (dto.customerId) {
      const [k] = await this.core.pool(
        `SELECT id FROM customer WHERE id = ? AND shopId = ?`,
        [dto.customerId, ctx.shopId],
      );
      if (!k) throw new NotFoundException('Customer not found');
    }
    const values = [
      name,
      text(dto.role),
      text(dto.email)?.toLowerCase() ?? null,
      this.phone(dto.phone, shop.row),
      getsInvoices ? 1 : 0,
      seesMoney ? 1 : 0,
      customerId,
    ];
    try {
      await this.db.execute(
        id === null
          ? `INSERT INTO companyperson (name, role, email, phone, getsInvoices, seesMoney, customerId, companyId, shopId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          : `UPDATE companyperson SET name = ?, role = ?, email = ?, phone = ?, getsInvoices = ?, seesMoney = ?, customerId = ? WHERE id = ? AND companyId = ? AND shopId = ?`,
        id === null
          ? [...values, companyId, ctx.shopId]
          : [...values, id, companyId, ctx.shopId],
      );
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw new ConflictException(
          'That account belongs to another person of this company',
        );
      throw err;
    }
    await this.audit.logCtx(ctx, {
      action: 'company_person.saved',
      entityType: 'company',
      entityId: companyId,
      after: {
        customerId,
        seesMoney,
      },
    });
    return this.get(ctx, companyId);
  }

  async removePerson(ctx: TenantContext, companyId: number, id: number) {
    await this.core.assertOn(ctx.shopId);
    await this.core.person(ctx.shopId, companyId, id);
    await this.db.execute(
      `DELETE FROM companyperson WHERE id = ? AND companyId = ? AND shopId = ?`,
      [id, companyId, ctx.shopId],
    );
    return this.get(ctx, companyId);
  }

  // ----------------------------------------------------------- addresses

  async saveAddress(
    ctx: TenantContext,
    companyId: number,
    id: number | null,
    dto: AddressDto,
  ) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.core.company(ctx.shopId, companyId);
    const { regionId } = await this.regions.resolveForShop(
      ctx.shopId,
      { regionId: dto.regionId ?? undefined },
      { required: false },
    );
    const values = [
      dto.label.trim(),
      dto.address.trim(),
      regionId,
      text(dto.area),
      text(dto.receiverName),
      this.phone(dto.receiverPhone, shop.row),
    ];
    if (id === null)
      await this.db.execute(
        `INSERT INTO companyaddress (label, address, regionId, area, receiverName, receiverPhone, companyId, shopId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [...values, companyId, ctx.shopId],
      );
    else {
      await this.address(ctx.shopId, companyId, id);
      await this.db.execute(
        `UPDATE companyaddress SET label = ?, address = ?, regionId = ?, area = ?, receiverName = ?, receiverPhone = ? WHERE id = ? AND companyId = ? AND shopId = ?`,
        [...values, id, companyId, ctx.shopId],
      );
    }
    return this.get(ctx, companyId);
  }

  private async address(shopId: number, companyId: number, id: number) {
    const [a] = await this.core.pool(
      `SELECT id FROM companyaddress WHERE id = ? AND companyId = ? AND shopId = ?`,
      [id, companyId, shopId],
    );
    if (!a) throw new NotFoundException('Address not found');
  }

  async removeAddress(ctx: TenantContext, companyId: number, id: number) {
    await this.core.assertOn(ctx.shopId);
    await this.address(ctx.shopId, companyId, id);
    await this.db.execute(
      `DELETE FROM companyaddress WHERE id = ? AND companyId = ? AND shopId = ?`,
      [id, companyId, ctx.shopId],
    );
    return this.get(ctx, companyId);
  }
}
