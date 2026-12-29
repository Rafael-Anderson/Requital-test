import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import type { Permission } from '../common/permissions';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import {
  BuyingCoreService,
  execOn,
  inList,
  orderTotals,
} from './buying-core.service';
import { BuyingPapersService } from './buying-papers.service';
import { assertDays } from './buying-catalogue.service';
import { addDays, addMoney, lineMoney } from './buying-rules';
import type {
  ChooseDto,
  ListByOutletQueryDto,
  PriceRequestDto,
  SendPaperDto,
  SupplierAnswerDto,
} from './buying.dto';

type Row = RowDataPacket;

// "What would you charge for this?" to one supplier or several, their answers side by
// side, and the order that comes out of it.
@Injectable()
export class PriceRequestsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly orders: PurchaseOrdersService,
    private readonly papers: BuyingPapersService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
  ) {}

  private async own(ctx: TenantContext, id: number, permission: Permission) {
    await this.core.assertOn(ctx.shopId);
    const [r] = await this.db.query<Row[]>(
      `SELECT *, DATE_FORMAT(answerBy, '%Y-%m-%d') AS answerDay FROM pricerequest WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!r || (isOutletPinned(ctx) && r.outletId !== ctx.outletId))
      throw new NotFoundException('Request not found');
    await this.branchRoles.assertPermission(
      ctx,
      r.outletId as number,
      permission,
    );
    return r;
  }

  async list(ctx: TenantContext, q: ListByOutletQueryDto) {
    await this.core.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, q.outletId);
    if (outletId)
      await this.branchRoles.assertPermission(
        ctx,
        outletId,
        'purchase_orders.view',
      );
    const rows = await this.db.query<Row[]>(
      `SELECT r.id, r.number, r.status, r.outletId, DATE_FORMAT(r.answerBy, '%Y-%m-%d') AS answerBy, r.createdAt,
              (SELECT COUNT(*) FROM pricerequestline l WHERE l.requestId = r.id) AS items,
              (SELECT COUNT(*) FROM pricerequestsupplier a WHERE a.requestId = r.id) AS asked,
              (SELECT COUNT(*) FROM pricerequestsupplier a WHERE a.requestId = r.id AND a.answeredAt IS NOT NULL) AS answered,
              (SELECT GROUP_CONCAT(s.name ORDER BY s.name SEPARATOR ', ') FROM pricerequestsupplier a JOIN supplier s ON s.id = a.supplierId WHERE a.requestId = r.id) AS suppliers
       FROM pricerequest r WHERE r.shopId = ? ${outletId ? 'AND r.outletId = ?' : ''}
       ${q.supplierId ? 'AND EXISTS (SELECT 1 FROM pricerequestsupplier a WHERE a.requestId = r.id AND a.supplierId = ?)' : ''}
       ORDER BY FIELD(r.status, 'draft', 'sent') = 0, r.id DESC LIMIT 200`,
      [
        ctx.shopId,
        ...(outletId ? [outletId] : []),
        ...(q.supplierId ? [q.supplierId] : []),
      ],
    );
    return {
      requests: rows.map((r) => ({
        ...r,
        items: Number(r.items),
        asked: Number(r.asked),
        answered: Number(r.answered),
      })),
    };
  }

  async save(ctx: TenantContext, dto: PriceRequestDto, id?: number) {
    await this.core.assertOn(ctx.shopId);
    if (id) await this.own(ctx, id, 'purchase_orders.manage');
    assertDays(dto.answerBy);
    const outletId = resolveOutletFilter(ctx, dto.outletId);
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
    const supplierIds = [...new Set(dto.supplierIds)];
    const suppliers = await this.db.query<Row[]>(
      `SELECT id, status, name FROM supplier WHERE shopId = ? AND id IN (${inList(supplierIds)})`,
      [ctx.shopId, ...supplierIds],
    );
    if (suppliers.length !== supplierIds.length)
      throw new NotFoundException('Supplier not found');
    const archived = suppliers.find((s) => s.status !== 'active');
    if (archived)
      throw new ConflictException(`${archived.name as string} is archived`);
    const items = await this.core.items(
      ctx.shopId,
      dto.lines.map((l) => l.ingredientId),
    );
    const lines = await this.core.withUnits(ctx.shopId, dto.lines);
    if (new Set(lines.map((l) => l.ingredientId)).size !== lines.length)
      throw new BadRequestException('An item is on the list twice');
    const values = [
      outletId,
      dto.answerBy ?? null,
      dto.note?.trim() || null,
      new Date(),
    ];
    const requestId = await this.db.transaction(async (conn) => {
      let rid = id;
      if (rid) {
        const [r] = await conn.query(
          `UPDATE pricerequest SET outletId = ?, answerBy = ?, note = ?, updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'draft'`,
          [...values, rid, ctx.shopId],
        );
        if (!(r as { affectedRows: number }).affectedRows)
          throw new ConflictException(
            'Only a request that was not sent can be changed',
          );
        await conn.query(
          `DELETE FROM pricerequestline WHERE requestId = ? AND shopId = ?`,
          [rid, ctx.shopId],
        );
        await conn.query(
          `DELETE FROM pricerequestsupplier WHERE requestId = ? AND shopId = ?`,
          [rid, ctx.shopId],
        );
      } else {
        const [r] = await conn.query(
          `INSERT INTO pricerequest (outletId, answerBy, note, updatedAt, shopId, number, createdByUserId) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            ...values,
            ctx.shopId,
            await this.core.nextNumber(conn, ctx.shopId, 'request'),
            ctx.userId,
          ],
        );
        rid = (r as { insertId: number }).insertId;
      }
      for (const l of lines)
        await conn.query(
          `INSERT INTO pricerequestline (shopId, requestId, ingredientId, description, unitName, unitFactor, quantity) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            rid,
            l.ingredientId,
            items.get(l.ingredientId)!.name,
            l.unit.name,
            l.unit.factor,
            l.quantity,
          ],
        );
      for (const s of supplierIds)
        await conn.query(
          `INSERT INTO pricerequestsupplier (shopId, requestId, supplierId) VALUES (?, ?, ?)`,
          [ctx.shopId, rid, s],
        );
      return rid;
    });
    await this.log(
      ctx,
      requestId,
      id ? 'price_request.changed' : 'price_request.created',
      {
        suppliers: supplierIds.length,
        items: lines.length,
      },
    );
    return this.detail(ctx, requestId);
  }

  // The answers side by side. A total is only shown for a supplier who priced every line,
  // and totals in different currencies are never ranked against each other.
  async detail(ctx: TenantContext, id: number) {
    const r = await this.own(ctx, id, 'purchase_orders.view');
    const [lines, asked, quotes, orders] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT l.*, i.unit AS stockUnit FROM pricerequestline l LEFT JOIN ingredient i ON i.id = l.ingredientId WHERE l.requestId = ? AND l.shopId = ? ORDER BY l.id`,
        [id, ctx.shopId],
      ),
      this.db.query<Row[]>(
        `SELECT a.*, s.name, s.currency AS usualCurrency,
                (SELECT c.email FROM suppliercontact c WHERE c.supplierId = s.id AND c.email IS NOT NULL ORDER BY c.isPrimary DESC, c.id LIMIT 1) AS email
         FROM pricerequestsupplier a JOIN supplier s ON s.id = a.supplierId WHERE a.requestId = ? AND a.shopId = ? ORDER BY a.id`,
        [id, ctx.shopId],
      ),
      this.db.query<Row[]>(
        `SELECT q.* FROM pricerequestquote q JOIN pricerequestsupplier a ON a.id = q.askedId WHERE a.requestId = ? AND q.shopId = ?`,
        [id, ctx.shopId],
      ),
      this.db.query<Row[]>(
        `SELECT id, poNumber, supplierId, status FROM purchaseorder WHERE requestId = ? AND shopId = ? ORDER BY id`,
        [id, ctx.shopId],
      ),
    ]);
    const answers = asked.map((a) => {
      const currency = (a.currency as string | null) ?? null;
      const own = quotes.filter((q) => q.askedId === a.id);
      const prices = lines.flatMap((l) => {
        const q = own.find((x) => x.lineId === l.id);
        if (!q || !currency) return [];
        return [
          {
            lineId: l.id as number,
            price: trimDecimal(q.price as string),
            discountPercent: trimDecimal(q.discountPercent as string),
            total: String(
              lineMoney(
                l.quantity as number,
                Number(q.price),
                Number(q.discountPercent),
                currency,
              ),
            ),
          },
        ];
      });
      const complete = lines.length > 0 && prices.length === lines.length;
      const goods =
        currency && prices.length
          ? addMoney(
              prices.map((p) => Number(p.total)),
              currency,
            )
          : null;
      return {
        supplierId: a.supplierId as number,
        supplierName: a.name as string,
        email: (a.email as string | null) ?? null,
        usualCurrency: (a.usualCurrency as string | null) ?? null,
        status: a.status as string,
        sentHow: (a.sentHow as string | null) ?? null,
        sentAt: (a.sentAt as Date | null) ?? null,
        answeredAt: (a.answeredAt as Date | null) ?? null,
        currency,
        leadTimeDays: (a.leadTimeDays as number | null) ?? null,
        freight: trimDecimal(a.freight as string | null),
        note: (a.note as string | null) ?? null,
        prices,
        complete,
        total:
          goods === null || !currency
            ? null
            : String(addMoney([goods, Number(a.freight ?? 0)], currency)),
      };
    });
    // The lowest price of a line, only among answers in one currency.
    const oneCurrency =
      new Set(answers.filter((a) => a.prices.length).map((a) => a.currency))
        .size === 1;
    const best = oneCurrency
      ? lines.map((l) => {
          const all = answers.flatMap((a) =>
            a.prices
              .filter((p) => p.lineId === l.id)
              .map((p) => ({
                supplierId: a.supplierId,
                total: Number(p.total),
              })),
          );
          all.sort((x, y) => x.total - y.total);
          return {
            lineId: l.id as number,
            supplierId: all[0]?.supplierId ?? null,
          };
        })
      : [];
    return {
      id: r.id as number,
      number: r.number as string,
      status: r.status as string,
      outletId: r.outletId as number,
      answerBy: (r.answerDay as string | null) ?? null,
      late:
        r.status === 'sent' &&
        r.answerDay !== null &&
        (r.answerDay as string) < (await this.core.today(ctx.shopId)),
      note: (r.note as string | null) ?? null,
      createdAt: r.createdAt as Date,
      lines: lines.map((l) => ({
        id: l.id as number,
        ingredientId: (l.ingredientId as number | null) ?? null,
        description: l.description as string,
        unitName: (l.unitName as string | null) ?? null,
        unitFactor: l.unitFactor as number,
        stockUnit: (l.stockUnit as string | null) ?? null,
        quantity: l.quantity as number,
      })),
      answers,
      best,
      orders,
    };
  }

  // One supplier's copy goes out by email or is printed. The request counts as sent from
  // the first one.
  async send(
    ctx: TenantContext,
    id: number,
    supplierId: number,
    dto: SendPaperDto,
  ) {
    const r = await this.own(ctx, id, 'purchase_orders.manage');
    if (r.status !== 'draft' && r.status !== 'sent')
      throw new ConflictException('This request is finished');
    const [asked] = await this.db.query<Row[]>(
      `SELECT id FROM pricerequestsupplier WHERE requestId = ? AND supplierId = ? AND shopId = ?`,
      [id, supplierId, ctx.shopId],
    );
    if (!asked) throw new NotFoundException('Supplier not found');
    if (dto.how === 'email')
      await this.papers.queue(ctx, {
        paper: 'request',
        id,
        supplierId,
        email: dto.email!,
        message: dto.message,
      });
    await this.db.execute(
      `UPDATE pricerequestsupplier SET sentHow = ?, sentAt = ? WHERE id = ? AND shopId = ?`,
      [dto.how, new Date(), asked.id as number, ctx.shopId],
    );
    await this.db.execute(
      `UPDATE pricerequest SET status = 'sent', sentAt = ?, updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'draft'`,
      [new Date(), new Date(), id, ctx.shopId],
    );
    await this.log(ctx, id, 'price_request.sent', { supplierId, how: dto.how });
    return this.detail(ctx, id);
  }

  async pdf(ctx: TenantContext, id: number, supplierId: number) {
    await this.own(ctx, id, 'purchase_orders.view');
    return this.papers.request(ctx.shopId, id, supplierId);
  }

  // What the supplier said, typed by staff.
  async answer(
    ctx: TenantContext,
    id: number,
    supplierId: number,
    dto: SupplierAnswerDto,
  ) {
    await this.own(ctx, id, 'purchase_orders.manage');
    if (!dto.declined && !dto.prices.length)
      throw new BadRequestException('Enter at least one price');
    await this.db.transaction(async (conn) => {
      const asked = await this.lockAsked(conn, ctx.shopId, id, supplierId);
      if (!dto.declined && !dto.currency)
        throw new BadRequestException('Choose the currency of these prices');
      const [lines] = await conn.query<Row[]>(
        `SELECT id FROM pricerequestline WHERE requestId = ? AND shopId = ?`,
        [id, ctx.shopId],
      );
      const known = new Set(lines.map((l) => l.id as number));
      if (dto.prices.some((p) => !known.has(p.lineId)))
        throw new NotFoundException('Line not found');
      if (new Set(dto.prices.map((p) => p.lineId)).size !== dto.prices.length)
        throw new BadRequestException('A line appears more than once');
      await conn.query(
        `UPDATE pricerequestsupplier SET status = ?, currency = ?, leadTimeDays = ?, freight = ?, note = ?, answeredAt = ? WHERE id = ? AND shopId = ?`,
        [
          dto.declined ? 'declined' : 'answered',
          dto.declined ? null : dto.currency,
          dto.leadTimeDays ?? null,
          dto.declined ? null : (dto.freight ?? null),
          dto.note?.trim() || null,
          new Date(),
          asked,
          ctx.shopId,
        ],
      );
      await conn.query(
        `DELETE FROM pricerequestquote WHERE askedId = ? AND shopId = ?`,
        [asked, ctx.shopId],
      );
      if (!dto.declined)
        for (const p of dto.prices)
          await conn.query(
            `INSERT INTO pricerequestquote (shopId, lineId, askedId, price, discountPercent) VALUES (?, ?, ?, ?, ?)`,
            [ctx.shopId, p.lineId, asked, p.price, p.discountPercent ?? 0],
          );
      // An answer by phone to a request that never left the shop counts as sent.
      await conn.query(
        `UPDATE pricerequest SET status = 'sent', sentAt = COALESCE(sentAt, ?), updatedAt = ? WHERE id = ? AND shopId = ?`,
        [new Date(), new Date(), id, ctx.shopId],
      );
    });
    await this.log(ctx, id, 'price_request.answered', {
      supplierId,
      declined: dto.declined,
    });
    return this.detail(ctx, id);
  }

  // The request row first, then the supplier's: an answer cannot slip in while the order is
  // being made from the old one.
  private async lockAsked(
    conn: PoolConnection,
    shopId: number,
    id: number,
    supplierId: number,
  ) {
    const [rows] = await conn.query<Row[]>(
      `SELECT status FROM pricerequest WHERE id = ? AND shopId = ? FOR UPDATE`,
      [id, shopId],
    );
    if (!['draft', 'sent'].includes(rows[0].status as string))
      throw new ConflictException('This request is finished');
    const [asked] = await conn.query<Row[]>(
      `SELECT id FROM pricerequestsupplier WHERE requestId = ? AND supplierId = ? AND shopId = ? FOR UPDATE`,
      [id, supplierId, shopId],
    );
    if (!asked.length) throw new NotFoundException('Supplier not found');
    return asked[0].id as number;
  }

  // Makes one draft order for each chosen supplier.
  async choose(ctx: TenantContext, id: number, dto: ChooseDto) {
    const request = await this.own(ctx, id, 'purchase_orders.manage');
    if (new Set(dto.choices.map((c) => c.lineId)).size !== dto.choices.length)
      throw new BadRequestException('Choose one supplier for each item');
    const view = await this.detail(ctx, id);
    const today = await this.core.today(ctx.shopId);
    const bySupplier = new Map<number, number[]>();
    for (const c of dto.choices)
      bySupplier.set(c.supplierId, [
        ...(bySupplier.get(c.supplierId) ?? []),
        c.lineId,
      ]);
    for (const [supplierId, lineIds] of bySupplier)
      await this.core.assertNotBlocked(
        ctx.shopId,
        supplierId,
        view.lines.flatMap((l) =>
          lineIds.includes(l.id) && l.ingredientId ? [l.ingredientId] : [],
        ),
      );
    const made = await this.db.transaction(async (conn) => {
      const [r] = await conn.query(
        `UPDATE pricerequest SET status = 'ordered', updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'sent' AND updatedAt = ?`,
        [new Date(), id, ctx.shopId, request.updatedAt],
      );
      if (!(r as { affectedRows: number }).affectedRows)
        throw new ConflictException(
          'This request is not waiting for a choice. Somebody may have ordered already.',
        );
      const out: { id: number; supplierId: number }[] = [];
      for (const [supplierId, lineIds] of bySupplier) {
        const [asked] = await conn.query<Row[]>(
          `SELECT * FROM pricerequestsupplier WHERE requestId = ? AND supplierId = ? AND shopId = ? AND status = 'answered' FOR UPDATE`,
          [id, supplierId, ctx.shopId],
        );
        if (!asked.length) throw new NotFoundException('Answer not found');
        const currency = asked[0].currency as string;
        const [quotes] = await conn.query<Row[]>(
          `SELECT q.*, l.ingredientId, l.description, l.unitName, l.unitFactor, l.quantity FROM pricerequestquote q JOIN pricerequestline l ON l.id = q.lineId
           WHERE q.askedId = ? AND q.shopId = ? AND q.lineId IN (${inList(lineIds)}) ORDER BY l.id`,
          [asked[0].id, ctx.shopId, ...lineIds],
        );
        if (quotes.length !== lineIds.length)
          throw new BadRequestException(
            'This supplier gave no price for one of the items',
          );
        if (quotes.some((q) => q.ingredientId === null))
          throw new ConflictException(
            'An item was deleted since the request was made',
          );
        const lines = await this.core.priceLines(
          ctx.shopId,
          supplierId,
          currency,
          quotes.map((q) => ({
            ingredientId: q.ingredientId as number,
            quantity: q.quantity as number,
            unit: {
              name: q.unitName as string | null,
              factor: q.unitFactor as number,
            },
            price: Number(q.price),
            discountPercent: Number(q.discountPercent),
          })),
          execOn(conn),
        );
        const { subtotal, taxTotal } = orderTotals(lines, currency);
        const lead = asked[0].leadTimeDays as number | null;
        out.push({
          supplierId,
          id: await this.orders.insertPurchaseOrder(conn, {
            shopId: ctx.shopId,
            userId: ctx.userId,
            outletId: request.outletId as number,
            supplierId,
            currency,
            subtotal,
            taxTotal,
            expectedAt: lead === null ? null : addDays(today, lead),
            notes: null,
            lines,
            requestId: id,
          }),
        });
        if (dto.keepPrices)
          await this.keep(conn, ctx.shopId, supplierId, currency, lead, quotes);
      }
      if (dto.closeOthers)
        await conn.query(
          `UPDATE pricerequestsupplier SET status = 'closed' WHERE requestId = ? AND shopId = ? AND status IN ('asked', 'answered') AND supplierId NOT IN (${inList([...bySupplier.keys()])})`,
          [id, ctx.shopId, ...bySupplier.keys()],
        );
      return out;
    });
    await this.log(ctx, id, 'price_request.ordered', {
      orders: made,
      closeOthers: dto.closeOthers,
    });
    return { orders: made, request: await this.detail(ctx, id) };
  }

  private async keep(
    conn: PoolConnection,
    shopId: number,
    supplierId: number,
    currency: string,
    lead: number | null,
    quotes: Row[],
  ) {
    for (const q of quotes) {
      const key = [
        shopId,
        supplierId,
        q.ingredientId as number,
        q.unitFactor as number,
        currency,
      ];
      const [r] = await conn.query(
        `UPDATE supplierprice SET price = ?, discountPercent = ?, leadTimeDays = COALESCE(?, leadTimeDays), unitName = ?, updatedAt = ?
         WHERE shopId = ? AND supplierId = ? AND ingredientId = ? AND unitFactor = ? AND currency = ? AND minQuantity = 1 AND validFrom IS NULL AND validTo IS NULL`,
        [
          q.price as string,
          q.discountPercent as string,
          lead,
          q.unitName as string | null,
          new Date(),
          ...key,
        ],
      );
      if (!(r as { affectedRows: number }).affectedRows)
        await conn.query(
          `INSERT INTO supplierprice (shopId, supplierId, ingredientId, unitFactor, currency, unitName, minQuantity, price, discountPercent, leadTimeDays, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
          [
            ...key,
            q.unitName as string | null,
            q.price as string,
            q.discountPercent as string,
            lead,
            new Date(),
          ],
        );
      await conn.query(
        `INSERT IGNORE INTO supplieritem (shopId, supplierId, ingredientId, updatedAt) VALUES (?, ?, ?, ?)`,
        [shopId, supplierId, q.ingredientId, new Date()],
      );
    }
  }

  async cancel(ctx: TenantContext, id: number) {
    await this.own(ctx, id, 'purchase_orders.manage');
    const r = await this.db.execute(
      `UPDATE pricerequest SET status = 'cancelled', updatedAt = ? WHERE id = ? AND shopId = ? AND status IN ('draft', 'sent')`,
      [new Date(), id, ctx.shopId],
    );
    if (!r.affectedRows)
      throw new ConflictException('This request is already finished');
    await this.log(ctx, id, 'price_request.cancelled', {});
    return this.detail(ctx, id);
  }

  private log(ctx: TenantContext, id: number, action: string, after: object) {
    return this.audit.logCtx(ctx, {
      action,
      entityType: 'pricerequest',
      entityId: id,
      after,
    });
  }
}
