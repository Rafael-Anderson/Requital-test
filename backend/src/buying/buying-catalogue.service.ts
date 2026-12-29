import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { readTable } from '../common/table-file';
import { toCsvLine, UTF8_BOM } from '../exports/csv';
import { AuditLogService } from '../audit-log/audit-log.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { isRealDateKey } from '../purchase-orders/purchase-order-rules';
import {
  BuyingCoreService,
  execOn,
  inList,
  PRICE_COLUMNS,
  priceRow,
} from './buying-core.service';
import type {
  BuyingSettingsDto,
  ItemPolicyDto,
  NoteDto,
  SupplierDetailDto,
  SupplierPriceDto,
  UnitDto,
} from './buying.dto';

const PRICE_HEADERS = [
  'Item',
  'Unit',
  'Pieces in unit',
  'From quantity',
  'Price',
  'Discount %',
  'Currency',
  'Delivery days',
  'Valid from',
  'Valid to',
  'Supplier code',
] as const;

// A cell a spreadsheet would run as a formula is kept as text.
export const safeCell = (v: string | null) =>
  v !== null && /^[=+\-@\t]/.test(v) ? `'${v}` : (v ?? '');

export function assertDays(...days: (string | null | undefined)[]) {
  for (const d of days)
    if (d && !isRealDateKey(d))
      throw new BadRequestException(`${d} is not a real date`);
}

