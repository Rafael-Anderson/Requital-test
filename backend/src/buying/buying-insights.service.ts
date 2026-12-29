import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { StorageService } from '../storage/storage.service';
import { normaliseScanUpload } from '../scan/scan-document';
import { BuyingCoreService, toUnits } from './buying-core.service';
import { BuyingPlansService } from './buying-plans.service';
import { SupplierBillsService } from './supplier-bills.service';
import { assertDays } from './buying-catalogue.service';
import {
  addDays,
  addMoney,
  daysBetween,
  suggestedQuantity,
} from './buying-rules';
import type {
  ComplaintDto,
  SuggestedOrdersDto,
  SuggestQueryDto,
} from './buying.dto';

type Row = RowDataPacket;

// What the shop's own numbers say: how much to order, how a supplier did, what to do next.
@Injectable()
export class BuyingInsightsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly plans: BuyingPlansService,
    private readonly bills: SupplierBillsService,
    private readonly suppliers: SuppliersService,
    private readonly storage: StorageService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
  ) {}

  // ---- how much to order ----

  // Everything the number is made of goes with it. Nothing is ordered by this.
  async suggest(ctx: TenantContext, q: SuggestQueryDto) {
    await this.core.assertOn(ctx.shopId);
    assertDays(q.from, q.to);
    const days = daysBetween(q.from, q.to) + 1;
    if (days < 1)
      throw new BadRequestException('The last day is before the first day');
    if (days > 400) throw new BadRequestException('Choose at most 400 days');
    const outletId = await this.plans.outlet(ctx, q.outletId);
    const rows = await this.db.query<Row[]>(
      // The shop's own days: a sale at one in the morning belongs to the day it is there.
      `SELECT i.id, i.name, i.unit, SUM(-m.delta) AS sold,
              COALESCE((SELECT stockQuantity FROM outletingredientstock WHERE outletId = ? AND ingredientId = i.id), 0) AS stock,
              (SELECT COALESCE(SUM(GREATEST(l.quantityOrdered - l.quantityReceived, 0)), 0) FROM purchaseorderline l JOIN purchaseorder po ON po.id = l.poId
                WHERE l.shopId = ? AND l.ingredientId = i.id AND po.outletId = ? AND po.status IN ('draft', 'sent', 'partially_received')) AS onOrder
       FROM stockmovement m JOIN ingredient i ON i.id = m.ingredientId
       WHERE m.shopId = ? AND m.outletId = ? AND m.type IN ('CONSUMED', 'RETURN')
         AND m.createdAt >= ? AND m.createdAt < ? AND i.trackInventory = 1
       GROUP BY i.id, i.name, i.unit HAVING sold > 0 ORDER BY i.name LIMIT 2000`,
      [
        outletId,
        ctx.shopId,
        outletId,
        ctx.shopId,
        outletId,
        ...(await this.window(ctx.shopId, q.from, addDays(q.to, 1))),
      ],
    );
    const needs = rows.map((r) => {
      const parts = {
        sold: Number(r.sold),
        days,
        cover: q.cover,
        stock: r.stock as number,
        onOrder: Number(r.onOrder),
      };
      return {
        ingredientId: r.id as number,
        name: r.name as string,
        unit: r.unit as string,
        ...parts,
        quantity: suggestedQuantity(parts),
      };
    });
    const choices = await this.core.defaultSuppliers(ctx.shopId, needs);
    return {
      outletId,
      from: q.from,
      to: q.to,
      days,
      cover: q.cover,
      items: needs.map((n) => ({
        ...n,
        suppliers: (choices.get(n.ingredientId) ?? []).map((s) => ({
          ...s,
          cost: s.cost === null ? null : String(s.cost),
          units: toUnits(
            Math.max(n.quantity, n.quantity ? (s.minOrderQty ?? 0) : 0),
            s.unitFactor,
          ),
        })),
      })),
    };
  }

  private async window(shopId: number, from: string, before: string) {
    const [s] = await this.db.query<Row[]>(
      `SELECT timezone FROM shop WHERE id = ?`,
      [shopId],
    );
    const tz = (s.timezone as string | null) || 'Asia/Dubai';
    return [startOfDay(from, tz), startOfDay(before, tz)];
  }

  // Drafts from the lines a person ticked, one per supplier and currency.
  async order(ctx: TenantContext, dto: SuggestedOrdersDto) {
    await this.core.assertOn(ctx.shopId);
    const outletId = await this.plans.outlet(ctx, dto.outletId);
    if (new Set(dto.lines.map((l) => l.ingredientId)).size !== dto.lines.length)
      throw new BadRequestException('An item is on the list twice');
    const choices = await this.core.defaultSuppliers(
      ctx.shopId,
      dto.lines.map((l) => ({
        ingredientId: l.ingredientId,
        quantity: l.quantity,
      })),
    );
    const groups = new Map<
      string,
      {
        supplierId: number;
        currency: string;
        lines: {
          ingredientId: number;
          quantity: number;
          unit: { name: string | null; factor: number };
        }[];
      }
    >();
    for (const l of dto.lines) {
      const s = choices
        .get(l.ingredientId)
        ?.find((x) => x.supplierId === l.supplierId);
      if (!s)
        throw new NotFoundException('Supplier not found for one of the items');
      if (!s.currency)
        throw new BadRequestException(
          'A price is needed for one of the items first',
        );
      const key = `${s.supplierId}|${s.currency}`;
      const g = groups.get(key) ?? {
        supplierId: s.supplierId,
        currency: s.currency,
        lines: [],
      };
      g.lines.push({
        ingredientId: l.ingredientId,
        quantity: toUnits(l.quantity, s.unitFactor),
        unit: { name: s.unitName, factor: s.unitFactor },
      });
      groups.set(key, g);
    }
    for (const g of groups.values())
      await this.core.assertNotBlocked(
        ctx.shopId,
        g.supplierId,
        g.lines.map((l) => l.ingredientId),
      );
    const made = await this.db.transaction(async (conn) => {
      const out: number[] = [];
      for (const g of groups.values())
        out.push(
          await this.plans.draft(conn, ctx, {
            outletId,
            supplierId: g.supplierId,
            currency: g.currency,
            wanted: g.lines,
            notes: null,
          }),
        );
      return out;
    });
    for (const id of made)
      await this.audit.logCtx(ctx, {
        action: 'purchase_order.created',
        entityType: 'purchaseorder',
        entityId: id,
        after: { source: 'suggested quantities' },
      });
    return { orders: made };
  }

  // ---- how a supplier did ----

  // Counts from the last twelve months, never a made-up mark. With few orders the screen
  // says so.
  async score(ctx: TenantContext, supplierId: number) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, supplierId);
    const pinned = isOutletPinned(ctx) ? ctx.outletId! : null;
    if (pinned)
      await this.branchRoles.assertPermission(
        ctx,
        pinned,
        'purchase_orders.view',
      );
    const [{ timezone }] = (await this.db.query<Row[]>(
      `SELECT timezone FROM shop WHERE id = ?`,
      [ctx.shopId],
    )) as { timezone: string | null }[] as [{ timezone: string | null }];
    const today = await this.core.today(ctx.shopId);
    const orders = await this.db.query<Row[]>(
      `SELECT id, status, DATE_FORMAT(expectedAt, '%Y-%m-%d') AS due, receivedAt, closedShortAt, sentAt
       FROM purchaseorder WHERE shopId = ? AND supplierId = ? ${pinned ? 'AND outletId = ?' : ''}
         AND status IN ('sent', 'partially_received', 'received') AND sentAt > NOW() - INTERVAL 365 DAY`,
      [ctx.shopId, supplierId, ...(pinned ? [pinned] : [])],
    );
    const dayOf = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone || 'Asia/Dubai',
      }).format(d);
    const due = orders.filter(
      (o) => o.due && (o.status === 'received' || (o.due as string) < today),
    );
    const onTime = due.filter(
      (o) =>
        o.status === 'received' &&
        !o.closedShortAt &&
        o.receivedAt &&
        dayOf(o.receivedAt as Date) <= (o.due as string),
    );
    const finished = orders.filter((o) => o.status === 'received');
    const prices = await this.db.query<Row[]>(
      `SELECT l.ingredientId, l.description, l.currency, l.unitCost, po.sentAt FROM purchaseorderline l JOIN purchaseorder po ON po.id = l.poId
       WHERE po.shopId = ? AND po.supplierId = ? ${pinned ? 'AND po.outletId = ?' : ''} AND l.ingredientId IS NOT NULL
         AND po.status IN ('sent', 'partially_received', 'received') AND po.sentAt > NOW() - INTERVAL 365 DAY ORDER BY po.sentAt, l.id`,
      [ctx.shopId, supplierId, ...(pinned ? [pinned] : [])],
    );
    const seen = new Map<
      string,
      { name: string; currency: string; first: number; last: number }
    >();
    for (const p of prices) {
      const key = `${p.ingredientId as number}|${p.currency as string}`;
      const s = seen.get(key);
      if (s) s.last = Number(p.unitCost);
      else
        seen.set(key, {
          name: p.description as string,
          currency: p.currency as string,
          first: Number(p.unitCost),
          last: Number(p.unitCost),
        });
    }
    const changed = [...seen.values()]
      .filter((s) => s.first !== s.last)
      .map((s) => ({
        name: s.name,
        currency: s.currency,
        from: String(s.first),
        to: String(s.last),
        percent: s.first
          ? Math.round(((s.last - s.first) / s.first) * 1000) / 10
          : null,
      }))
      .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
    const [c] = await this.db.query<Row[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(status = 'open'), 0) AS open FROM suppliercomplaint WHERE shopId = ? AND supplierId = ? AND createdAt > NOW() - INTERVAL 365 DAY`,
      [ctx.shopId, supplierId],
    );
    return {
      orders: orders.length,
      delivery: { due: due.length, onTime: onTime.length },
      short: {
        finished: finished.length,
        short: finished.filter((o) => o.closedShortAt).length,
      },
      prices: {
        items: seen.size,
        up: changed.filter((x) => Number(x.to) > Number(x.from)).length,
        down: changed.filter((x) => Number(x.to) < Number(x.from)).length,
        changes: changed.slice(0, 20),
      },
      complaints: { total: Number(c.n), open: Number(c.open) },
    };
  }

  // ---- complaints ----

  async complaints(ctx: TenantContext, supplierId?: number) {
    await this.core.assertOn(ctx.shopId);
    const pinned = isOutletPinned(ctx) ? ctx.outletId! : null;
    if (pinned)
      await this.branchRoles.assertPermission(
        ctx,
        pinned,
        'purchase_orders.view',
      );
    const rows = await this.db.query<Row[]>(
      `SELECT c.id, c.supplierId, s.name AS supplierName, c.poId, po.poNumber, c.text, c.status, c.result, c.createdAt, c.solvedAt,
              c.photoKey IS NOT NULL AS hasPhoto, u.name AS byName
       FROM suppliercomplaint c JOIN supplier s ON s.id = c.supplierId
       LEFT JOIN purchaseorder po ON po.id = c.poId LEFT JOIN user u ON u.id = c.createdByUserId
       WHERE c.shopId = ? ${supplierId ? 'AND c.supplierId = ?' : ''} ${pinned ? 'AND (po.outletId = ? OR (c.poId IS NULL AND c.createdByUserId = ?))' : ''}
       ORDER BY c.status = 'solved', c.id DESC LIMIT 200`,
      [
        ctx.shopId,
        ...(supplierId ? [supplierId] : []),
        ...(pinned ? [pinned, ctx.userId] : []),
      ],
    );
    return {
      complaints: rows.map((r) => ({ ...r, hasPhoto: Boolean(r.hasPhoto) })),
    };
  }

  async complain(
    ctx: TenantContext,
    dto: ComplaintDto,
    photo?: Express.Multer.File,
  ) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, dto.supplierId);
    if (dto.poId) {
      const [po] = await this.db.query<Row[]>(
        `SELECT outletId FROM purchaseorder WHERE id = ? AND shopId = ? AND supplierId = ?`,
        [dto.poId, ctx.shopId, dto.supplierId],
      );
      if (!po || (isOutletPinned(ctx) && po.outletId !== ctx.outletId))
        throw new NotFoundException('Order not found');
      await this.branchRoles.assertPermission(
        ctx,
        po.outletId as number,
        'purchase_orders.receive',
      );
    } else if (isOutletPinned(ctx))
      await this.branchRoles.assertPermission(
        ctx,
        ctx.outletId!,
        'purchase_orders.receive',
      );
    let key: string | null = null;
    if (photo) {
      const doc = await normaliseScanUpload(photo.buffer);
      if (doc.kind !== 'image') throw new BadRequestException('Upload a photo');
      key = await this.storage.savePrivate(
        ctx.shopId,
        'complaints',
        doc.buffer,
        'image',
      );
    }
    const r = await this.db.execute(
      `INSERT INTO suppliercomplaint (shopId, supplierId, poId, text, photoKey, createdByUserId) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        ctx.shopId,
        dto.supplierId,
        dto.poId ?? null,
        dto.text.trim(),
        key,
        ctx.userId,
      ],
    );
    await this.audit.logCtx(ctx, {
      action: 'supplier_complaint.created',
      entityType: 'supplier',
      entityId: dto.supplierId,
      after: { complaintId: r.insertId, poId: dto.poId ?? null },
    });
    return this.complaints(ctx, dto.supplierId);
  }

  private async complaint(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const [c] = await this.db.query<Row[]>(
      `SELECT c.*, po.outletId FROM suppliercomplaint c LEFT JOIN purchaseorder po ON po.id = c.poId WHERE c.id = ? AND c.shopId = ?`,
      [id, ctx.shopId],
    );
    if (
      !c ||
      (isOutletPinned(ctx) &&
        (c.poId
          ? c.outletId !== ctx.outletId
          : c.createdByUserId !== ctx.userId))
    )
      throw new NotFoundException('Complaint not found');
    return c;
  }

  async solve(ctx: TenantContext, id: number, result: string) {
    const c = await this.complaint(ctx, id);
    if (isOutletPinned(ctx))
      await this.branchRoles.assertPermission(
        ctx,
        ctx.outletId!,
        'purchase_orders.receive',
      );
    const r = await this.db.execute(
      `UPDATE suppliercomplaint SET status = 'solved', result = ?, solvedAt = ? WHERE id = ? AND shopId = ? AND status = 'open'`,
      [result.trim(), new Date(), id, ctx.shopId],
    );
    if (!r.affectedRows)
      throw new ConflictException('This complaint is already solved');
    await this.audit.logCtx(ctx, {
      action: 'supplier_complaint.solved',
      entityType: 'supplier',
      entityId: c.supplierId as number,
      after: { complaintId: id },
    });
    return this.complaints(ctx, c.supplierId as number);
  }

  async photo(ctx: TenantContext, id: number) {
    const c = await this.complaint(ctx, id);
    if (isOutletPinned(ctx))
      await this.branchRoles.assertPermission(
        ctx,
        ctx.outletId!,
        'purchase_orders.view',
      );
    if (!c.photoKey) throw new NotFoundException('File not found');
    return this.storage.readPrivate(
      ctx.shopId,
      'complaints',
      c.photoKey as string,
    );
  }

  // ---- what to do next ----

  async overview(ctx: TenantContext, asked?: number) {
    await this.core.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, asked);
    if (outletId)
      await this.branchRoles.assertPermission(
        ctx,
        outletId,
        'purchase_orders.view',
      );
    const today = await this.core.today(ctx.shopId);
    const at = outletId ? 'AND outletId = ?' : '';
    const here = [ctx.shopId, ...(outletId ? [outletId] : [])];
    const [orders, requests, unbilled, bills, looks] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT COALESCE(SUM(status = 'draft' AND approval = 'needed'), 0) AS toApprove,
                COALESCE(SUM(status = 'draft' AND (approval IS NULL OR approval <> 'needed')), 0) AS drafts,
                COALESCE(SUM(status IN ('sent', 'partially_received') AND expectedAt < ?), 0) AS late,
                COALESCE(SUM(status IN ('sent', 'partially_received') AND (expectedAt >= ? OR expectedAt IS NULL)), 0) AS coming
         FROM purchaseorder WHERE shopId = ? ${at}`,
        [today, today, ...here],
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(EXISTS (SELECT 1 FROM pricerequestsupplier a WHERE a.requestId = r.id AND a.status = 'answered')), 0) AS answered
         FROM pricerequest r WHERE shopId = ? ${at} AND status = 'sent'`,
        here,
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(DISTINCT po.id) AS n FROM purchaseorder po JOIN purchaseorderline l ON l.poId = po.id
         WHERE po.shopId = ? ${outletId ? 'AND po.outletId = ?' : ''} AND l.quantityReceived >
           (SELECT COALESCE(SUM(IF(b.kind = 'credit', -1, 1) * bl.stockQuantity), 0) FROM supplierbillline bl JOIN supplierbill b ON b.id = bl.billId
             WHERE bl.poLineId = l.id AND b.status = 'confirmed')`,
        here,
      ),
      this.db.query<Row[]>(
        `SELECT currency, status, kind, SUM(total - settled) AS open, COUNT(*) AS n,
                SUM(IF(status = 'confirmed' AND kind = 'bill' AND dueDate < ?, total - settled, 0)) AS overdue,
                SUM(status = 'confirmed' AND kind = 'bill' AND dueDate < ?) AS overdueCount,
                SUM(IF(status = 'confirmed' AND kind = 'bill' AND dueDate BETWEEN ? AND ?, total - settled, 0)) AS week,
                SUM(status = 'confirmed' AND kind = 'bill' AND dueDate BETWEEN ? AND ?) AS weekCount
         FROM supplierbill WHERE shopId = ? ${at} AND status IN ('draft', 'confirmed') AND settled < total GROUP BY currency, status, kind`,
        [
          today,
          today,
          today,
          addDays(today, 7),
          today,
          addDays(today, 7),
          ...here,
        ],
      ),
      this.bills.list(ctx, { show: 'look', outletId }),
    ]);
    const o = orders[0];
    const owed = bills.filter((b) => b.status === 'confirmed');
    return {
      today,
      toApprove: Number(o.toApprove),
      drafts: Number(o.drafts),
      late: Number(o.late),
      coming: Number(o.coming),
      requests: {
        open: Number(requests[0].n),
        answered: Number(requests[0].answered),
      },
      receivedNotBilled: Number(unbilled[0].n),
      billDrafts: bills
        .filter((b) => b.status === 'draft')
        .reduce((s, b) => s + Number(b.n), 0),
      needsLook: looks.bills.length,
      needsLookMore: looks.more,
      // One entry for each currency, never added together. Credit notes that are not used
      // yet are taken off.
      owed: [...new Set(owed.map((b) => b.currency as string))].map(
        (currency) => {
          const mine = owed.filter((b) => b.currency === currency);
          const bill = mine.find((b) => b.kind === 'bill');
          const credit = mine.find((b) => b.kind === 'credit');
          return {
            currency,
            open: String(
              addMoney(
                [Number(bill?.open ?? 0), -Number(credit?.open ?? 0)],
                currency,
              ),
            ),
            credit: trimDecimal((credit?.open as string | undefined) ?? '0'),
            bills: Number(bill?.n ?? 0),
            overdue: trimDecimal((bill?.overdue as string | undefined) ?? '0'),
            overdueCount: Number(bill?.overdueCount ?? 0),
            week: trimDecimal((bill?.week as string | undefined) ?? '0'),
            weekCount: Number(bill?.weekCount ?? 0),
          };
        },
      ),
    };
  }
}

// Midnight at the shop as a moment.
export function startOfDay(day: string, timezone: string): Date {
  const utc = new Date(`${day}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(utc);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const there = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
  );
  return new Date(utc.getTime() - (there - utc.getTime()));
}
