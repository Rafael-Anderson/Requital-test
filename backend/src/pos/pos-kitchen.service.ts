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
import type { PostablineRow, PostabRow, PosticketitemRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { CollectionRulesService } from '../collections/collection-rules.service';
import { effectiveOrderSourceSql } from '../orders/order-sources';
import { waitsForMoneySql } from '../orders/unpaid-online';
import { todayIn } from '../fulfilment-limits/day-plan';
import type { TenantContext } from '../common/tenant-context';
import { PosAccessService } from './pos-access.service';
import type { StationsDto } from './pos.dto';

type Line = PostablineRow & RowDataPacket;
type Item = PosticketitemRow & RowDataPacket;

const MAX_STATIONS = 10;
const BOARD_TICKETS = 150;
const RECENT = 12;
const APPS = ['talabat', 'deliveroo', 'noon', 'udora'];

export interface Station {
  id: number;
  name: string;
  takesRest: boolean;
  collectionIds: number[];
}

// Where each product is made. Read before a transaction, used inside it.
export interface KitchenRoutes {
  stations: Station[];
  of: Map<number, number>;
  rest: number | null;
}

interface NewItem {
  stationId: number;
  lineRootId: number | null;
  orderItemId: number | null;
  parentItemId: number | null;
  withName: string | null;
  name: string;
  variantLabel: string | null;
  note: string | null;
  course: number | null;
  quantity: number;
  now: boolean;
}

const left = (i: { quantity: number; cancelled: number }) =>
  i.quantity - i.cancelled;
const rootOf = (l: { id: number; rootId: number | null }) => l.rootId ?? l.id;

// The kitchen and bar screens. A bill line remembers how much of it was sent; the kitchen
// has its own rows, so what a cook works on never changes without a visible notice.
@Injectable()
export class PosKitchenService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly collectionRules: CollectionRulesService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ------------------------------------------------------------ stations

  async stations(shopId: number): Promise<Station[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.id, s.name, s.takesRest, c.collectionId FROM posstation s
         LEFT JOIN posstationcollection c ON c.stationId = s.id
        WHERE s.shopId = ? AND s.removedAt IS NULL ORDER BY s.sortOrder, s.id`,
      [shopId],
    );
    const by = new Map<number, Station>();
    for (const r of rows) {
      const id = r.id as number;
      const station = by.get(id) ?? {
        id,
        name: r.name as string,
        takesRest: Boolean(r.takesRest),
        collectionIds: [],
      };
      if (r.collectionId) station.collectionIds.push(r.collectionId as number);
      by.set(id, station);
    }
    return [...by.values()];
  }

  async list(ctx: TenantContext) {
    await this.access.assertOn(ctx.shopId);
    return this.stations(ctx.shopId);
  }

  async saveStations(ctx: TenantContext, dto: StationsDto) {
    await this.access.assertOn(ctx.shopId);
    const wanted = dto.stations.map((s) => ({ ...s, name: s.name.trim() }));
    if (wanted.length > MAX_STATIONS)
      throw new BadRequestException(`A shop can have ${MAX_STATIONS} screens`);
    if (wanted.some((s) => !s.name))
      throw new BadRequestException('Give every screen a name');
    if (new Set(wanted.map((s) => s.name.toLowerCase())).size !== wanted.length)
      throw new BadRequestException('Two screens have the same name');
    if (wanted.filter((s) => s.takesRest).length > 1)
      throw new BadRequestException(
        'Only one screen can get everything that is left',
      );
    const all = wanted.flatMap((s) => s.collectionIds);
    if (new Set(all).size !== all.length)
      throw new BadRequestException('A category can go to one screen only');
    if (all.length) {
      const mine = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM collection WHERE shopId = ? AND id IN (${all.map(() => '?').join(', ')})`,
        [ctx.shopId, ...all],
      );
      if (mine.length !== all.length)
        throw new NotFoundException('Category not found');
    }
    const before = await this.stations(ctx.shopId);
    await this.db.transaction(async (conn) => {
      const [now] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM posstation WHERE shopId = ? AND removedAt IS NULL FOR UPDATE`,
        [ctx.shopId],
      );
      const known = new Set(now.map((r) => r.id as number));
      if (wanted.some((s) => s.id && !known.has(s.id)))
        throw new NotFoundException('Screen not found');
      const kept: number[] = [];
      for (const [n, s] of wanted.entries()) {
        let id = s.id;
        if (id)
          await conn.query(
            `UPDATE posstation SET name = ?, takesRest = ?, sortOrder = ? WHERE id = ? AND shopId = ?`,
            [s.name, s.takesRest, n, id, ctx.shopId],
          );
        else {
          const [res] = await conn.query<ResultSetHeader>(
            `INSERT INTO posstation (shopId, name, takesRest, sortOrder) VALUES (?, ?, ?, ?)`,
            [ctx.shopId, s.name, s.takesRest, n],
          );
          id = res.insertId;
        }
        kept.push(id);
        await conn.query(
          `DELETE FROM posstationcollection WHERE stationId = ?`,
          [id],
        );
        if (s.collectionIds.length)
          await conn.query(
            `INSERT INTO posstationcollection (stationId, collectionId) VALUES ?`,
            [s.collectionIds.map((c) => [id, c])],
          );
      }
      const gone = [...known].filter((id) => !kept.includes(id));
      if (gone.length) {
        await conn.query(
          `UPDATE posstation SET removedAt = NOW(3) WHERE shopId = ? AND id IN (?)`,
          [ctx.shopId, gone],
        );
        // What is still being made there moves to a screen somebody looks at.
        const rest = kept[wanted.findIndex((s) => s.takesRest)] ?? kept[0];
        if (rest)
          await conn.query(
            `UPDATE posticketitem SET stationId = ? WHERE shopId = ? AND stationId IN (?) AND servedAt IS NULL`,
            [rest, ctx.shopId, gone],
          );
      }
    });
    const after = await this.stations(ctx.shopId);
    await this.auditLog.logCtx(ctx, {
      action: 'pos.stations_changed',
      entityType: 'shop',
      entityId: ctx.shopId,
      before: { screens: before.map((s) => s.name) },
      after: { screens: after.map((s) => s.name) },
    });
    return after;
  }

  async routes(
    shopId: number,
    productIds: (number | null)[],
  ): Promise<KitchenRoutes> {
    const stations = await this.stations(shopId);
    const rest = stations.find((s) => s.takesRest)?.id ?? null;
    const of = new Map<number, number>();
    const ids = [...new Set(productIds.filter((id): id is number => !!id))];
    if (!stations.length || !ids.length) return { stations, of, rest };
    const [manual, automated] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT pc.productId, pc.collectionId FROM productcollection pc JOIN product p ON p.id = pc.productId
          WHERE p.shopId = ? AND pc.productId IN (${ids.map(() => '?').join(', ')})`,
        [shopId, ...ids],
      ),
      this.collectionRules.automatedCollectionIdsByProduct(shopId, ids),
    ]);
    for (const id of ids) {
      const inThese = new Set<number>([
        ...manual
          .filter((m) => m.productId === id)
          .map((m) => m.collectionId as number),
        ...(automated.get(id) ?? []),
      ]);
      // The first screen in the owner's order wins.
      const hit = stations.find((s) =>
        s.collectionIds.some((c) => inThese.has(c)),
      );
      if (hit) of.set(id, hit.id);
    }
    return { stations, of, rest };
  }

  // ------------------------------------------------------------ from a bill

  // Sends what is on the bill and was not sent yet. The caller holds the bill's lock, so
  // pressing twice, or two waiters pressing together, sends everything once.
  async sendIn(
    conn: PoolConnection,
    tab: Pick<PostabRow, 'id' | 'shopId' | 'outletId' | 'calledCourse'>,
    routes: KitchenRoutes,
    userId: number | null,
    everyCourse = false,
    // Only these lines (and what was chosen with them): somebody may still be typing the rest.
    only?: ReadonlySet<string>,
  ): Promise<number> {
    if (!routes.stations.length) return 0;
    const [lines] = await conn.query<Line[]>(
      `SELECT * FROM postabline WHERE tabId = ? AND removedAt IS NULL ORDER BY id`,
      [tab.id],
    );
    const byId = new Map(lines.map((l) => [l.id, l]));
    const wanted = (l: Line) =>
      !only || only.has((byId.get(l.parentId ?? 0) ?? l).clientKey);
    const fresh = lines.filter((l) => l.quantity > l.sentQuantity && wanted(l));
    if (!fresh.length) return 0;
    const stationOf = (l: Line): number | null => {
      const parent = l.parentId === null ? undefined : byId.get(l.parentId);
      const own =
        l.customName === null
          ? (routes.of.get(l.productId) ?? routes.rest)
          : parent
            ? null
            : routes.rest;
      return own ?? (parent ? stationOf(parent) : null);
    };
    const made = fresh.filter((l) => stationOf(l) !== null);
    const courses = made.flatMap((l) => (l.course === null ? [] : [l.course]));
    let called = tab.calledCourse;
    if (courses.length && everyCourse) called = Math.max(called, ...courses);
    else if (courses.length && !called) called = Math.min(...courses);
    if (called !== tab.calledCourse)
      await conn.query(
        `UPDATE postab SET calledCourse = ? WHERE id = ? AND shopId = ?`,
        [called, tab.id, tab.shopId],
      );
    if (made.length) {
      const ticketId = await this.newTicket(
        conn,
        tab,
        { tabId: tab.id },
        userId,
      );
      const itemOf = new Map<number, { id: number; stationId: number }>();
      // Parents first: a chosen item hangs under the one it was chosen with.
      const inOrder = [
        ...made.filter((l) => l.parentId === null),
        ...made.filter((l) => l.parentId !== null),
      ];
      for (const l of inOrder) {
        const stationId = stationOf(l)!;
        const parent = l.parentId === null ? undefined : byId.get(l.parentId);
        const above = parent && itemOf.get(parent.id);
        const under = above?.stationId === stationId ? above.id : null;
        const id = await this.newItem(conn, tab, ticketId, {
          stationId,
          lineRootId: rootOf(l),
          orderItemId: null,
          parentItemId: under,
          withName: parent && !under ? parent.name : null,
          name: l.name,
          variantLabel: l.variantLabel,
          note: l.note,
          course: l.course,
          quantity: l.quantity - l.sentQuantity,
          now: l.course === null || l.course <= called,
        });
        itemOf.set(l.id, { id, stationId });
      }
    }
    await conn.query(
      `UPDATE postabline SET sentQuantity = quantity WHERE id IN (?)`,
      [fresh.map((l) => l.id)],
    );
    return made.length;
  }

  private async newTicket(
    conn: PoolConnection,
    at: { shopId: number; outletId: number },
    from: { tabId?: number; orderId?: number },
    userId: number | null,
  ) {
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO posticket (shopId, outletId, tabId, orderId, userId) VALUES (?, ?, ?, ?, ?)`,
      [
        at.shopId,
        at.outletId,
        from.tabId ?? null,
        from.orderId ?? null,
        userId || null,
      ],
    );
    return res.insertId;
  }

  private async newItem(
    conn: PoolConnection,
    at: { shopId: number; outletId: number },
    ticketId: number,
    i: NewItem,
  ) {
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO posticketitem (ticketId, shopId, outletId, stationId, lineRootId, orderItemId, parentItemId, withName,
              name, variantLabel, note, course, quantity, calledAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(?, NOW(3), NULL))`,
      [
        ticketId,
        at.shopId,
        at.outletId,
        i.stationId,
        i.lineRootId,
        i.orderItemId,
        i.parentItemId,
        i.withName,
        i.name,
        i.variantLabel,
        i.note,
        i.course,
        i.quantity,
        i.now,
      ],
    );
    return res.insertId;
  }

  // Tells the kitchen about what was taken off after it was sent. Runs in the transaction
  // that changed the bill, so the two can never disagree.
  async trimIn(
    conn: PoolConnection,
    shopId: number,
    tabId: number,
    everything = false,
  ): Promise<string[]> {
    const [lines] = await conn.query<Line[]>(
      `SELECT * FROM postabline WHERE tabId = ? AND sentQuantity > ${everything ? '0' : 'IF(removedAt IS NULL, quantity, 0)'}`,
      [tabId],
    );
    const said: string[] = [];
    for (const l of lines) {
      const keep = everything || l.removedAt ? 0 : l.quantity;
      const off = l.sentQuantity - keep;
      const told = await this.cancelIn(
        conn,
        shopId,
        'lineRootId',
        rootOf(l),
        off,
      );
      if (told && l.parentId === null) said.push(`${off} x ${l.name}`);
      await conn.query(`UPDATE postabline SET sentQuantity = ? WHERE id = ?`, [
        keep,
        l.id,
      ]);
    }
    return said;
  }

  // Takes the newest unfinished ones first.
  private async cancelIn(
    conn: PoolConnection,
    shopId: number,
    by: 'lineRootId' | 'orderItemId',
    id: number,
    count: number,
  ): Promise<boolean> {
    const [items] = await conn.query<Item[]>(
      `SELECT * FROM posticketitem WHERE shopId = ? AND ${by} = ? AND cancelled < quantity
        ORDER BY servedAt IS NOT NULL, readyAt IS NOT NULL, calledAt IS NOT NULL, id DESC FOR UPDATE`,
      [shopId, id],
    );
    let todo = count;
    for (const i of items) {
      if (todo <= 0) break;
      const n = Math.min(todo, left(i));
      todo -= n;
      // Nobody has to be told about a course that was not asked for, or a plate on the table.
      const quiet = i.calledAt === null || i.servedAt !== null;
      await conn.query(
        `UPDATE posticketitem SET cancelled = cancelled + ?, noticeAt = IF(?, noticeAt, NOW(3)),
                open = ? WHERE id = ? AND shopId = ?`,
        [
          n,
          quiet,
          quiet ? (n < left(i) && !i.servedAt ? 1 : 0) : 1,
          i.id,
          shopId,
        ],
      );
    }
    return items.length > 0;
  }

  // A note that changes after the item was sent.
  async noteIn(
    conn: PoolConnection,
    shopId: number,
    rootId: number,
    note: string | null,
  ) {
    await conn.query(
      `UPDATE posticketitem SET note = ?, noticeAt = IF(calledAt IS NULL, noticeAt, NOW(3))
        WHERE shopId = ? AND lineRootId = ? AND open = 1 AND cancelled < quantity`,
      [note, shopId, rootId],
    );
  }

  async courseIn(
    conn: PoolConnection,
    shopId: number,
    rootIds: number[],
    course: number | null,
    called: number,
  ) {
    const now = course === null || course <= called;
    await conn.query(
      `UPDATE posticketitem SET course = ?, calledAt = IF(?, NOW(3), NULL)
        WHERE shopId = ? AND lineRootId IN (?) AND calledAt IS NULL AND cancelled < quantity`,
      [course, now, shopId, rootIds],
    );
  }

  async callIn(
    conn: PoolConnection,
    tab: Pick<PostabRow, 'id' | 'shopId'>,
    course: number,
  ) {
    await conn.query(
      `UPDATE postab SET calledCourse = GREATEST(calledCourse, ?) WHERE id = ? AND shopId = ?`,
      [course, tab.id, tab.shopId],
    );
    await conn.query(
      `UPDATE posticketitem i JOIN postabline l ON COALESCE(l.rootId, l.id) = i.lineRootId
          SET i.calledAt = NOW(3)
        WHERE l.tabId = ? AND l.removedAt IS NULL AND i.shopId = ? AND i.calledAt IS NULL AND i.course <= ?
          AND i.cancelled < i.quantity`,
      [tab.id, tab.shopId, course],
    );
  }

  // Per bill line: how many are ready to be brought, and which courses still wait.
  async progress(shopId: number, rootIds: number[]) {
    const out = new Map<
      number,
      { ready: number; served: number; later: boolean }
    >();
    if (!rootIds.length) return out;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT lineRootId, SUM(IF(readyAt IS NOT NULL AND servedAt IS NULL, quantity - cancelled, 0)) AS ready,
              SUM(IF(servedAt IS NOT NULL, quantity - cancelled, 0)) AS served,
              MAX(calledAt IS NULL AND cancelled < quantity) AS later
         FROM posticketitem WHERE shopId = ? AND lineRootId IN (${rootIds.map(() => '?').join(', ')}) GROUP BY lineRootId`,
      [shopId, ...rootIds],
    );
    for (const r of rows)
      out.set(r.lineRootId as number, {
        ready: Number(r.ready),
        served: Number(r.served),
        later: Boolean(Number(r.later)),
      });
    return out;
  }

  // ------------------------------------------------------------ the screens

  async board(ctx: TenantContext, outletIdAsked?: number, stationId?: number) {
    const outletId = await this.access.outlet(ctx, outletIdAsked);
    const [settings, stations] = await Promise.all([
      this.access.settings(ctx.shopId),
      this.stations(ctx.shopId),
    ]);
    if (stationId && !stations.some((s) => s.id === stationId))
      throw new NotFoundException('Screen not found');
    if (settings.kitchenOrders !== 'none' && stations.length)
      await this.syncOrders(ctx.shopId, outletId, settings.kitchenOrders);
    const at = stationId ? ' AND stationId = ?' : '';
    const params = stationId
      ? [ctx.shopId, outletId, stationId]
      : [ctx.shopId, outletId];
    const [open, done] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT DISTINCT ticketId FROM posticketitem WHERE shopId = ? AND outletId = ?${at} AND open = 1
          ORDER BY ticketId LIMIT ${BOARD_TICKETS}`,
        params,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT ticketId, MAX(readyAt) AS at FROM posticketitem WHERE shopId = ? AND outletId = ?${at}
            AND readyAt > NOW(3) - INTERVAL 1 HOUR AND cancelled < quantity
          GROUP BY ticketId HAVING MAX(open) = 0 ORDER BY at DESC LIMIT ${RECENT}`,
        params,
      ),
    ]);
    const ids = (rows: RowDataPacket[]) =>
      rows.map((r) => r.ticketId as number);
    const [tickets, recent, clock] = await Promise.all([
      this.tickets(ctx.shopId, ids(open), stationId),
      this.tickets(ctx.shopId, ids(done), stationId),
      // The database wrote the times, so the database says how late it is.
      this.db.query<RowDataPacket[]>(`SELECT NOW(3) AS now`),
    ]);
    return {
      now: clock[0].now as Date,
      lateMinutes: settings.kitchenLateMinutes,
      stations: stations.map((s) => ({ id: s.id, name: s.name })),
      tickets,
      recent: ids(done).flatMap((id) => recent.filter((t) => t.id === id)),
    };
  }

  // No prices, no phone numbers: a kitchen screen hangs where everybody sees it.
  private async tickets(shopId: number, ids: number[], stationId?: number) {
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(', ');
    const [heads, tables, items] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT k.id, k.tabId, k.orderId, k.createdAt, t.label, t.guests, t.atTable, u.name AS staff,
                COALESCE(po.shopOrderNumber, o.shopOrderNumber) AS number, o.deliveryTimeSlot, o.orderType, o.cartNote,
                IF(o.id IS NULL, NULL, ${effectiveOrderSourceSql('o')}) AS source
           FROM posticket k
           LEFT JOIN postab t ON t.id = k.tabId
           LEFT JOIN \`order\` po ON po.posTabId = t.id AND po.shopId = k.shopId
           LEFT JOIN \`order\` o ON o.id = k.orderId AND o.shopId = k.shopId
           LEFT JOIN user u ON u.id = k.userId
          WHERE k.shopId = ? AND k.id IN (${marks}) ORDER BY k.id`,
        [shopId, ...ids],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT k.id AS ticketId, b.id, b.name FROM posticket k JOIN postabtable x ON x.tabId = k.tabId
           JOIN postable b ON b.id = x.tableId WHERE k.shopId = ? AND k.id IN (${marks}) ORDER BY b.id`,
        [shopId, ...ids],
      ),
      this.db.query<Item[]>(
        `SELECT * FROM posticketitem WHERE shopId = ? AND ticketId IN (${marks})${stationId ? ' AND stationId = ?' : ''} ORDER BY id`,
        stationId ? [shopId, ...ids, stationId] : [shopId, ...ids],
      ),
    ]);
    return heads.map((h) => ({
      id: h.id as number,
      at: h.createdAt as Date,
      tables: tables
        .filter((t) => t.ticketId === h.id)
        .map((t) => ({ id: t.id as number, name: t.name as string })),
      atTable: Boolean(h.atTable),
      label: h.label as string | null,
      guests: h.guests as number | null,
      staff: h.staff as string | null,
      number: h.number as number | null,
      source: h.source as string | null,
      slot: h.deliveryTimeSlot as string | null,
      orderType: h.orderType as string | null,
      note: h.cartNote as string | null,
      items: items
        .filter((i) => i.ticketId === h.id)
        .map((i) => ({
          id: i.id,
          stationId: i.stationId,
          parent: i.parentItemId,
          with: i.withName,
          name: i.name,
          variantLabel: i.variantLabel,
          note: i.note,
          course: i.course,
          quantity: left(i),
          cancelled: i.cancelled,
          calledAt: i.calledAt,
          readyAt: i.readyAt,
          servedAt: i.servedAt,
          changed: i.noticeAt !== null,
          open: Boolean(i.open),
        }))
        // Taken off and seen: nobody needs it any more.
        .filter((i) => i.quantity > 0 || i.changed),
    }));
  }

  // Marks what is cooked, or takes that back. What was chosen with it goes along.
  async ready(
    ctx: TenantContext,
    outletIdAsked: number | undefined,
    ids: number[],
    ready: boolean,
  ) {
    const outletId = await this.access.outlet(ctx, outletIdAsked);
    await retryOnLockConflict(() =>
      this.db.query(
        `UPDATE posticketitem
          SET readyAt = IF(?, COALESCE(readyAt, NOW(3)), NULL), readyByUserId = IF(?, ?, NULL),
              calledAt = COALESCE(calledAt, NOW(3)), noticeAt = NULL, open = ?
        WHERE shopId = ? AND outletId = ? AND servedAt IS NULL AND cancelled < quantity
          AND (id IN (${ids.map(() => '?').join(', ')}) OR parentItemId IN (${ids.map(() => '?').join(', ')}))`,
        [
          ready,
          ready,
          ctx.userId,
          ready ? 0 : 1,
          ctx.shopId,
          outletId,
          ...ids,
          ...ids,
        ],
      ),
    );
    return { ok: true };
  }

  // The cook has seen that something was changed or taken off.
  async seen(
    ctx: TenantContext,
    outletIdAsked: number | undefined,
    ids: number[],
  ) {
    const outletId = await this.access.outlet(ctx, outletIdAsked);
    await retryOnLockConflict(() =>
      this.db.query(
        `UPDATE posticketitem SET noticeAt = NULL, open = IF(cancelled >= quantity OR readyAt IS NOT NULL, 0, 1)
        WHERE shopId = ? AND outletId = ? AND noticeAt IS NOT NULL AND id IN (${ids.map(() => '?').join(', ')})`,
        [ctx.shopId, outletId, ...ids],
      ),
    );
    return { ok: true };
  }

  // What waits to be brought to a table or handed over.
  async pickUps(ctx: TenantContext, outletIdAsked?: number) {
    const outletId = await this.access.outlet(ctx, outletIdAsked);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT ticketId FROM posticketitem
        WHERE shopId = ? AND outletId = ? AND readyAt > NOW(3) - INTERVAL 12 HOUR AND servedAt IS NULL AND cancelled < quantity
        ORDER BY ticketId LIMIT ${BOARD_TICKETS}`,
      [ctx.shopId, outletId],
    );
    const tickets = await this.tickets(
      ctx.shopId,
      rows.map((r) => r.ticketId as number),
    );
    return tickets.map((t) => ({
      ...t,
      items: t.items.filter((i) => i.readyAt && !i.servedAt && i.quantity > 0),
    }));
  }

  async served(
    ctx: TenantContext,
    outletIdAsked: number | undefined,
    ids: number[],
  ) {
    const outletId = await this.access.outlet(ctx, outletIdAsked);
    await retryOnLockConflict(() =>
      this.db.query(
        `UPDATE posticketitem SET servedAt = NOW(3), open = 0, noticeAt = NULL
        WHERE shopId = ? AND outletId = ? AND readyAt IS NOT NULL AND servedAt IS NULL AND id IN (${ids.map(() => '?').join(', ')})`,
        [ctx.shopId, outletId, ...ids],
      ),
    );
    return { ok: true };
  }

  // ------------------------------------------------ orders from elsewhere

  // Accepted orders for today get a ticket the first time a screen looks, and follow the
  // order after that: a changed or cancelled order changes here too.
  private async syncOrders(shopId: number, outletId: number, which: string) {
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT timezone FROM shop WHERE id = ?`,
      [shopId],
    );
    const today = todayIn(shop.timezone as string);
    const source = effectiveOrderSourceSql('o');
    const from =
      which === 'apps'
        ? `${source} IN (${APPS.map((a) => `'${a}'`).join(', ')})`
        : `${source} <> 'pos'`;
    const fresh = await this.db.query<RowDataPacket[]>(
      `SELECT o.id FROM \`order\` o
        WHERE o.shopId = ? AND o.outletId = ? AND o.status IN ('confirmed', 'preparing') AND o.awaitingPayment = 0 AND ${from}
          AND NOT ${waitsForMoneySql('o')}
          AND (DATE(o.deliveryDate) = ? OR (o.deliveryDate IS NULL AND o.createdAt > NOW(3) - INTERVAL 1 DAY))
          AND NOT EXISTS (SELECT 1 FROM posticket k WHERE k.orderId = o.id)
        ORDER BY o.id LIMIT 50`,
      [shopId, outletId, today],
    );
    for (const o of fresh) {
      const orderId = o.id as number;
      const items = await this.orderItems([orderId]);
      const routes = await this.routes(
        shopId,
        items.map((i) => i.productId),
      );
      await this.db
        .transaction(async (conn) => {
          const at = { shopId, outletId };
          const ticketId = await this.newTicket(conn, at, { orderId }, null);
          for (const i of items)
            await this.orderItemIn(conn, at, ticketId, i, i.quantity, routes);
        })
        .catch((err: unknown) => {
          // Another screen made it at this moment.
          if (!isDuplicateKeyError(err)) throw err;
        });
    }
    const known = await this.db.query<RowDataPacket[]>(
      `SELECT k.id, k.orderId, o.status FROM posticket k JOIN \`order\` o ON o.id = k.orderId
        WHERE k.shopId = ? AND k.outletId = ? AND k.createdAt > NOW(3) - INTERVAL 2 DAY
          AND EXISTS (SELECT 1 FROM posticketitem i WHERE i.ticketId = k.id AND i.servedAt IS NULL AND i.cancelled < i.quantity)`,
      [shopId, outletId],
    );
    if (!known.length) return;
    const [now, was] = await Promise.all([
      this.orderItems(known.map((k) => k.orderId as number)),
      this.db.query<Item[]>(
        `SELECT * FROM posticketitem WHERE ticketId IN (${known.map(() => '?').join(', ')})`,
        known.map((k) => k.id as number),
      ),
    ]);
    for (const k of known) {
      const status = k.status as string;
      const items =
        status === 'cancelled'
          ? []
          : now.filter((i) => i.orderId === k.orderId);
      const mine = was.filter((i) => i.ticketId === k.id);
      if (['out_for_delivery', 'delivered'].includes(status))
        await this.db.query(
          `UPDATE posticketitem SET readyAt = COALESCE(readyAt, NOW(3)), servedAt = NOW(3), open = 0, noticeAt = NULL
            WHERE ticketId = ? AND servedAt IS NULL AND cancelled < quantity`,
          [k.id],
        );
      else if (await this.differs(shopId, items, mine))
        await this.followOrder(shopId, outletId, k.id as number, items);
    }
  }

  private async differs(shopId: number, items: OrderItem[], mine: Item[]) {
    const sums = totals(mine);
    const missing = items.filter((i) => !sums.has(i.id));
    if (
      items.some((i) => sums.has(i.id) && sums.get(i.id) !== i.quantity) ||
      [...sums].some(([id, n]) => n > 0 && !items.some((i) => i.id === id))
    )
      return true;
    if (!missing.length) return false;
    // Not on a screen because no screen makes it, or because it is new.
    const routes = await this.routes(
      shopId,
      missing.map((i) => i.productId),
    );
    return missing.some((i) => stationFor(routes, i.productId) !== null);
  }

  private async followOrder(
    shopId: number,
    outletId: number,
    ticketId: number,
    items: OrderItem[],
  ) {
    const routes = await this.routes(
      shopId,
      items.map((i) => i.productId),
    );
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await conn.query(
          `SELECT id FROM posticket WHERE id = ? AND shopId = ? FOR UPDATE`,
          [ticketId, shopId],
        );
        const [mine] = await conn.query<Item[]>(
          `SELECT * FROM posticketitem WHERE ticketId = ?`,
          [ticketId],
        );
        const sums = totals(mine);
        for (const [orderItemId, n] of sums) {
          const want = items.find((i) => i.id === orderItemId)?.quantity ?? 0;
          if (n > want)
            await this.cancelIn(
              conn,
              shopId,
              'orderItemId',
              orderItemId,
              n - want,
            );
        }
        for (const i of items) {
          const more = i.quantity - (sums.get(i.id) ?? 0);
          if (more > 0)
            await this.orderItemIn(
              conn,
              { shopId, outletId },
              ticketId,
              i,
              more,
              routes,
            );
        }
      }),
    );
  }

  private async orderItemIn(
    conn: PoolConnection,
    at: { shopId: number; outletId: number },
    ticketId: number,
    i: OrderItem,
    quantity: number,
    routes: KitchenRoutes,
  ) {
    const stationId = stationFor(routes, i.productId);
    if (stationId)
      await this.newItem(conn, at, ticketId, {
        stationId,
        lineRootId: null,
        orderItemId: i.id,
        parentItemId: null,
        withName: null,
        name: i.productName,
        variantLabel: i.variantLabel,
        note: i.note?.slice(0, 255) ?? null,
        course: null,
        quantity,
        now: true,
      });
  }

  private async orderItems(orderIds: number[]): Promise<OrderItem[]> {
    return (await this.db.query<RowDataPacket[]>(
      `SELECT id, orderId, productId, productName, variantLabel, quantity, note FROM orderitem
        WHERE orderId IN (${orderIds.map(() => '?').join(', ')}) ORDER BY id`,
      orderIds,
    )) as unknown as OrderItem[];
  }
}

interface OrderItem {
  id: number;
  orderId: number;
  productId: number | null;
  productName: string;
  variantLabel: string | null;
  quantity: number;
  note: string | null;
}

function totals(items: Item[]) {
  const sums = new Map<number, number>();
  for (const i of items)
    if (i.orderItemId !== null)
      sums.set(i.orderItemId, (sums.get(i.orderItemId) ?? 0) + left(i));
  return sums;
}

const stationFor = (routes: KitchenRoutes, productId: number | null) =>
  (productId ? routes.of.get(productId) : undefined) ?? routes.rest;
