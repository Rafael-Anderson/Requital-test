import { noteForBooks } from '../books/book-note';
import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { isOutletPinned } from '../common/outlet-scope';
import { minorUnitFactor } from '../common/currency-minor-units';
import type { Permission } from '../common/permissions';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { StorageService } from '../storage/storage.service';
import { normaliseScanUpload } from '../scan/scan-document';
import { ScanService } from '../scan/scan.service';
import { ScanSettingsService } from '../scan/scan-settings.service';
import { findBestMatches } from '../scan/fuzzy-match';
import {
  BuyingCoreService,
  execOn,
  inList,
  type Exec,
} from './buying-core.service';
import { assertDays } from './buying-catalogue.service';
import {
  addDays,
  addMoney,
  checkLine,
  checkResult,
  lineMoney,
  netPrice,
  problemsKey,
  sameNumber,
  taxOn,
  type BillPolicy,
  type Problem,
} from './buying-rules';
import type { BillDto, ListBillsQueryDto } from './buying.dto';

type Row = RowDataPacket;
export type BillState =
  'draft' | 'void' | 'pay' | 'wait' | 'look' | 'paid' | 'credit';

export interface BillCheck {
  state: BillState;
  // A difference nobody has said yes to. Also on a bill that is already paid.
  needsLook: boolean;
  problems: Problem[];
}

export const hashOf = (problems: Problem[]) =>
  createHash('sha256').update(problemsKey(problems)).digest('hex');

const pays = (ctx: TenantContext) =>
  ctx.role === 'admin' || ctx.role === 'manager';
const DATES = `DATE_FORMAT(b.billDate, '%Y-%m-%d') AS billDay, DATE_FORMAT(b.dueDate, '%Y-%m-%d') AS dueDay`;
const PAGE = 50;

