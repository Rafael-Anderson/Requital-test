import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import {
  BuyingCoreService,
  execOn,
  inList,
  orderTotals,
  type WantedLine,
} from './buying-core.service';
import { assertDays } from './buying-catalogue.service';
import type { AgreementDto, OrderFromDto, TemplateDto } from './buying.dto';

type Row = RowDataPacket;

// Two ways to not type an order again: a price agreed for a period and a total quantity,
// and a list the shop orders often.
@Injectable()
export class BuyingPlansService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly suppliers: SuppliersService,
    private readonly orders: PurchaseOrdersService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
  ) {}

  // ---- agreements ----

  async agreements(ctx: TenantContext, supplierId?: number, id?: number) {
    await this.core.assertOn(ctx.shopId);
    const params: unknown[] = [ctx.shopId];
    if (supplierId) params.push(supplierId);
    if (id) params.push(id);
    const [heads, lines, today] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT a.*, DATE_FORMAT(a.startsOn, '%Y-%m-%d') AS startDay, DATE_FORMAT(a.endsOn, '%Y-%m-%d') AS endDay, s.name AS supplierName
         FROM supplieragreement a JOIN supplier s ON s.id = a.supplierId
         WHERE a.shopId = ? ${supplierId ? 'AND a.supplierId = ?' : ''} ${id ? 'AND a.id = ?' : ''}
         ORDER BY a.status = 'ended', a.endsOn, a.id LIMIT 200`,
        params as never[],
      ),
      this.db.query<Row[]>(
        `SELECT l.*, i.unit AS stockUnit,
                (SELECT COALESCE(SUM(CASE WHEN po.closedShortAt IS NULL THEN pl.quantityOrdered ELSE pl.quantityReceived END), 0)
                   FROM purchaseorderline pl JOIN purchaseorder po ON po.id = pl.poId
                  WHERE pl.agreementLineId = l.id AND po.status <> 'cancelled') AS used
         FROM supplieragreementline l JOIN supplieragreement a ON a.id = l.agreementId
         LEFT JOIN ingredient i ON i.id = l.ingredientId
         WHERE a.shopId = ? ${supplierId ? 'AND a.supplierId = ?' : ''} ${id ? 'AND a.id = ?' : ''} ORDER BY l.id`,
        params as never[],
      ),
      this.core.today(ctx.shopId),
    ]);
    if (id && !heads.length) throw new NotFoundException('Agreement not found');
    return heads.map((a) => ({
      id: a.id as number,
      number: a.number as string,
      title: (a.title as string | null) ?? null,
      supplierId: a.supplierId as number,
      supplierName: a.supplierName as string,
      currency: a.currency as string,
      startsOn: a.startDay as string,
      endsOn: a.endDay as string,
      note: (a.note as string | null) ?? null,
      state:
        a.status === 'ended'
          ? ('ended' as const)
          : (a.endDay as string) < today
            ? ('over' as const)
            : (a.startDay as string) > today
              ? ('later' as const)
              : ('running' as const),
      lines: lines
        .filter((l) => l.agreementId === a.id)
        .map((l) => {
          const factor = l.unitFactor as number;
          const agreed = (l.quantity as number) * factor;
          return {
            id: l.id as number,
            ingredientId: (l.ingredientId as number | null) ?? null,
            description: l.description as string,
            unitName: (l.unitName as string | null) ?? null,
            unitFactor: factor,
            stockUnit: (l.stockUnit as string | null) ?? null,
            quantity: l.quantity as number,
            price: trimDecimal(l.price as string),
            // In stock units: an order may use another unit than the agreement.
            agreed,
            used: Number(l.used),
            left: Math.max(0, agreed - Number(l.used)),
          };
        }),
    }));
  }

  async createAgreement(ctx: TenantContext, dto: AgreementDto) {
    await this.core.assertOn(ctx.shopId);
    assertDays(dto.startsOn, dto.endsOn);
    if (dto.endsOn < dto.startsOn)
      throw new BadRequestException('The last day is before the first day');
    const supplier = await this.suppliers.getOwned(ctx.shopId, dto.supplierId);
    const currency = dto.currency ?? supplier.currency;
    if (!currency) throw new BadRequestException('Choose the currency');
    const items = await this.core.items(
      ctx.shopId,
      dto.lines.map((l) => l.ingredientId),
    );
    const lines = await this.core.withUnits(ctx.shopId, dto.lines);
    if (new Set(lines.map((l) => l.ingredientId)).size !== lines.length)
      throw new BadRequestException('An item is on the list twice');
    const id = await this.db.transaction(async (conn) => {
      const [r] = await conn.query(
        `INSERT INTO supplieragreement (shopId, supplierId, number, title, currency, startsOn, endsOn, note, createdByUserId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          dto.supplierId,
          await this.core.nextNumber(conn, ctx.shopId, 'agreement'),
          dto.title?.trim() || null,
          currency,
          dto.startsOn,
          dto.endsOn,
          dto.note?.trim() || null,
          ctx.userId,
        ],
      );
      const agreementId = (r as { insertId: number }).insertId;
      for (const l of lines)
        await conn.query(
          `INSERT INTO supplieragreementline (shopId, agreementId, ingredientId, description, unitName, unitFactor, quantity, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            agreementId,
            l.ingredientId,
            items.get(l.ingredientId)!.name,
            l.unit.name,
            l.unit.factor,
            l.quantity,
            l.price,
          ],
        );
      return agreementId;
    });
    await this.log(ctx, 'supplieragreement', id, 'supplier_agreement.created', {
      supplierId: dto.supplierId,
      startsOn: dto.startsOn,
      endsOn: dto.endsOn,
    });
    return (await this.agreements(ctx, undefined, id))[0];
  }

  async endAgreement(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const r = await this.db.execute(
      `UPDATE supplieragreement SET status = 'ended', updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'active'`,
      [new Date(), id, ctx.shopId],
    );
    const [view] = await this.agreements(ctx, undefined, id);
    if (!r.affectedRows)
      throw new ConflictException('This agreement has already ended');
    await this.log(
      ctx,
      'supplieragreement',
      id,
      'supplier_agreement.ended',
      {},
    );
    return view;
  }

  // A draft order at the agreed prices. More than what is left is refused, checked with the
  // agreement's row held so two people cannot both take the last ones.
  async orderFromAgreement(ctx: TenantContext, id: number, dto: OrderFromDto) {
    const [a] = await this.agreements(ctx, undefined, id);
    if (a.state !== 'running')
      throw new ConflictException('This agreement is not running today');
    const outletId = await this.outlet(ctx, dto.outletId);
    if (!dto.lines?.length)
      throw new BadRequestException('Enter how many you want');
    if (new Set(dto.lines.map((l) => l.lineId)).size !== dto.lines.length)
      throw new BadRequestException('A line appears more than once');
    const wanted = dto.lines.map((w): WantedLine => {
      const l = a.lines.find((x) => x.id === w.lineId);
      if (!l || !l.ingredientId) throw new NotFoundException('Line not found');
      return {
        ingredientId: l.ingredientId,
        quantity: w.quantity,
        unit: { name: l.unitName, factor: l.unitFactor },
        agreementLineId: l.id,
      };
    });
    await this.core.assertNotBlocked(
      ctx.shopId,
      a.supplierId,
      wanted.map((w) => w.ingredientId),
    );
    const poId = await this.db.transaction(async (conn) => {
      await conn.query(
        `SELECT id FROM supplieragreement WHERE id = ? AND shopId = ? FOR UPDATE`,
        [id, ctx.shopId],
      );
      const [used] = await conn.query<Row[]>(
        `SELECT pl.agreementLineId AS id, SUM(CASE WHEN po.closedShortAt IS NULL THEN pl.quantityOrdered ELSE pl.quantityReceived END) AS used
         FROM purchaseorderline pl JOIN purchaseorder po ON po.id = pl.poId
         WHERE pl.shopId = ? AND pl.agreementLineId IN (${inList(wanted)}) AND po.status <> 'cancelled' GROUP BY pl.agreementLineId`,
        [ctx.shopId, ...wanted.map((w) => w.agreementLineId)],
      );
      for (const w of wanted) {
        const l = a.lines.find((x) => x.id === w.agreementLineId)!;
        const left =
          l.agreed - Number(used.find((u) => u.id === l.id)?.used ?? 0);
        if (w.quantity * l.unitFactor > left)
          throw new ConflictException(
            `Only ${Math.max(0, left)} ${l.stockUnit ?? ''} of "${l.description}" are left on this agreement`.replace(
              '  ',
              ' ',
            ),
          );
      }
      return this.draft(conn, ctx, {
        outletId,
        supplierId: a.supplierId,
        currency: a.currency,
        wanted,
        notes: `Agreement ${a.number}`,
      });
    });
    await this.log(ctx, 'purchaseorder', poId, 'purchase_order.created', {
      source: a.number,
    });
    return { id: poId };
  }

  // ---- templates ----

  async templates(ctx: TenantContext, id?: number) {
    await this.core.assertOn(ctx.shopId);
    const params: unknown[] = id ? [ctx.shopId, id] : [ctx.shopId];
    const [heads, lines] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT t.*, s.name AS supplierName FROM ordertemplate t JOIN supplier s ON s.id = t.supplierId WHERE t.shopId = ? ${id ? 'AND t.id = ?' : ''} ORDER BY t.name LIMIT 200`,
        params as never[],
      ),
      this.db.query<Row[]>(
        `SELECT l.*, i.name, i.unit AS stockUnit FROM ordertemplateline l JOIN ordertemplate t ON t.id = l.templateId JOIN ingredient i ON i.id = l.ingredientId
         WHERE t.shopId = ? ${id ? 'AND t.id = ?' : ''} ORDER BY l.id`,
        params as never[],
      ),
    ]);
    if (id && !heads.length) throw new NotFoundException('Template not found');
    return heads.map((t) => ({
      id: t.id as number,
      name: t.name as string,
      note: (t.note as string | null) ?? null,
      supplierId: t.supplierId as number,
      supplierName: t.supplierName as string,
      lines: lines
        .filter((l) => l.templateId === t.id)
        .map((l) => ({
          id: l.id as number,
          ingredientId: l.ingredientId as number,
          name: l.name as string,
          unitName: (l.unitName as string | null) ?? null,
          unitFactor: l.unitFactor as number,
          stockUnit: l.stockUnit as string,
          quantity: l.quantity as number,
        })),
    }));
  }

  async saveTemplate(ctx: TenantContext, dto: TemplateDto, id?: number) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, dto.supplierId);
    await this.core.items(
      ctx.shopId,
      dto.lines.map((l) => l.ingredientId),
    );
    const lines = await this.core.withUnits(ctx.shopId, dto.lines);
    if (new Set(lines.map((l) => l.ingredientId)).size !== lines.length)
      throw new BadRequestException('An item is on the list twice');
    const values = [
      dto.supplierId,
      dto.name.trim(),
      dto.note?.trim() || null,
      new Date(),
    ];
    let saved: number;
    try {
      saved = await this.db.transaction(async (conn) => {
        let tid = id;
        if (tid) {
          const [r] = await conn.query(
            `UPDATE ordertemplate SET supplierId = ?, name = ?, note = ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
            [...values, tid, ctx.shopId],
          );
          if (!(r as { affectedRows: number }).affectedRows)
            throw new NotFoundException('Template not found');
          await conn.query(
            `DELETE FROM ordertemplateline WHERE templateId = ? AND shopId = ?`,
            [tid, ctx.shopId],
          );
        } else {
          const [r] = await conn.query(
            `INSERT INTO ordertemplate (supplierId, name, note, updatedAt, shopId) VALUES (?, ?, ?, ?, ?)`,
            [...values, ctx.shopId],
          );
          tid = (r as { insertId: number }).insertId;
        }
        for (const l of lines)
          await conn.query(
            `INSERT INTO ordertemplateline (shopId, templateId, ingredientId, unitName, unitFactor, quantity) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              ctx.shopId,
              tid,
              l.ingredientId,
              l.unit.name,
              l.unit.factor,
              l.quantity,
            ],
          );
        return tid;
      });
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictException(
          'There is already a template with this name',
        );
      throw e;
    }
    await this.log(ctx, 'ordertemplate', saved, 'order_template.saved', {
      name: dto.name.trim(),
    });
    return (await this.templates(ctx, saved))[0];
  }

  async removeTemplate(ctx: TenantContext, id: number) {
    const [t] = await this.templates(ctx, id);
    await this.db.execute(
      `DELETE FROM ordertemplate WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    await this.log(ctx, 'ordertemplate', id, 'order_template.deleted', {
      name: t.name,
    });
    return { id };
  }

  // A draft at today's prices.
  async orderFromTemplate(ctx: TenantContext, id: number, dto: OrderFromDto) {
    const [t] = await this.templates(ctx, id);
    if (!t.lines.length) throw new ConflictException('This template is empty');
    const supplier = await this.suppliers.getOwned(ctx.shopId, t.supplierId);
    if (supplier.status !== 'active')
      throw new ConflictException('This supplier is archived');
    if (!supplier.currency)
      throw new BadRequestException('Set a currency on this supplier first');
    const outletId = await this.outlet(ctx, dto.outletId);
    await this.core.assertNotBlocked(
      ctx.shopId,
      t.supplierId,
      t.lines.map((l) => l.ingredientId),
    );
    const poId = await this.db.transaction((conn) =>
      this.draft(conn, ctx, {
        outletId,
        supplierId: t.supplierId,
        currency: supplier.currency!,
        wanted: t.lines.map((l) => ({
          ingredientId: l.ingredientId,
          quantity: l.quantity,
          unit: { name: l.unitName, factor: l.unitFactor },
        })),
        notes: t.note,
      }),
    );
    await this.log(ctx, 'purchaseorder', poId, 'purchase_order.created', {
      source: t.name,
    });
    return { id: poId };
  }

  // ---- shared ----

  async outlet(ctx: TenantContext, asked?: number) {
    const outletId = resolveOutletFilter(ctx, asked);
    if (!outletId) throw new BadRequestException('Choose the branch');
    const [o] = await this.db.query<Row[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, ctx.shopId],
    );
    if (!o) throw new NotFoundException('Branch not found');
    await this.branchRoles.assertPermission(
      ctx,
      outletId,
      'purchase_orders.manage',
    );
    return outletId;
  }

  async draft(
    conn: PoolConnection,
    ctx: TenantContext,
    p: {
      outletId: number;
      supplierId: number;
      currency: string;
      wanted: WantedLine[];
      notes: string | null;
    },
  ) {
    const lines = await this.core.priceLines(
      ctx.shopId,
      p.supplierId,
      p.currency,
      p.wanted,
      execOn(conn),
    );
    const { subtotal, taxTotal } = orderTotals(lines, p.currency);
    return this.orders.insertPurchaseOrder(conn, {
      shopId: ctx.shopId,
      userId: ctx.userId,
      outletId: p.outletId,
      supplierId: p.supplierId,
      currency: p.currency,
      subtotal,
      taxTotal,
      expectedAt: null,
      notes: p.notes,
      lines,
    });
  }

  private log(
    ctx: TenantContext,
    entityType: string,
    id: number,
    action: string,
    after: object,
  ) {
    return this.audit.logCtx(ctx, { action, entityType, entityId: id, after });
  }
}
