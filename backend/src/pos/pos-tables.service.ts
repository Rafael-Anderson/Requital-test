import { randomUUID } from 'crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import type {
  PosfloorRow,
  PostableRow,
  PostablineRow,
  PostabRow,
} from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { isOutletPinned } from '../common/outlet-scope';
import { MAX_ORDER_LINES, MAX_ORDER_UNITS } from '../common/order-limits';
import type { TenantContext } from '../common/tenant-context';
import { PosAccessService } from './pos-access.service';
import { PosTabsService, posProblem } from './pos-tabs.service';
import {
  PLAN_HEIGHT,
  PLAN_WIDTH,
  type OpenTableDto,
  type PlanDto,
  type SplitTabDto,
} from './pos.dto';

type Table = PostableRow & RowDataPacket;
type Tab = PostabRow & RowDataPacket;
type Line = PostablineRow & RowDataPacket;

// Rooms, tables and which bill sits where. Locks are always taken in the same order,
// tables first (by id) and then bills (by id), so two waiters can never block each other.
@Injectable()
export class PosTablesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly tabs: PosTabsService,
    private readonly auditLog: AuditLogService,
  ) {}

  async plan(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const [floors, tables] = await Promise.all([
      this.db.query<(PosfloorRow & RowDataPacket)[]>(
        `SELECT * FROM posfloor WHERE shopId = ? AND outletId = ? AND removedAt IS NULL ORDER BY sortOrder, id`,
        [ctx.shopId, outletId],
      ),
      this.db.query<Table[]>(
        `SELECT * FROM postable WHERE shopId = ? AND outletId = ? AND removedAt IS NULL ORDER BY id`,
        [ctx.shopId, outletId],
      ),
    ]);
    return {
      outletId,
      floors: floors.map((f) => ({
        id: f.id,
        name: f.name,
        tables: tables
          .filter((t) => t.floorId === f.id)
          .map(({ id, name, seats, shape, x, y, w, h, bookable }) => ({
            id,
            name,
            seats,
            shape,
            x,
            y,
            w,
            h,
            bookable: Boolean(bookable),
          })),
      })),
    };
  }

  // The whole plan of one branch. A table that is left out is taken away, unless somebody
  // is sitting at it.
  async savePlan(ctx: TenantContext, dto: PlanDto) {
    const outletId = await this.access.outlet(ctx, dto.outletId);
    const names = new Set<string>();
    for (const f of dto.floors)
      for (const t of f.tables) {
        const name = t.name.trim().toLowerCase();
        if (!name) throw new BadRequestException('Give every table a name');
        if (names.has(name))
          throw new BadRequestException(
            `Two tables are called ${t.name.trim()}`,
          );
        names.add(name);
        if (t.x + t.w > PLAN_WIDTH || t.y + t.h > PLAN_HEIGHT)
          throw new BadRequestException(
            `Table ${t.name.trim()} is outside the plan`,
          );
      }
    await this.db.transaction(async (conn) => {
      // One plan at a time for a branch.
      await conn.query(
        `SELECT id FROM outlet WHERE id = ? AND shopId = ? FOR UPDATE`,
        [outletId, ctx.shopId],
      );
      const [oldTables] = await conn.query<Table[]>(
        `SELECT * FROM postable WHERE shopId = ? AND outletId = ? AND removedAt IS NULL ORDER BY id FOR UPDATE`,
        [ctx.shopId, outletId],
      );
      const [oldFloors] = await conn.query<(PosfloorRow & RowDataPacket)[]>(
        `SELECT * FROM posfloor WHERE shopId = ? AND outletId = ? AND removedAt IS NULL`,
        [ctx.shopId, outletId],
      );
      const kept = new Set(
        dto.floors.flatMap((f) =>
          f.tables.flatMap((t) => (t.id ? [t.id] : [])),
        ),
      );
      const floorIds = new Set(dto.floors.flatMap((f) => (f.id ? [f.id] : [])));
      if (
        [...kept].some((id) => !oldTables.some((t) => t.id === id)) ||
        [...floorIds].some((id) => !oldFloors.some((f) => f.id === id))
      )
        throw posProblem(
          'pos_plan_changed',
          'Somebody else has changed this plan. Open it again.',
        );
      const gone = oldTables.filter((t) => !kept.has(t.id));
      const busy = await this.billsAt(
        conn,
        gone.map((t) => t.id),
      );
      if (busy.length) {
        const name = gone.find((t) => t.id === busy[0].tableId)!.name;
        throw posProblem(
          'pos_table_busy',
          `Table ${name} has an open bill. Finish it first.`,
        );
      }
      if (gone.length)
        await conn.query(
          `UPDATE postable SET removedAt = NOW(3) WHERE shopId = ? AND id IN (?)`,
          [ctx.shopId, gone.map((t) => t.id)],
        );
      const goneFloors = oldFloors.filter((f) => !floorIds.has(f.id));
      if (goneFloors.length)
        await conn.query(
          `UPDATE posfloor SET removedAt = NOW(3) WHERE shopId = ? AND id IN (?)`,
          [ctx.shopId, goneFloors.map((f) => f.id)],
        );
      for (const [i, f] of dto.floors.entries()) {
        let floorId = f.id;
        if (floorId)
          await conn.query(
            `UPDATE posfloor SET name = ?, sortOrder = ? WHERE id = ? AND shopId = ?`,
            [f.name.trim(), i, floorId, ctx.shopId],
          );
        else {
          const [res] = await conn.query<ResultSetHeader>(
            `INSERT INTO posfloor (shopId, outletId, name, sortOrder) VALUES (?, ?, ?, ?)`,
            [ctx.shopId, outletId, f.name.trim(), i],
          );
          floorId = res.insertId;
        }
        for (const t of f.tables) {
          const values = [
            floorId,
            t.name.trim(),
            t.seats,
            t.shape,
            t.x,
            t.y,
            t.w,
            t.h,
            t.bookable === undefined ? null : t.bookable,
          ];
          if (t.id)
            await conn.query(
              `UPDATE postable SET floorId = ?, name = ?, seats = ?, shape = ?, x = ?, y = ?, w = ?, h = ?, bookable = COALESCE(?, bookable) WHERE id = ? AND shopId = ?`,
              [...values, t.id, ctx.shopId],
            );
          else
            await conn.query(
              `INSERT INTO postable (floorId, name, seats, shape, x, y, w, h, bookable, shopId, outletId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 1), ?, ?)`,
              [...values, ctx.shopId, outletId],
            );
        }
      }
    });
    await this.auditLog.logCtx(ctx, {
      action: 'pos.plan_changed',
      entityType: 'outlet',
      entityId: outletId,
      after: { rooms: dto.floors.length, tables: names.size },
    });
    return this.plan(ctx, outletId);
  }

  // Seats people at a table. If somebody was faster, both work on the same bill.
  // `booked` runs in the same transaction, for guests who booked it.
  async openTable(
    ctx: TenantContext,
    tableId: number,
    dto: OpenTableDto,
    booked?: (conn: PoolConnection, tabId: number) => Promise<void>,
  ) {
    const table = await this.table(ctx, tableId);
    const currency = (await this.tabs.shopTax(ctx.shopId)).currency;
    const key = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.lockTables(conn, ctx.shopId, table.outletId, [tableId]);
        const [there] = await this.billsAt(conn, [tableId]);
        if (there && booked)
          throw posProblem(
            'pos_table_taken',
            'Somebody is sitting there. Choose another table.',
          );
        if (there) return there.clientKey;
        const [res] = await conn.query<ResultSetHeader>(
          `INSERT INTO postab (shopId, outletId, clientKey, currency, atTable, guests, createdByUserId)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
          [
            ctx.shopId,
            table.outletId,
            dto.key,
            currency,
            dto.guests ?? null,
            ctx.userId || null,
          ],
        );
        await conn.query(
          `INSERT INTO postabtable (tabId, tableId) VALUES (?, ?)`,
          [res.insertId, tableId],
        );
        await booked?.(conn, res.insertId);
        return dto.key;
      }),
    ).catch((err: unknown) => {
      // This key opened another bill before, which sits somewhere else now.
      if (isDuplicateKeyError(err))
        throw posProblem('pos_key_used', 'Open the table again.');
      throw err;
    });
    return this.tabs.view(ctx, key);
  }

  // Where a bill sits: one table (moved) or several (joined tables).
  async setTables(ctx: TenantContext, key: string, tableIds: number[]) {
    const tab = await this.access.tab(ctx, key);
    const wanted = [...new Set(tableIds)].sort((a, b) => a - b);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.lockTables(conn, ctx.shopId, tab.outletId, wanted);
        const locked = await this.tabs.lock(conn, ctx.shopId, key);
        if (locked.status !== 'open')
          throw posProblem('pos_closed', 'This bill is already closed.');
        const [now] = await conn.query<RowDataPacket[]>(
          `SELECT tableId FROM postabtable WHERE tabId = ?`,
          [locked.id],
        );
        const had = new Set(now.map((r) => r.tableId as number));
        const others = (
          await this.billsAt(
            conn,
            wanted.filter((id) => !had.has(id)),
          )
        ).filter((b) => b.tabId !== locked.id);
        if (others.length)
          throw posProblem(
            'pos_table_taken',
            'Somebody is sitting there. Join the two bills instead.',
          );
        await conn.query(`DELETE FROM postabtable WHERE tabId = ?`, [
          locked.id,
        ]);
        await conn.query(`INSERT INTO postabtable (tabId, tableId) VALUES ?`, [
          wanted.map((id) => [locked.id, id]),
        ]);
        await conn.query(
          `UPDATE postab SET atTable = 1, version = version + 1 WHERE id = ? AND shopId = ?`,
          [locked.id, ctx.shopId],
        );
      }),
    );
    return this.tabs.view(ctx, key);
  }

  // Some items go on a bill of their own, at the same table.
  async split(ctx: TenantContext, key: string, dto: SplitTabDto) {
    const tab = await this.access.tab(ctx, key);
    if (dto.key === key) throw new BadRequestException('Use a new key');
    const wanted = new Map<string, number>();
    for (const l of dto.lines)
      wanted.set(l.line, (wanted.get(l.line) ?? 0) + l.quantity);
    const moved = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const from = await this.tabs.lock(conn, ctx.shopId, key);
        const [again] = await conn.query<Tab[]>(
          `SELECT * FROM postab WHERE shopId = ? AND clientKey = ?`,
          [ctx.shopId, dto.key],
        );
        if (again[0]) {
          if (again[0].splitFromId !== from.id)
            throw posProblem('pos_key_used', 'Try this again.');
          return null;
        }
        this.assertFree(from);
        const lines = await this.lines(conn, from.id);
        const main = lines.filter((l) => l.parentId === null);
        const picked = [...wanted].map(([line, quantity]) => {
          const l = main.find((x) => x.clientKey === line);
          if (!l || quantity > l.quantity)
            throw posProblem(
              'pos_bill_changed',
              'Somebody else has changed this bill. Choose the items again.',
            );
          return { line: l, quantity };
        });
        if (main.every((l) => (wanted.get(l.clientKey) ?? 0) === l.quantity))
          throw new BadRequestException('Leave something on the first bill');
        // A percent is the same on both halves. A fixed amount or a code stays where it is.
        const percent = from.discountKind === 'percent';
        const [res] = await conn.query<ResultSetHeader>(
          `INSERT INTO postab (shopId, outletId, clientKey, currency, label, atTable, serviceOff, splitFromId, createdByUserId,
                  discountKind, discountValue, discountReason, discountCapPercent, priceListId, priceListBy)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            from.outletId,
            dto.key,
            from.currency,
            from.label,
            from.atTable,
            from.serviceOff,
            from.id,
            ctx.userId,
            percent ? 'percent' : null,
            percent ? from.discountValue : null,
            percent ? from.discountReason : null,
            percent ? from.discountCapPercent : null,
            from.priceListId,
            from.priceListBy,
          ],
        );
        const to = res.insertId;
        await conn.query(
          `INSERT INTO postabtable (tabId, tableId) SELECT ?, tableId FROM postabtable WHERE tabId = ?`,
          [to, from.id],
        );
        for (const { line, quantity } of picked) {
          const chosen = lines.filter((l) => l.parentId === line.id);
          if (quantity === line.quantity) {
            await conn.query(
              `UPDATE postabline SET tabId = ? WHERE id IN (?)`,
              [to, [line.id, ...chosen.map((l) => l.id)]],
            );
            continue;
          }
          const parent = await this.copyLine(conn, line, to, quantity, null);
          for (const c of chosen)
            await this.copyLine(
              conn,
              c,
              to,
              quantity * (c.perParent ?? 1),
              parent,
            );
          await conn.query(
            `UPDATE postabline SET quantity = IF(id = ?, ?, perParent * ?) WHERE id = ? OR (parentId = ? AND removedAt IS NULL)`,
            [
              line.id,
              line.quantity - quantity,
              line.quantity - quantity,
              line.id,
              line.id,
            ],
          );
        }
        await this.bump(conn, ctx.shopId, [from.id, to]);
        return picked.map((p) => `${p.quantity} x ${p.line.name}`);
      }),
    );
    if (moved)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.bill_split',
        entityType: 'pos_bill',
        entityId: tab.id,
        after: { items: moved },
      });
    const [a, b] = await Promise.all([
      this.tabs.view(ctx, key),
      this.tabs.view(ctx, dto.key),
    ]);
    return [a, b];
  }

  // Everything on the other bill, and its tables, come to this one.
  async join(ctx: TenantContext, key: string, fromKey: string) {
    const [tab, other] = await Promise.all([
      this.access.tab(ctx, key),
      this.access.tab(ctx, fromKey),
    ]);
    if (tab.id === other.id)
      throw new BadRequestException('Choose another bill');
    if (tab.outletId !== other.outletId)
      throw new NotFoundException('Bill not found');
    const done = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const [rows] = await conn.query<Tab[]>(
          `SELECT * FROM postab WHERE shopId = ? AND id IN (?, ?) ORDER BY id FOR UPDATE`,
          [ctx.shopId, tab.id, other.id],
        );
        const to = rows.find((r) => r.id === tab.id)!;
        const from = rows.find((r) => r.id === other.id)!;
        // Sent twice.
        if (
          from.status === 'cancelled' &&
          from.cancelReason === `Joined ${key}`
        )
          return false;
        this.assertFree(to);
        this.assertFree(from);
        if (to.currency !== from.currency)
          throw posProblem(
            'pos_currency',
            'These two bills are in different currencies.',
          );
        if (
          from.discountKind &&
          (from.discountKind !== to.discountKind ||
            Number(from.discountValue) !== Number(to.discountValue) ||
            from.discountCode !== to.discountCode)
        )
          throw posProblem(
            'pos_two_discounts',
            'The other bill has its own discount. Take it off first.',
          );
        if (from.priceListId !== to.priceListId)
          throw posProblem(
            'pos_two_prices',
            'These two bills have different prices. Choose the same prices on both first.',
          );
        const [a, b] = [
          await this.lines(conn, to.id),
          await this.lines(conn, from.id),
        ];
        if (a.length + b.length > MAX_ORDER_LINES)
          throw new BadRequestException(
            `A bill can have ${MAX_ORDER_LINES} lines`,
          );
        if ([...a, ...b].reduce((n, l) => n + l.quantity, 0) > MAX_ORDER_UNITS)
          throw new BadRequestException(
            `A bill can have ${MAX_ORDER_UNITS} items`,
          );
        await conn.query(
          `UPDATE postabline SET tabId = ? WHERE tabId = ? AND removedAt IS NULL`,
          [to.id, from.id],
        );
        await conn.query(
          `UPDATE posticket SET tabId = ? WHERE tabId = ? AND shopId = ?`,
          [to.id, from.id, ctx.shopId],
        );
        await conn.query(
          `INSERT IGNORE INTO postabtable (tabId, tableId) SELECT ?, tableId FROM postabtable WHERE tabId = ?`,
          [to.id, from.id],
        );
        // A split bill that comes home does not bring its guests twice.
        const guests =
          from.splitFromId === to.id || to.splitFromId === from.id
            ? (to.guests ?? from.guests)
            : to.guests || from.guests
              ? (to.guests ?? 0) + (from.guests ?? 0)
              : null;
        await conn.query(
          `UPDATE postab SET guests = ?, calledCourse = GREATEST(calledCourse, ?), atTable = GREATEST(atTable, ?), customerId = COALESCE(customerId, ?) WHERE id = ? AND shopId = ?`,
          [
            guests,
            from.calledCourse,
            from.atTable,
            from.customerId,
            to.id,
            ctx.shopId,
          ],
        );
        await conn.query(
          `UPDATE postab SET status = 'cancelled', closedAt = NOW(3), closedByUserId = ?, cancelReason = ? WHERE id = ? AND shopId = ? AND status = 'open'`,
          [ctx.userId, `Joined ${key}`, from.id, ctx.shopId],
        );
        await this.bump(conn, ctx.shopId, [to.id, from.id]);
        return true;
      }),
    );
    if (done)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.bills_joined',
        entityType: 'pos_bill',
        entityId: tab.id,
        after: { from: other.id },
      });
    return this.tabs.view(ctx, key);
  }

  // ------------------------------------------------------------ shared pieces

  private assertFree(tab: Tab) {
    if (tab.status !== 'open')
      throw posProblem('pos_closed', 'This bill is already closed.');
    if (tab.billJson)
      throw posProblem(
        'pos_part_paid',
        'Part of this bill is already paid. Take that payment off first.',
      );
  }

  async table(ctx: TenantContext, id: number): Promise<Table> {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<Table[]>(
      `SELECT * FROM postable WHERE id = ? AND shopId = ? AND removedAt IS NULL`,
      [id, ctx.shopId],
    );
    const table = rows[0];
    if (!table || (isOutletPinned(ctx) && table.outletId !== ctx.outletId))
      throw new NotFoundException('Table not found');
    await this.access.outlet(ctx, table.outletId);
    return table;
  }

  async lockTables(
    conn: PoolConnection,
    shopId: number,
    outletId: number,
    ids: number[],
  ) {
    const [rows] = await conn.query<Table[]>(
      `SELECT * FROM postable WHERE shopId = ? AND outletId = ? AND removedAt IS NULL AND id IN (?) ORDER BY id FOR UPDATE`,
      [shopId, outletId, ids],
    );
    if (rows.length !== ids.length)
      throw new NotFoundException('Table not found');
  }

  // Oldest first: the bill the table was opened with.
  private async billsAt(conn: PoolConnection, tableIds: number[]) {
    if (!tableIds.length) return [];
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT x.tableId, t.id AS tabId, t.clientKey FROM postabtable x JOIN postab t ON t.id = x.tabId
        WHERE x.tableId IN (?) AND t.status IN ('open', 'closing') ORDER BY t.id`,
      [tableIds],
    );
    return rows as unknown as {
      tableId: number;
      tabId: number;
      clientKey: string;
    }[];
  }

  private async lines(conn: PoolConnection, tabId: number): Promise<Line[]> {
    const [rows] = await conn.query<Line[]>(
      `SELECT * FROM postabline WHERE tabId = ? AND removedAt IS NULL ORDER BY id`,
      [tabId],
    );
    return rows;
  }

  private async copyLine(
    conn: PoolConnection,
    line: Line,
    tabId: number,
    quantity: number,
    parentId: number | null,
  ): Promise<number> {
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO postabline (tabId, clientKey, productId, variantId, customName, name, variantLabel, quantity, unitPrice,
              autoDiscountAmount, autoCombinable, taxClassId, taxRate, note, course, parentId, perParent, sentQuantity, rootId, createdByUserId, createdAt)
       SELECT ?, ?, productId, variantId, customName, name, variantLabel, ?, unitPrice,
              autoDiscountAmount, autoCombinable, taxClassId, taxRate, note, course, ?, perParent, LEAST(sentQuantity, ?), COALESCE(rootId, id), createdByUserId, createdAt
         FROM postabline WHERE id = ?`,
      [tabId, randomUUID(), quantity, parentId, quantity, line.id],
    );
    // What was sent goes with the new line first; the kitchen has nothing to do.
    await conn.query(
      `UPDATE postabline SET rootId = COALESCE(rootId, id), sentQuantity = GREATEST(0, sentQuantity - ?) WHERE id = ?`,
      [quantity, line.id],
    );
    return res.insertId;
  }

  private bump(conn: PoolConnection, shopId: number, ids: number[]) {
    return conn.query(
      `UPDATE postab SET version = version + 1 WHERE shopId = ? AND id IN (?)`,
      [shopId, ids],
    );
  }
}