// What the shop knows before it buys: its choices, how suppliers sell (units, prices,
// steps, dates), who comes first, notes, and where to pay a supplier.
@Injectable()
export class BuyingCatalogueService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly suppliers: SuppliersService,
    private readonly audit: AuditLogService,
  ) {}

  async getSettings(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    return this.core.settings(ctx.shopId);
  }

  async saveSettings(ctx: TenantContext, dto: BuyingSettingsDto) {
    await this.core.assertOn(ctx.shopId);
    const before = await this.core.settings(ctx.shopId);
    const next = { ...before, ...definedOnly(dto) };
    if (dto.approvalLimit !== undefined)
      next.approvalCurrency =
        dto.approvalLimit === null ? null : await this.shopCurrency(ctx.shopId);
    await this.db.execute(
      `INSERT INTO buyingsetting (shopId, approvalLimit, approvalCurrency, overReceivePercent, billPolicy, priceTolerancePercent, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE approvalLimit = VALUES(approvalLimit), approvalCurrency = VALUES(approvalCurrency),
         overReceivePercent = VALUES(overReceivePercent), billPolicy = VALUES(billPolicy),
         priceTolerancePercent = VALUES(priceTolerancePercent), updatedAt = VALUES(updatedAt)`,
      [
        ctx.shopId,
        next.approvalLimit,
        next.approvalCurrency,
        next.overReceivePercent,
        next.billPolicy,
        next.priceTolerancePercent,
        new Date(),
      ],
    );
    await this.audit.logCtx(ctx, {
      action: 'buying.settings_changed',
      entityType: 'buyingsetting',
      before,
      after: next,
    });
    return next;
  }

  async shopCurrency(shopId: number): Promise<string> {
    const [r] = await this.core.pool(`SELECT currency FROM shop WHERE id = ?`, [
      shopId,
    ]);
    return r.currency as string;
  }

  // ---- one supplier ----

  async supplier(ctx: TenantContext, supplierId: number) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, supplierId);
    const [detail, prices, notes] = await Promise.all([
      this.core.pool(
        `SELECT * FROM supplierdetail WHERE supplierId = ? AND shopId = ?`,
        [supplierId, ctx.shopId],
      ),
      this.listPrices(ctx.shopId, supplierId),
      this.core.notes(ctx.shopId, supplierId, []),
    ]);
    const d = detail[0];
    // Where the money goes is for those who pay.
    const pays = ctx.role === 'admin' || ctx.role === 'manager';
    return {
      detail: {
        taxNumber: (d?.taxNumber as string | null) ?? null,
        countryCode: (d?.countryCode as string | null) ?? null,
        address: (d?.address as string | null) ?? null,
        paymentDays: (d?.paymentDays as number | null) ?? null,
        ...(pays
          ? {
              bankName: (d?.bankName as string | null) ?? null,
              accountName: (d?.accountName as string | null) ?? null,
              iban: (d?.iban as string | null) ?? null,
              swift: (d?.swift as string | null) ?? null,
            }
          : {}),
      },
      prices,
      notes,
    };
  }

  async saveSupplier(
    ctx: TenantContext,
    supplierId: number,
    dto: SupplierDetailDto,
  ) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, supplierId);
    const iban =
      typeof dto.iban === 'string'
        ? dto.iban.replace(/\s+/g, '').toUpperCase() || null
        : dto.iban;
    if (iban && !validIban(iban))
      throw new BadRequestException(
        'This IBAN is not right. Check it against the supplier’s own letter.',
      );
    const clean = {
      ...dto,
      iban,
      taxNumber: dto.taxNumber?.replace(/\s+/g, '') ?? dto.taxNumber,
    };
    const [before] = await this.core.pool(
      `SELECT * FROM supplierdetail WHERE supplierId = ? AND shopId = ?`,
      [supplierId, ctx.shopId],
    );
    await this.db.execute(
      `INSERT IGNORE INTO supplierdetail (supplierId, shopId) VALUES (?, ?)`,
      [supplierId, ctx.shopId],
    );
    const set = buildSetClause({ ...clean, updatedAt: new Date() })!;
    await this.db.execute(
      `UPDATE supplierdetail SET ${set.setClause} WHERE supplierId = ? AND shopId = ?`,
      [...set.params, supplierId, ctx.shopId],
    );
    // A changed bank account is what a fraudster wants: the log says it changed and by
    // whom, with the last digits only.
    const bank = ['iban', 'accountName', 'bankName', 'swift'] as const;
    await this.audit.logCtx(ctx, {
      action: bank.some(
        (k) =>
          clean[k] !== undefined &&
          clean[k] !== ((before?.[k] as string | null) ?? null),
      )
        ? 'supplier.bank_changed'
        : 'supplier.details_changed',
      entityType: 'supplier',
      entityId: supplierId,
      before: { iban: tail(before?.iban as string | null) },
      after: { ...clean, iban: tail(clean.iban) },
    });
    return this.supplier(ctx, supplierId);
  }

  // ---- prices ----

  private async listPrices(shopId: number, supplierId: number) {
    const rows = await this.core.pool(
      `SELECT ${PRICE_COLUMNS}, i.name AS itemName, i.unit AS stockUnit, si.supplierSku
       FROM supplierprice sp
       JOIN ingredient i ON i.id = sp.ingredientId
       LEFT JOIN supplieritem si ON si.supplierId = sp.supplierId AND si.ingredientId = sp.ingredientId
       WHERE sp.shopId = ? AND sp.supplierId = ?
       ORDER BY i.name, sp.unitFactor, sp.minQuantity, sp.id`,
      [shopId, supplierId],
    );
    return rows.map((r) => ({
      ...priceRow(r),
      price: trimDecimal(r.price as string),
      discountPercent: trimDecimal(r.discountPercent as string),
      itemName: r.itemName as string,
      stockUnit: r.stockUnit as string,
      supplierSku: (r.supplierSku as string | null) ?? null,
    }));
  }

  async savePrice(
    ctx: TenantContext,
    supplierId: number,
    dto: SupplierPriceDto,
    priceId?: number,
  ) {
    await this.core.assertOn(ctx.shopId);
    const supplier = await this.suppliers.getOwned(ctx.shopId, supplierId);
    assertDays(dto.validFrom, dto.validTo);
    if (dto.validFrom && dto.validTo && dto.validFrom > dto.validTo)
      throw new BadRequestException('The last day is before the first day');
    const currency = dto.currency ?? supplier.currency;
    if (!currency)
      throw new BadRequestException('Choose the currency of this price');
    await this.core.items(ctx.shopId, [dto.ingredientId]);
    const [line] = await this.core.withUnits(ctx.shopId, [
      { ingredientId: dto.ingredientId, unitId: dto.unitId },
    ]);
    const values = {
      ingredientId: dto.ingredientId,
      unitName: line.unit.name,
      unitFactor: line.unit.factor,
      minQuantity: dto.minQuantity,
      price: dto.price,
      discountPercent: dto.discountPercent ?? 0,
      currency,
      leadTimeDays: dto.leadTimeDays ?? null,
      validFrom: dto.validFrom ?? null,
      validTo: dto.validTo ?? null,
      updatedAt: new Date(),
    };
    await this.db.transaction(async (conn) => {
      if (priceId) {
        const set = buildSetClause(values)!;
        const [r] = await conn.query(
          `UPDATE supplierprice SET ${set.setClause} WHERE id = ? AND supplierId = ? AND shopId = ?`,
          [...set.params, priceId, supplierId, ctx.shopId],
        );
        if (!(r as { affectedRows: number }).affectedRows)
          throw new NotFoundException('Price not found');
      } else {
        const cols = { shopId: ctx.shopId, supplierId, ...values };
        await conn.query(
          `INSERT INTO supplierprice (${Object.keys(cols).join(', ')}) VALUES (${inList(Object.keys(cols))})`,
          Object.values(cols),
        );
      }
      await this.link(
        conn,
        ctx.shopId,
        supplierId,
        dto.ingredientId,
        dto.supplierSku,
      );
    });
    await this.audit.logCtx(ctx, {
      action: 'supplier_price.saved',
      entityType: 'supplier',
      entityId: supplierId,
      after: { ...dto },
    });
    return this.listPrices(ctx.shopId, supplierId);
  }

  // Makes sure the supplier's item exists, without touching what it already says.
  private async link(
    conn: Parameters<Parameters<DatabaseService['transaction']>[0]>[0],
    shopId: number,
    supplierId: number,
    ingredientId: number,
    sku?: string | null,
  ) {
    await conn.query(
      `INSERT INTO supplieritem (shopId, supplierId, ingredientId, supplierSku, updatedAt)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE supplierSku = ${sku === undefined ? 'supplierSku' : 'VALUES(supplierSku)'}`,
      [shopId, supplierId, ingredientId, sku || null, new Date()],
    );
  }

  async removePrice(ctx: TenantContext, supplierId: number, priceId: number) {
    await this.core.assertOn(ctx.shopId);
    const r = await this.db.execute(
      `DELETE FROM supplierprice WHERE id = ? AND supplierId = ? AND shopId = ?`,
      [priceId, supplierId, ctx.shopId],
    );
    if (!r.affectedRows) throw new NotFoundException('Price not found');
    await this.audit.logCtx(ctx, {
      action: 'supplier_price.deleted',
      entityType: 'supplier',
      entityId: supplierId,
      before: { priceId },
    });
    return this.listPrices(ctx.shopId, supplierId);
  }

  // The file to fill in, with the prices that are already there.
  async exportPrices(ctx: TenantContext, supplierId: number): Promise<string> {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, supplierId);
    const rows = await this.listPrices(ctx.shopId, supplierId);
    return (
      UTF8_BOM +
      toCsvLine(PRICE_HEADERS) +
      rows
        .map((r) =>
          toCsvLine([
            safeCell(r.itemName),
            safeCell(r.unitName),
            r.unitFactor,
            r.minQuantity,
            r.price,
            r.discountPercent,
            r.currency,
            r.leadTimeDays,
            r.validFrom,
            r.validTo,
            safeCell(r.supplierSku),
          ]),
        )
        .join('')
    );
  }

  // Replaces this supplier's prices for the items in the file. Checked as a whole first:
  // one wrong row and nothing is saved.
  async importPrices(
    ctx: TenantContext,
    supplierId: number,
    file: { buffer: Buffer; originalname: string },
    save: boolean,
  ) {
    await this.core.assertOn(ctx.shopId);
    const supplier = await this.suppliers.getOwned(ctx.shopId, supplierId);
    const table = readTable(file, { allowXlsx: true });
    if (!table.headers.includes('Item') || !table.headers.includes('Price'))
      throw new BadRequestException(
        'The file needs the columns "Item" and "Price". Download the file to fill in first.',
      );
    if (table.rows.length > 5000)
      throw new BadRequestException('A file may have 5,000 rows at most');
    const [items, units] = await Promise.all([
      this.core.pool(`SELECT id, name FROM ingredient WHERE shopId = ?`, [
        ctx.shopId,
      ]),
      this.core.pool(
        `SELECT ingredientId, name, factor FROM buyingunit WHERE shopId = ?`,
        [ctx.shopId],
      ),
    ]);
    const key = (s: string) => s.replace(/^'/, '').trim().toLowerCase();
    const byName = new Map<string, number[]>();
    for (const i of items) {
      const k = key(i.name as string);
      byName.set(k, [...(byName.get(k) ?? []), i.id as number]);
    }
    const problems: { row: number; text: string }[] = [];
    const good: (string | number | null)[][] = [];
    const skus = new Map<number, string | null>();
    const newUnits = new Map<
      string,
      { ingredientId: number; name: string; factor: number }
    >();
    table.rows.forEach((r, i) => {
      const row = i + 2;
      const bad = (text: string) => problems.push({ row, text });
      const ids = byName.get(key(r['Item'] ?? '')) ?? [];
      if (ids.length !== 1)
        return bad(
          ids.length
            ? `Two items are called "${r['Item']}". Rename one first.`
            : `There is no item called "${r['Item'] ?? ''}".`,
        );
      const ingredientId = ids[0];
      const num = (name: string, empty: number, max: number) => {
        const v = (r[name] ?? '').trim();
        if (v === '') return empty;
        const n = Number(v.replace(/,(?=\d{3}\b)/g, ''));
        return Number.isFinite(n) && n >= 0 && n <= max ? n : NaN;
      };
      const price =
        (r['Price'] ?? '').trim() === '' ? NaN : num('Price', NaN, 100_000_000);
      if (Number.isNaN(price))
        return bad('The price is missing or not a number.');
      const unitName = (r['Unit'] ?? '').replace(/^'/, '').trim() || null;
      let factor = num('Pieces in unit', 1, 100_000);
      const min = num('From quantity', 1, 1_000_000);
      const discount = num('Discount %', 0, 100);
      const lead =
        (r['Delivery days'] ?? '').trim() === ''
          ? null
          : num('Delivery days', 0, 365);
      if (!Number.isInteger(factor) || factor < 1)
        return bad('"Pieces in unit" must be a whole number.');
      if (!Number.isInteger(min) || min < 1)
        return bad('"From quantity" must be a whole number.');
      if (Number.isNaN(discount))
        return bad('The discount must be between 0 and 100.');
      if (lead !== null && !Number.isInteger(lead))
        return bad('"Delivery days" must be a whole number.');
      if (unitName) {
        const known = units.find(
          (u) =>
            u.ingredientId === ingredientId &&
            key(u.name as string) === key(unitName),
        );
        if (known && (r['Pieces in unit'] ?? '') === '')
          factor = known.factor as number;
        if (known && known.factor !== factor)
          return bad(
            `"${unitName}" of this item holds ${known.factor as number}, not ${factor}.`,
          );
        if (!known)
          newUnits.set(`${ingredientId}|${key(unitName)}`, {
            ingredientId,
            name: unitName,
            factor,
          });
      } else if (factor !== 1)
        return bad('Give the unit a name, for example "box".');
      const currency =
        (r['Currency'] ?? '').trim().toUpperCase() || supplier.currency;
      if (!currency || !/^[A-Z]{3}$/.test(currency))
        return bad('The currency is missing.');
      const day = (name: string) => (r[name] ?? '').trim() || null;
      const from = day('Valid from');
      const to = day('Valid to');
      for (const d of [from, to])
        if (d && !(/^\d{4}-\d{2}-\d{2}$/.test(d) && isRealDateKey(d)))
          return bad(`Write dates like 2026-12-31, not "${d}".`);
      if (r['Supplier code'] !== undefined)
        skus.set(
          ingredientId,
          r['Supplier code'].replace(/^'/, '').slice(0, 191) || null,
        );
      good.push([
        ctx.shopId,
        supplierId,
        ingredientId,
        unitName,
        factor,
        min,
        Math.round(price * 10_000) / 10_000,
        discount,
        currency,
        lead,
        from,
        to,
      ]);
    });
    if (!save || problems.length || !good.length)
      return {
        rows: good.length,
        problems: problems.slice(0, 100),
        saved: false,
      };
    await this.db.transaction(async (conn) => {
      const ids = [...new Set(good.map((g) => g[2] as number))].sort(
        (a, b) => a - b,
      );
      await conn.query(
        `DELETE FROM supplierprice WHERE shopId = ? AND supplierId = ? AND ingredientId IN (${inList(ids)})`,
        [ctx.shopId, supplierId, ...ids],
      );
      for (const u of newUnits.values())
        await conn.query(
          `INSERT IGNORE INTO buyingunit (shopId, ingredientId, name, factor) VALUES (?, ?, ?, ?)`,
          [ctx.shopId, u.ingredientId, u.name.slice(0, 40), u.factor],
        );
      for (const id of ids)
        await this.link(conn, ctx.shopId, supplierId, id, skus.get(id));
      for (const g of good)
        await conn.query(
          `INSERT INTO supplierprice (shopId, supplierId, ingredientId, unitName, unitFactor, minQuantity, price, discountPercent, currency, leadTimeDays, validFrom, validTo)
           VALUES (${inList(g)})`,
          g,
        );
    });
    await this.audit.logCtx(ctx, {
      action: 'supplier_price.imported',
      entityType: 'supplier',
      entityId: supplierId,
      after: { rows: good.length },
    });
    return { rows: good.length, problems: [], saved: true };
  }

  // ---- one item ----

  async item(ctx: TenantContext, ingredientId: number) {
    await this.core.assertOn(ctx.shopId);
    const item = (await this.core.items(ctx.shopId, [ingredientId])).get(
      ingredientId,
    )!;
    const [units, choices, notes] = await Promise.all([
      this.core.pool(
        `SELECT id, name, factor FROM buyingunit WHERE shopId = ? AND ingredientId = ? ORDER BY factor`,
        [ctx.shopId, ingredientId],
      ),
      this.core.defaultSuppliers(ctx.shopId, [{ ingredientId, quantity: 1 }]),
      this.core.notes(ctx.shopId, null, [ingredientId]),
    ]);
    return {
      id: ingredientId,
      name: item.name as string,
      unit: item.unit as string,
      billPolicy: (item.billPolicy as string | null) ?? null,
      units,
      suppliers: choices.get(ingredientId) ?? [],
      notes,
    };
  }

  // Everything the shop can buy, with its units, for the forms: ingredients and the stock
  // of plain products.
  async items(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    const [items, units] = await Promise.all([
      this.core.pool(
        `SELECT i.id, i.name, i.unit, (i.shadowProductId IS NOT NULL OR i.shadowVariantId IS NOT NULL) AS product
         FROM ingredient i
         WHERE i.shopId = ? AND i.trackInventory = 1
         ORDER BY i.name, i.id LIMIT 20000`,
        [ctx.shopId],
      ),
      this.core.pool(
        `SELECT id, ingredientId, name, factor FROM buyingunit WHERE shopId = ? ORDER BY factor`,
        [ctx.shopId],
      ),
    ]);
    const of = new Map<
      number,
      { id: number; name: string; factor: number }[]
    >();
    for (const u of units) {
      const mine = of.get(u.ingredientId as number) ?? [];
      mine.push({
        id: u.id as number,
        name: u.name as string,
        factor: u.factor as number,
      });
      of.set(u.ingredientId as number, mine);
    }
    return items.map((i) => ({
      id: i.id as number,
      name: i.name as string,
      unit: i.unit as string,
      product: Boolean(i.product),
      units: of.get(i.id as number) ?? [],
    }));
  }

  async addUnit(ctx: TenantContext, ingredientId: number, dto: UnitDto) {
    await this.core.assertOn(ctx.shopId);
    await this.core.items(ctx.shopId, [ingredientId]);
    try {
      await this.db.execute(
        `INSERT INTO buyingunit (shopId, ingredientId, name, factor) VALUES (?, ?, ?, ?)`,
        [ctx.shopId, ingredientId, dto.name.trim(), dto.factor],
      );
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictException(
          'This item already has a unit with that name',
        );
      throw e;
    }
    await this.audit.logCtx(ctx, {
      action: 'buying.unit_added',
      entityType: 'ingredient',
      entityId: ingredientId,
      after: { ...dto },
    });
    return this.item(ctx, ingredientId);
  }

  // Old orders keep their own copy of the unit, so removing one changes nothing behind.
  async removeUnit(ctx: TenantContext, ingredientId: number, unitId: number) {
    await this.core.assertOn(ctx.shopId);
    const r = await this.db.execute(
      `DELETE FROM buyingunit WHERE id = ? AND ingredientId = ? AND shopId = ?`,
      [unitId, ingredientId, ctx.shopId],
    );
    if (!r.affectedRows) throw new NotFoundException('Unit not found');
    await this.audit.logCtx(ctx, {
      action: 'buying.unit_removed',
      entityType: 'ingredient',
      entityId: ingredientId,
      before: { unitId },
    });
    return this.item(ctx, ingredientId);
  }

  async savePolicy(
    ctx: TenantContext,
    ingredientId: number,
    dto: ItemPolicyDto,
  ) {
    await this.core.assertOn(ctx.shopId);
    await this.core.items(ctx.shopId, [ingredientId]);
    await this.db.execute(
      `INSERT INTO buyingitem (ingredientId, shopId, billPolicy) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE billPolicy = VALUES(billPolicy), updatedAt = CURRENT_TIMESTAMP(3)`,
      [ingredientId, ctx.shopId, dto.billPolicy],
    );
    await this.audit.logCtx(ctx, {
      action: 'buying.item_changed',
      entityType: 'ingredient',
      entityId: ingredientId,
      after: { ...dto },
    });
    return this.item(ctx, ingredientId);
  }

  // First choice first. The first one with a price is the default everywhere.
  async orderSuppliers(
    ctx: TenantContext,
    ingredientId: number,
    ids: number[],
  ) {
    await this.core.assertOn(ctx.shopId);
    await this.core.items(ctx.shopId, [ingredientId]);
    const wanted = [...new Set(ids)];
    await this.db.transaction(async (conn) => {
      const rows = await execOn(conn)(
        `SELECT supplierId FROM supplieritem WHERE shopId = ? AND ingredientId = ? ORDER BY id FOR UPDATE`,
        [ctx.shopId, ingredientId],
      );
      if (wanted.some((id) => !rows.some((r) => r.supplierId === id)))
        throw new NotFoundException('Supplier not found');
      for (const r of rows) {
        const at = wanted.indexOf(r.supplierId as number);
        await conn.query(
          `UPDATE supplieritem SET position = ? WHERE shopId = ? AND ingredientId = ? AND supplierId = ?`,
          [at < 0 ? null : at + 1, ctx.shopId, ingredientId, r.supplierId],
        );
      }
    });
    await this.audit.logCtx(ctx, {
      action: 'buying.suppliers_ordered',
      entityType: 'ingredient',
      entityId: ingredientId,
      after: { supplierIds: wanted },
    });
    return this.item(ctx, ingredientId);
  }

  // ---- notes ----

  async listNotes(
    ctx: TenantContext,
    supplierId?: number,
    items: number[] = [],
  ) {
    await this.core.assertOn(ctx.shopId);
    return this.core.notes(ctx.shopId, supplierId ?? null, items);
  }

  async addNote(ctx: TenantContext, dto: NoteDto) {
    await this.core.assertOn(ctx.shopId);
    if ((dto.supplierId === undefined) === (dto.ingredientId === undefined))
      throw new BadRequestException(
        'A note is about a supplier or about an item',
      );
    if (dto.supplierId)
      await this.suppliers.getOwned(ctx.shopId, dto.supplierId);
    if (dto.ingredientId) await this.core.items(ctx.shopId, [dto.ingredientId]);
    await this.db.execute(
      `INSERT INTO buyingnote (shopId, supplierId, ingredientId, kind, text, createdByUserId) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        ctx.shopId,
        dto.supplierId ?? null,
        dto.ingredientId ?? null,
        dto.kind,
        dto.text.trim(),
        ctx.userId,
      ],
    );
    await this.audit.logCtx(ctx, {
      action: 'buying.note_added',
      entityType: dto.supplierId ? 'supplier' : 'ingredient',
      entityId: dto.supplierId ?? dto.ingredientId,
      after: { kind: dto.kind, text: dto.text.trim() },
    });
    return this.core.notes(
      ctx.shopId,
      dto.supplierId ?? null,
      dto.ingredientId ? [dto.ingredientId] : [],
    );
  }

  async removeNote(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const [note] = await this.db.query<RowDataPacket[]>(
      `SELECT supplierId, ingredientId, text FROM buyingnote WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!note) throw new NotFoundException('Note not found');
    await this.db.execute(
      `DELETE FROM buyingnote WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    await this.audit.logCtx(ctx, {
      action: 'buying.note_removed',
      entityType: note.supplierId ? 'supplier' : 'ingredient',
      entityId: (note.supplierId ?? note.ingredientId) as number,
      before: { text: note.text as string },
    });
    return { ok: true };
  }
}

const definedOnly = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

const tail = (iban: string | null | undefined) =>
  iban ? `…${iban.slice(-4)}` : (iban ?? null);

// The check digits of an IBAN: catches a wrong or swapped digit.
export function validIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4))
    for (const d of /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55))
      rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