// Bills and credit notes from suppliers. What a person typed or a scan suggested is a
// draft until somebody confirms it; from then on only void and settle change it. The
// check against order and receipts is worked out when it is read, so goods that arrive
// tomorrow turn a "Wait" into a "Pay" by themselves.
@Injectable()
export class SupplierBillsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: BuyingCoreService,
    private readonly suppliers: SuppliersService,
    private readonly branchRoles: BranchRolesService,
    private readonly storage: StorageService,
    private readonly scan: ScanService,
    private readonly scanSettings: ScanSettingsService,
    private readonly audit: AuditLogService,
  ) {}

  // ---- who may see what ----

  // A bill for one branch follows that branch's rights. One for the whole shop is for the
  // people who see the whole shop.
  private async assertBranch(
    ctx: TenantContext,
    outletId: number | null,
    permission: Permission,
  ) {
    if (outletId === null) {
      if (isOutletPinned(ctx)) throw new NotFoundException('Bill not found');
      return;
    }
    if (isOutletPinned(ctx) && ctx.outletId !== outletId)
      throw new NotFoundException('Bill not found');
    await this.branchRoles.assertPermission(ctx, outletId, permission);
  }

  private async own(ctx: TenantContext, id: number, permission: Permission) {
    await this.core.assertOn(ctx.shopId);
    const [b] = await this.db.query<Row[]>(
      `SELECT b.*, ${DATES} FROM supplierbill b WHERE b.id = ? AND b.shopId = ?`,
      [id, ctx.shopId],
    );
    if (!b) throw new NotFoundException('Bill not found');
    await this.assertBranch(ctx, b.outletId as number | null, permission);
    return b;
  }

  // ---- the check ----

  async checks(
    shopId: number,
    bills: Row[],
    exec: Exec = this.core.pool,
  ): Promise<Map<number, BillCheck>> {
    const out = new Map<number, BillCheck>();
    const ids = bills
      .filter((b) => b.kind === 'bill')
      .map((b) => b.id as number);
    const lines = ids.length
      ? await exec(
          `SELECT bl.billId, bl.poLineId, bl.stockQuantity, bl.unitPrice, bl.quantity,
                  l.description, l.quantityOrdered, l.quantityReceived, l.unitCost, l.unitPrice AS orderUnitPrice,
                  l.unitFactor, l.discountPercent, l.billPolicy, po.status AS poStatus
           FROM supplierbillline bl
           JOIN purchaseorderline l ON l.id = bl.poLineId
           JOIN purchaseorder po ON po.id = l.poId
           WHERE bl.shopId = ? AND bl.billId IN (${inList(ids)}) ORDER BY bl.id`,
          [shopId, ...ids],
        )
      : [];
    const poLines = [...new Set(lines.map((l) => l.poLineId as number))];
    const all = poLines.length
      ? await exec(
          `SELECT bl.poLineId, bl.billId, bl.stockQuantity, b.kind, b.confirmedAt
           FROM supplierbillline bl JOIN supplierbill b ON b.id = bl.billId
           WHERE bl.shopId = ? AND bl.poLineId IN (${inList(poLines)}) AND b.status = 'confirmed'`,
          [shopId, ...poLines],
        )
      : [];
    const settings = await this.core.settings(shopId, exec);
    const at = (d: unknown) => (d ? new Date(d as Date).getTime() : Infinity);
    for (const b of bills) {
      const total = Number(b.total);
      if (b.status !== 'confirmed' && b.status !== 'draft') {
        out.set(b.id as number, {
          state: 'void',
          needsLook: false,
          problems: [],
        });
        continue;
      }
      if (b.kind === 'credit') {
        out.set(b.id as number, {
          state:
            b.status === 'draft'
              ? 'draft'
              : Number(b.settled) >= total
                ? 'paid'
                : 'credit',
          needsLook: false,
          problems: [],
        });
        continue;
      }
      const mine = lines.filter((l) => l.billId === b.id);
      const problems: Problem[] = [];
      for (const poLineId of new Set(mine.map((l) => l.poLineId as number))) {
        const group = mine.filter((l) => l.poLineId === poLineId);
        const own = group.reduce((s, l) => s + (l.stockQuantity as number), 0);
        // Bills that were confirmed before this one, and every credit note.
        const others = all
          .filter((x) => x.poLineId === poLineId && x.billId !== b.id)
          .filter(
            (x) =>
              x.kind === 'credit' ||
              at(x.confirmedAt) < at(b.confirmedAt) ||
              (at(x.confirmedAt) === at(b.confirmedAt) &&
                (x.billId as number) < (b.id as number)),
          )
          .reduce(
            (s, x) =>
              s + (x.kind === 'credit' ? -1 : 1) * (x.stockQuantity as number),
            0,
          );
        group.forEach((l, i) => {
          const factor = Number(l.stockQuantity) / Number(l.quantity);
          const found = checkLine(
            {
              description: l.description as string,
              ordered: l.quantityOrdered as number,
              received: l.quantityReceived as number,
              billed: i === 0 ? own + others : 0,
              policy:
                (l.billPolicy as BillPolicy | null) ?? settings.billPolicy,
              closed: l.poStatus === 'received' || l.poStatus === 'cancelled',
              orderPrice:
                l.orderUnitPrice === null
                  ? Number(l.unitCost)
                  : netPrice(
                      Number(l.orderUnitPrice),
                      Number(l.discountPercent ?? 0),
                    ) / ((l.unitFactor as number | null) ?? 1),
              billPrice: Number(l.unitPrice) / factor,
            },
            settings.priceTolerancePercent,
          );
          problems.push(...found);
        });
      }
      const accepted =
        b.lookedAtProblems !== null && b.lookedAtProblems === hashOf(problems);
      const result = checkResult(
        accepted ? problems.filter((p) => p.result !== 'look') : problems,
      );
      out.set(b.id as number, {
        state:
          b.status === 'draft'
            ? 'draft'
            : Number(b.settled) >= total
              ? 'paid'
              : result,
        needsLook: result === 'look',
        problems,
      });
    }
    return out;
  }

  private shape(b: Row, c: BillCheck) {
    const total = Number(b.total);
    return {
      id: b.id as number,
      number: b.number as string,
      supplierNumber: (b.supplierNumber as string | null) ?? null,
      supplierId: b.supplierId as number,
      supplierName: (b.supplierName as string | null) ?? null,
      outletId: (b.outletId as number | null) ?? null,
      kind: b.kind as 'bill' | 'credit',
      status: b.status as string,
      billDate: b.billDay as string,
      dueDate: (b.dueDay as string | null) ?? null,
      currency: b.currency as string,
      subtotal: trimDecimal(b.subtotal as string),
      taxTotal: trimDecimal(b.taxTotal as string),
      total: trimDecimal(b.total as string),
      settled: trimDecimal(b.settled as string),
      left: String(addMoney([total, -Number(b.settled)], b.currency as string)),
      ...c,
    };
  }

  // ---- reading ----

  async list(ctx: TenantContext, q: ListBillsQueryDto) {
    await this.core.assertOn(ctx.shopId);
    const show = q.show ?? 'open';
    const where = ['b.shopId = ?'];
    const params: unknown[] = [ctx.shopId];
    const outletId = isOutletPinned(ctx) ? ctx.outletId! : q.outletId;
    if (outletId) {
      if (isOutletPinned(ctx))
        await this.branchRoles.assertPermission(
          ctx,
          outletId,
          'purchase_orders.view',
        );
      where.push('b.outletId = ?');
      params.push(outletId);
    }
    if (q.supplierId) {
      where.push('b.supplierId = ?');
      params.push(q.supplierId);
    }
    if (q.q?.trim()) {
      const like = `%${q.q.trim().replace(/[\\%_]/g, '\\$&')}%`;
      where.push(
        '(b.number LIKE ? OR b.supplierNumber LIKE ? OR s.name LIKE ?)',
      );
      params.push(like, like, like);
    }
    if (show === 'draft') where.push(`b.status = 'draft'`);
    if (show === 'open')
      where.push(`b.status = 'confirmed' AND b.settled < b.total`);
    if (show === 'done')
      where.push(
        `(b.status = 'void' OR (b.status = 'confirmed' AND b.settled >= b.total))`,
      );
    // The check is not in the database, so the list to look at is narrowed first: bills
    // for an order, open ones and those of the last half year.
    if (show === 'look')
      where.push(
        `b.status = 'confirmed' AND b.kind = 'bill'
         AND (b.settled < b.total OR b.confirmedAt > NOW() - INTERVAL 183 DAY)
         AND EXISTS (SELECT 1 FROM supplierbillline bl WHERE bl.billId = b.id AND bl.poLineId IS NOT NULL)`,
      );
    const order =
      show === 'open'
        ? 'b.dueDate IS NULL, b.dueDate, b.id'
        : 'b.billDate DESC, b.id DESC';
    const page = q.page ?? 1;
    const rows = await this.db.query<Row[]>(
      `SELECT b.*, ${DATES}, s.name AS supplierName FROM supplierbill b JOIN supplier s ON s.id = b.supplierId
       WHERE ${where.join(' AND ')} ORDER BY ${order}
       ${show === 'look' ? 'LIMIT 2000' : `LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`}`,
      params as never[],
    );
    const checks = await this.checks(ctx.shopId, rows);
    let bills = rows.map((b) => this.shape(b, checks.get(b.id as number)!));
    if (show === 'look') {
      const looks = bills.filter((b) => b.needsLook);
      bills = looks.slice((page - 1) * PAGE, page * PAGE + 1);
    }
    return { bills: bills.slice(0, PAGE), more: bills.length > PAGE };
  }

  async detail(ctx: TenantContext, id: number) {
    const b = await this.own(ctx, id, 'purchase_orders.view');
    const [supplier, lines, files, payments, users, checks] = await Promise.all(
      [
        this.db.query<Row[]>(
          `SELECT s.name, s.status, d.paymentDays FROM supplier s LEFT JOIN supplierdetail d ON d.supplierId = s.id WHERE s.id = ? AND s.shopId = ?`,
          [b.supplierId, ctx.shopId],
        ),
        this.db.query<Row[]>(
          `SELECT bl.*, po.poNumber, l.quantityOrdered, l.quantityReceived, l.unitFactor AS orderFactor,
                l.unitCost AS orderUnitCost, l.unitPrice AS orderUnitPrice, l.discountPercent AS orderDiscount, l.lineTotal AS orderLineTotal,
                (SELECT COALESCE(SUM(IF(x.kind = 'credit', -1, 1) * xl.stockQuantity), 0) FROM supplierbillline xl JOIN supplierbill x ON x.id = xl.billId
                  WHERE xl.poLineId = bl.poLineId AND x.status = 'confirmed') AS billedAll,
                i.unit AS stockUnit
         FROM supplierbillline bl
         LEFT JOIN purchaseorderline l ON l.id = bl.poLineId
         LEFT JOIN purchaseorder po ON po.id = bl.poId
         LEFT JOIN ingredient i ON i.id = bl.ingredientId
         WHERE bl.billId = ? AND bl.shopId = ? ORDER BY bl.id`,
          [id, ctx.shopId],
        ),
        this.db.query<Row[]>(
          `SELECT id, name, createdAt, fileKey LIKE '%.pdf' AS isPdf FROM supplierbillfile WHERE billId = ? AND shopId = ? ORDER BY id`,
          [id, ctx.shopId],
        ),
        this.db.query<Row[]>(
          `SELECT p.id, p.number, p.method, p.direction, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS paidOn, p.reference, pp.amount
         FROM supplierpaymentpart pp JOIN supplierpayment p ON p.id = pp.paymentId
         WHERE (pp.billId = ? OR p.creditBillId = ?) AND pp.shopId = ? AND p.voidedAt IS NULL ORDER BY p.id`,
          [id, id, ctx.shopId],
        ),
        this.db.query<Row[]>(
          `SELECT id, name FROM user WHERE shopId = ? AND id IN (?, ?, ?)`,
          [
            ctx.shopId,
            b.createdByUserId,
            b.confirmedByUserId,
            b.lookedByUserId,
          ],
        ),
        this.checks(ctx.shopId, [b]),
      ],
    );
    const name = (u: unknown) =>
      (users.find((x) => x.id === u)?.name as string | undefined) ?? null;
    return {
      ...this.shape(
        { ...b, supplierName: supplier[0]?.name as string },
        checks.get(id)!,
      ),
      note: (b.note as string | null) ?? null,
      createdBy: name(b.createdByUserId),
      confirmedBy: name(b.confirmedByUserId),
      confirmedAt: b.confirmedAt as Date | null,
      looked: b.lookedAt
        ? {
            by: name(b.lookedByUserId),
            at: b.lookedAt as Date,
            note: b.lookedNote as string | null,
          }
        : null,
      voidReason: (b.voidReason as string | null) ?? null,
      lines: lines.map((l) => ({
        id: l.id as number,
        poId: (l.poId as number | null) ?? null,
        poNumber: (l.poNumber as string | null) ?? null,
        poLineId: (l.poLineId as number | null) ?? null,
        ingredientId: (l.ingredientId as number | null) ?? null,
        category: (l.category as string | null) ?? null,
        description: l.description as string,
        quantity: trimDecimal(l.quantity as string),
        unitName: (l.unitName as string | null) ?? null,
        stockUnit: (l.stockUnit as string | null) ?? null,
        stockQuantity: (l.stockQuantity as number | null) ?? null,
        unitPrice: trimDecimal(l.unitPrice as string),
        lineTotal: trimDecimal(l.lineTotal as string),
        taxKind: l.taxKind as string,
        taxRate: trimDecimal(l.taxRate as string),
        taxAmount: trimDecimal(l.taxAmount as string),
        // The three numbers next to each other, in stock units.
        ...(l.poLineId === null
          ? {}
          : {
              check: {
                ordered: l.quantityOrdered as number,
                received: l.quantityReceived as number,
                billed:
                  Number(l.billedAll) +
                  (b.status === 'draft' && b.kind === 'bill'
                    ? (l.stockQuantity as number)
                    : 0),
                orderPrice: String(
                  orderPriceFor(
                    l,
                    Number(l.stockQuantity) / Number(l.quantity),
                  ),
                ),
              },
            }),
      })),
      files: files.map((f) => ({
        id: f.id as number,
        name: f.name as string,
        isPdf: Boolean(f.isPdf),
        createdAt: f.createdAt as Date,
      })),
      payments: payments.map((p) => ({
        ...p,
        amount: trimDecimal(p.amount as string),
      })),
      mayPay: pays(ctx),
    };
  }

  // Everything billed for one order: its bills, and how many of each line.
  async forOrder(ctx: TenantContext, poId: number) {
    const rows = await this.db.query<Row[]>(
      `SELECT b.*, ${DATES}, s.name AS supplierName FROM supplierbill b JOIN supplier s ON s.id = b.supplierId
       WHERE b.shopId = ? AND b.id IN (SELECT billId FROM supplierbillline WHERE poId = ? AND shopId = ?) ORDER BY b.id`,
      [ctx.shopId, poId, ctx.shopId],
    );
    const lines = await this.db.query<Row[]>(
      `SELECT bl.poLineId, SUM(IF(b.kind = 'credit', -1, 1) * bl.stockQuantity) AS quantity
       FROM supplierbillline bl JOIN supplierbill b ON b.id = bl.billId
       WHERE bl.poId = ? AND bl.shopId = ? AND b.status = 'confirmed' GROUP BY bl.poLineId`,
      [poId, ctx.shopId],
    );
    const checks = await this.checks(ctx.shopId, rows);
    return {
      bills: rows.map((b) => this.shape(b, checks.get(b.id as number)!)),
      lines: new Map(
        lines.map((l) => [
          l.poLineId as number,
          { quantity: Number(l.quantity) },
        ]),
      ),
    };
  }

  // What is still to be billed on a supplier's orders: the lines a new bill starts from.
  async toBill(ctx: TenantContext, supplierId: number, poId?: number) {
    await this.core.assertOn(ctx.shopId);
    await this.suppliers.getOwned(ctx.shopId, supplierId);
    const pinned = isOutletPinned(ctx) ? ctx.outletId! : null;
    if (pinned)
      await this.branchRoles.assertPermission(
        ctx,
        pinned,
        'purchase_orders.view',
      );
    const rows = await this.openLines(ctx.shopId, supplierId, pinned, poId);
    return rows.filter((r) => r.toBill > 0 || poId);
  }

  private async openLines(
    shopId: number,
    supplierId: number,
    outletId: number | null,
    poId?: number,
  ) {
    const rows = await this.db.query<Row[]>(
      `SELECT l.*, po.poNumber, po.status AS poStatus, po.outletId, i.unit AS stockUnit,
              (SELECT COALESCE(SUM(IF(b.kind = 'credit', -1, 1) * bl.stockQuantity), 0) FROM supplierbillline bl JOIN supplierbill b ON b.id = bl.billId
                WHERE bl.poLineId = l.id AND b.status IN ('draft', 'confirmed')) AS billed
       FROM purchaseorder po JOIN purchaseorderline l ON l.poId = po.id
       LEFT JOIN ingredient i ON i.id = l.ingredientId
       WHERE po.shopId = ? AND po.supplierId = ? AND po.status IN ('sent', 'partially_received', 'received')
         ${outletId ? 'AND po.outletId = ?' : ''} ${poId ? 'AND po.id = ?' : 'AND po.createdAt > NOW() - INTERVAL 365 DAY'}
       ORDER BY po.id DESC, l.id LIMIT 500`,
      [
        shopId,
        supplierId,
        ...(outletId ? [outletId] : []),
        ...(poId ? [poId] : []),
      ],
    );
    const settings = await this.core.settings(shopId);
    return rows.map((l) => {
      const factor = (l.unitFactor as number | null) ?? 1;
      const policy = (l.billPolicy as BillPolicy | null) ?? settings.billPolicy;
      const most =
        policy === 'received' || l.poStatus === 'received'
          ? (l.quantityReceived as number)
          : Math.max(l.quantityOrdered as number, l.quantityReceived as number);
      const toBill = Math.max(0, most - Number(l.billed));
      // Whole boxes only as boxes; a part of a box is billed by the piece.
      const whole = toBill % factor === 0;
      return {
        poId: l.poId as number,
        poNumber: l.poNumber as string,
        outletId: l.outletId as number,
        poLineId: l.id as number,
        ingredientId: (l.ingredientId as number | null) ?? null,
        description: l.description as string,
        supplierSku: (l.supplierSku as string | null) ?? null,
        currency: l.currency as string,
        unitName: factor > 1 ? (l.unitName as string) : null,
        unitFactor: factor,
        stockUnit: (l.stockUnit as string | null) ?? null,
        ordered: l.quantityOrdered as number,
        received: l.quantityReceived as number,
        billed: Number(l.billed),
        toBill,
        quantity: String(
          whole
            ? toBill / factor
            : Math.round((toBill / factor) * 10_000) / 10_000,
        ),
        unitPrice: String(orderPriceFor(l, factor)),
        taxRate: trimDecimal(l.taxRate as string | null),
      };
    });
  }

  // ---- the paper ----

  // Keeps the file and says what the reader makes of it. Nothing is a bill until a person
  // saved and confirmed it.
  async read(
    ctx: TenantContext,
    file: Express.Multer.File,
    supplierId?: number,
  ) {
    await this.core.assertOn(ctx.shopId);
    if (isOutletPinned(ctx))
      await this.branchRoles.assertPermission(
        ctx,
        ctx.outletId!,
        'purchase_orders.manage',
      );
    const input = await normaliseScanUpload(file.buffer);
    const key = await this.storage.savePrivate(
      ctx.shopId,
      'supplier-bills',
      input.buffer,
      input.kind,
    );
    const name = (file.originalname || 'bill')
      .replace(/[\r\n"\\/]/g, ' ')
      .slice(0, 191);
    const saved = await this.db.execute(
      `INSERT INTO supplierbillfile (shopId, fileKey, name, uploadedByUserId) VALUES (?, ?, ?, ?)`,
      [ctx.shopId, key, name, ctx.userId],
    );
    const settings = await this.scanSettings.findOne(ctx);
    const read = await this.scan.readDocument(
      ctx,
      input,
      settings.aiScanningEnabled,
    );
    const doc = read.extraction.document;
    const suppliers = await this.db.query<Row[]>(
      `SELECT id, name, currency FROM supplier WHERE shopId = ? AND status = 'active'`,
      [ctx.shopId],
    );
    const guess =
      suppliers.find((s) => s.id === supplierId) ??
      suppliers.find(
        (s) =>
          s.id ===
          findBestMatches(
            doc?.supplierName ?? '',
            suppliers.map((x) => ({
              id: x.id as number,
              type: 'ingredient',
              name: x.name as string,
            })),
            1,
            0.6,
          )[0]?.id,
      );
    const open = guess
      ? await this.openLines(
          ctx.shopId,
          guess.id as number,
          isOutletPinned(ctx) ? ctx.outletId! : null,
        )
      : [];
    const used = new Set<number>();
    const day = await this.core.today(ctx.shopId);
    const date =
      doc?.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(doc.invoiceDate)
        ? doc.invoiceDate
        : null;
    return {
      file: { id: saved.insertId, name, isPdf: input.kind === 'pdf' },
      read: read.aiSkippedReason === null,
      message: read.aiSkippedMessage ?? read.basicScannerMessage,
      supplier: guess
        ? { id: guess.id as number, name: guess.name as string }
        : null,
      supplierNameOnPaper: doc?.supplierName ?? null,
      supplierNumber: doc?.invoiceNumber ?? null,
      billDate: date && date <= addDays(day, 1) ? date : null,
      currency: doc?.currency ?? (guess?.currency as string | null) ?? null,
      total: doc?.total ?? null,
      tax: doc?.tax ?? null,
      sameNumber:
        guess && doc?.invoiceNumber
          ? await this.duplicate(
              ctx.shopId,
              guess.id as number,
              doc.invoiceNumber,
            )
          : null,
      lines: read.extraction.lines.map((l) => {
        const best = findBestMatches(
          l.name,
          open
            .filter((o) => !used.has(o.poLineId) && o.toBill > 0)
            .map((o) => ({
              id: o.poLineId,
              type: 'ingredient' as const,
              name: o.description,
            })),
          1,
          0.6,
        )[0];
        if (best) used.add(best.id);
        const line = open.find((o) => o.poLineId === best?.id) ?? null;
        return {
          description: l.name,
          quantity: l.quantity,
          unitPrice:
            l.unitPrice ??
            (l.lineTotal !== null && l.lineTotal !== undefined && l.quantity
              ? Math.round((l.lineTotal / l.quantity) * 10_000) / 10_000
              : null),
          order: line,
        };
      }),
    };
  }

  async file(ctx: TenantContext, fileId: number) {
    await this.core.assertOn(ctx.shopId);
    const [f] = await this.db.query<Row[]>(
      `SELECT * FROM supplierbillfile WHERE id = ? AND shopId = ?`,
      [fileId, ctx.shopId],
    );
    if (!f) throw new NotFoundException('File not found');
    if (f.billId)
      await this.own(ctx, f.billId as number, 'purchase_orders.view');
    else if (!pays(ctx) && f.uploadedByUserId !== ctx.userId)
      throw new NotFoundException('File not found');
    const { bytes, type } = await this.storage.readPrivate(
      ctx.shopId,
      'supplier-bills',
      f.fileKey as string,
    );
    return { bytes, type, name: f.name as string };
  }

  private async duplicate(
    shopId: number,
    supplierId: number,
    number: string,
    except = 0,
    exec = this.core.pool,
  ) {
    const key = sameNumber(number);
    if (!key) return null;
    const rows = await exec(
      `SELECT id, number, supplierNumber FROM supplierbill
       WHERE shopId = ? AND supplierId = ? AND status <> 'void' AND supplierNumber IS NOT NULL AND id <> ?`,
      [shopId, supplierId, except],
    );
    const hit = rows.find(
      (r) => sameNumber(r.supplierNumber as string) === key,
    );
    return hit ? { id: hit.id as number, number: hit.number as string } : null;
  }

  // ---- writing ----

  async save(ctx: TenantContext, dto: BillDto, id?: number) {
    await this.core.assertOn(ctx.shopId);
    if (id) {
      const was = await this.own(ctx, id, 'purchase_orders.manage');
      if (was.status !== 'draft')
        throw new ConflictException('Only a draft can be changed');
    }
    assertDays(dto.billDate, dto.dueDate);
    if (dto.billDate > addDays(await this.core.today(ctx.shopId), 1))
      throw new BadRequestException('The date of the bill is in the future');
    if (dto.dueDate && dto.dueDate < dto.billDate)
      throw new BadRequestException('The bill is due before its own date');
    await this.suppliers.getOwned(ctx.shopId, dto.supplierId);

    const lines = await this.resolve(ctx, dto);
    const outlets = new Set(
      lines.flatMap((l) => (l.outletId ? [l.outletId] : [])),
    );
    // Without a choice: the branch its orders are for, when there is only one.
    const outletId = isOutletPinned(ctx)
      ? ctx.outletId!
      : dto.outletId !== undefined
        ? dto.outletId
        : outlets.size === 1
          ? [...outlets][0]
          : null;
    if (outletId !== null) {
      const [o] = await this.db.query<Row[]>(
        `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
        [outletId, ctx.shopId],
      );
      if (!o) throw new NotFoundException('Branch not found');
      if ([...outlets].some((x) => x !== outletId))
        throw new BadRequestException(
          'A line belongs to an order of another branch. Choose "whole shop" for a bill over several branches.',
        );
    }
    await this.assertBranch(ctx, outletId, 'purchase_orders.manage');

    const subtotal = addMoney(
      lines.map((l) => l.lineTotal),
      dto.currency,
    );
    let taxTotal = addMoney(
      lines.filter((l) => l.taxKind === 'standard').map((l) => l.taxAmount),
      dto.currency,
    );
    if (dto.taxTotal !== undefined && dto.taxTotal !== taxTotal) {
      const factor = minorUnitFactor(dto.currency);
      const off = Math.round((dto.taxTotal - taxTotal) * factor);
      const last = lines.filter((l) => l.taxKind === 'standard').at(-1);
      // Suppliers round per line or per bill. More than that is a different tax.
      if (!last || Math.abs(off) > Math.max(5, lines.length))
        throw new BadRequestException(
          `The tax on the paper is ${dto.taxTotal}, the lines make ${taxTotal}. Check the lines.`,
        );
      last.taxAmount = addMoney([last.taxAmount, off / factor], dto.currency);
      taxTotal = addMoney([taxTotal, off / factor], dto.currency);
    }
    const [terms] = await this.db.query<Row[]>(
      `SELECT paymentDays FROM supplierdetail WHERE supplierId = ? AND shopId = ?`,
      [dto.supplierId, ctx.shopId],
    );
    const days = (terms?.paymentDays as number | null | undefined) ?? null;
    const dueDate =
      dto.dueDate ??
      (dto.dueDate === undefined && dto.kind === 'bill' && days !== null
        ? addDays(dto.billDate, days)
        : null);
    const values = {
      supplierId: dto.supplierId,
      outletId,
      kind: dto.kind,
      supplierNumber: dto.supplierNumber?.trim() || null,
      billDate: dto.billDate,
      dueDate,
      currency: dto.currency,
      subtotal,
      taxTotal,
      total: addMoney([subtotal, taxTotal], dto.currency),
      note: dto.note?.trim() || null,
      updatedAt: new Date(),
    };

    const billId = await this.db.transaction(async (conn) => {
      await this.assertNumberIsNew(conn, ctx.shopId, dto, id);
      let bill = id;
      if (bill) {
        const cols = Object.keys(values);
        const [r] = await conn.query(
          `UPDATE supplierbill SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND shopId = ? AND status = 'draft'`,
          [...Object.values(values), bill, ctx.shopId],
        );
        if (!(r as { affectedRows: number }).affectedRows)
          throw new ConflictException('Only a draft can be changed');
        await conn.query(
          `DELETE FROM supplierbillline WHERE billId = ? AND shopId = ?`,
          [bill, ctx.shopId],
        );
      } else {
        const all = {
          ...values,
          shopId: ctx.shopId,
          number: await this.core.nextNumber(conn, ctx.shopId, 'bill'),
          createdByUserId: ctx.userId,
        };
        const [r] = await conn.query(
          `INSERT INTO supplierbill (${Object.keys(all).join(', ')}) VALUES (${inList(Object.keys(all))})`,
          Object.values(all),
        );
        bill = (r as { insertId: number }).insertId;
      }
      for (const l of lines)
        await conn.query(
          `INSERT INTO supplierbillline (shopId, billId, poId, poLineId, ingredientId, category, description, quantity, unitName, stockQuantity, unitPrice, lineTotal, taxKind, taxRate, taxAmount)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            bill,
            l.poId,
            l.poLineId,
            l.ingredientId,
            l.category,
            l.description,
            l.quantity,
            l.unitName,
            l.stockQuantity,
            l.unitPrice,
            l.lineTotal,
            l.taxKind,
            l.taxRate,
            l.taxAmount,
          ],
        );
      for (const fileId of new Set(dto.fileIds ?? [])) {
        const [r] = await conn.query(
          `UPDATE supplierbillfile SET billId = ? WHERE id = ? AND shopId = ? AND (billId IS NULL OR billId = ?)
           ${pays(ctx) ? '' : 'AND uploadedByUserId = ?'}`,
          [bill, fileId, ctx.shopId, bill, ...(pays(ctx) ? [] : [ctx.userId])],
        );
        if (!(r as { affectedRows: number }).affectedRows) {
          const [there] = await conn.query<Row[]>(
            `SELECT id FROM supplierbillfile WHERE id = ? AND shopId = ? AND billId = ?`,
            [fileId, ctx.shopId, bill],
          );
          if (!there.length) throw new NotFoundException('File not found');
        }
      }
      return bill;
    });
    await this.log(
      ctx,
      billId,
      id ? 'supplier_bill.changed' : 'supplier_bill.created',
      {
        supplierId: dto.supplierId,
        kind: dto.kind,
        total: values.total,
        currency: dto.currency,
      },
    );
    return this.detail(ctx, billId);
  }

  // Two people typing the same paper at once: the supplier's row makes the second wait.
  private async assertNumberIsNew(
    conn: PoolConnection,
    shopId: number,
    dto: {
      supplierId: number;
      supplierNumber?: string | null;
      sameNumberIsFine?: boolean;
    },
    id?: number,
  ) {
    await conn.query(
      `SELECT id FROM supplier WHERE id = ? AND shopId = ? FOR UPDATE`,
      [dto.supplierId, shopId],
    );
    if (!dto.supplierNumber?.trim() || dto.sameNumberIsFine) return;
    const other = await this.duplicate(
      shopId,
      dto.supplierId,
      dto.supplierNumber,
      id,
      execOn(conn),
    );
    if (other)
      throw new ConflictException({
        statusCode: 409,
        code: 'duplicate_bill',
        message: `This supplier already has a bill with this number (${other.number}).`,
        billId: other.id,
      });
  }

  private async resolve(ctx: TenantContext, dto: BillDto) {
    const poLineIds = [
      ...new Set(dto.lines.flatMap((l) => (l.poLineId ? [l.poLineId] : []))),
    ];
    const poLines = poLineIds.length
      ? await this.db.query<Row[]>(
          `SELECT l.*, po.supplierId, po.outletId, po.status AS poStatus, po.poNumber FROM purchaseorderline l JOIN purchaseorder po ON po.id = l.poId
           WHERE l.shopId = ? AND l.id IN (${inList(poLineIds)})`,
          [ctx.shopId, ...poLineIds],
        )
      : [];
    await this.core.items(
      ctx.shopId,
      dto.lines.flatMap((l) =>
        l.ingredientId && !l.poLineId ? [l.ingredientId] : [],
      ),
    );
    return dto.lines.map((l, i) => {
      const where = `Line ${i + 1}`;
      const po = l.poLineId ? poLines.find((p) => p.id === l.poLineId) : null;
      let stockQuantity: number | null = null;
      if (l.poLineId) {
        if (!po || (isOutletPinned(ctx) && po.outletId !== ctx.outletId))
          throw new NotFoundException('Order line not found');
        if (po.supplierId !== dto.supplierId)
          throw new BadRequestException(
            `${where} is from another supplier's order`,
          );
        if (po.currency !== dto.currency)
          throw new BadRequestException(
            `${where}: the order ${po.poNumber as string} is in ${po.currency as string}`,
          );
        if (po.poStatus === 'draft' || po.poStatus === 'cancelled')
          throw new BadRequestException(
            `${where}: the order ${po.poNumber as string} was not sent`,
          );
        const exact = l.quantity * ((po.unitFactor as number | null) ?? 1);
        stockQuantity = Math.round(exact);
        // 0.3333 of a box of 12 is 4 stems.
        if (stockQuantity < 1 || Math.abs(exact - stockQuantity) > 0.01)
          throw new BadRequestException(
            `${where}: the quantity does not make whole pieces`,
          );
      }
      if (
        l.taxKind !== 'standard' &&
        l.taxKind !== 'reverse' &&
        l.taxRate !== 0
      )
        throw new BadRequestException(
          `${where}: there is no tax rate for this kind of tax`,
        );
      if (l.taxKind === 'standard' && l.taxRate === 0)
        throw new BadRequestException(
          `${where}: enter the tax rate, or choose zero-rated`,
        );
      const lineTotal = lineMoney(l.quantity, l.unitPrice, 0, dto.currency);
      return {
        poId: (po?.poId as number | undefined) ?? null,
        poLineId: l.poLineId ?? null,
        outletId: (po?.outletId as number | undefined) ?? null,
        ingredientId: po
          ? (po.ingredientId as number | null)
          : (l.ingredientId ?? null),
        category: po || l.ingredientId ? null : (l.category ?? 'other'),
        description: l.description.trim(),
        quantity: l.quantity,
        unitName: (po?.unitName as string | null | undefined) ?? null,
        stockQuantity,
        unitPrice: l.unitPrice,
        lineTotal,
        taxKind: l.taxKind,
        taxRate: l.taxRate,
        // Reverse charge: worked out for the tax return, never part of what is paid.
        taxAmount: taxOn(lineTotal, l.taxRate, dto.currency),
      };
    });
  }

  async confirm(ctx: TenantContext, id: number, sameNumberIsFine = false) {
    const b = await this.own(ctx, id, 'purchase_orders.manage');
    await this.db.transaction(async (conn) => {
      await this.assertNumberIsNew(
        conn,
        ctx.shopId,
        {
          supplierId: b.supplierId as number,
          supplierNumber: b.supplierNumber as string | null,
          sameNumberIsFine,
        },
        id,
      );
      const [r] = await conn.query(
        // The total is what the person saw. Another change in between is not confirmed.
        `UPDATE supplierbill SET status = 'confirmed', confirmedAt = ?, confirmedByUserId = ?, updatedAt = ?
         WHERE id = ? AND shopId = ? AND status = 'draft' AND updatedAt = ?`,
        [new Date(), ctx.userId, new Date(), id, ctx.shopId, b.updatedAt],
      );
      if (!(r as { affectedRows: number }).affectedRows)
        throw new ConflictException(
          'This bill was changed or confirmed by somebody else. Open it again.',
        );
      await noteForBooks(conn, ctx.shopId, 'supplierbill', id, 'confirmed');
    });
    await this.log(ctx, id, 'supplier_bill.confirmed', {
      total: trimDecimal(b.total as string),
      currency: b.currency as string,
    });
    return this.detail(ctx, id);
  }

  async void(ctx: TenantContext, id: number, reason: string) {
    const b = await this.own(ctx, id, 'purchase_orders.manage');
    if (b.status === 'confirmed' && !pays(ctx))
      throw new ForbiddenException(
        'Ask an admin or a manager to void a confirmed bill',
      );
    const voided = await this.db.transaction(async (conn) => {
      const [r] = await conn.query(
        `UPDATE supplierbill SET status = 'void', voidedAt = ?, voidReason = ?, updatedAt = ?
         WHERE id = ? AND shopId = ? AND status IN ('draft', 'confirmed') AND settled = 0`,
        [new Date(), reason.trim(), new Date(), id, ctx.shopId],
      );
      if (!(r as { affectedRows: number }).affectedRows) return false;
      await noteForBooks(conn, ctx.shopId, 'supplierbill', id, 'voided');
      return true;
    });
    if (!voided)
      throw new ConflictException(
        b.status === 'void'
          ? 'This bill is already void'
          : 'Money is already recorded on this bill. Void the payment first.',
      );
    await this.log(ctx, id, 'supplier_bill.voided', { reason: reason.trim() });
    return this.detail(ctx, id);
  }

  // "I looked, it is fine." Counts for the differences that are there now; a new one asks
  // again.
  async looked(ctx: TenantContext, id: number, note?: string) {
    const b = await this.own(ctx, id, 'purchase_orders.manage');
    if (!pays(ctx))
      throw new ForbiddenException(
        'Ask an admin or a manager to accept a difference',
      );
    const check = (await this.checks(ctx.shopId, [b])).get(id)!;
    if (!check.needsLook) return this.detail(ctx, id);
    await this.db.execute(
      `UPDATE supplierbill SET lookedByUserId = ?, lookedAt = ?, lookedNote = ?, lookedAtProblems = ? WHERE id = ? AND shopId = ?`,
      [
        ctx.userId,
        new Date(),
        note?.trim() || null,
        hashOf(check.problems),
        id,
        ctx.shopId,
      ],
    );
    await this.log(ctx, id, 'supplier_bill.difference_accepted', {
      problems: check.problems.map((p) => `${p.line}: ${p.text}`),
      note: note?.trim() || null,
    });
    return this.detail(ctx, id);
  }

  private log(ctx: TenantContext, id: number, action: string, after: object) {
    return this.audit.logCtx(ctx, {
      action,
      entityType: 'supplierbill',
      entityId: id,
      after,
    });
  }
}

// The order's price for one of `factor` pieces, after discount.
function orderPriceFor(l: Row, factor: number): number {
  const unitPrice = (l.orderUnitPrice ?? l.unitPrice) as string | null;
  const isBillLine = 'orderUnitPrice' in l;
  const orderFactor = Number((isBillLine ? l.orderFactor : l.unitFactor) ?? 1);
  const discount = Number(
    (isBillLine ? l.orderDiscount : l.discountPercent) ?? 0,
  );
  const cost = Number(isBillLine ? l.orderUnitCost : l.unitCost);
  const price =
    (isBillLine ? l.orderUnitPrice : unitPrice) === null
      ? cost * factor
      : (netPrice(Number(unitPrice), discount) / orderFactor) * factor;
  return Math.round(price * 10_000) / 10_000;
}
