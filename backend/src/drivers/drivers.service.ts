import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { QueryParam } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import type { DriverRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { RIDER_ONLINE } from '../riders/rider-candidates';
import { startOfDay } from '../riders/slot-time';
import { DriverCashService } from './driver-cash.service';
import {
  CreateDriverDto,
  ListDriversQueryDto,
  UpdateDriverDto,
} from './dto/driver.dto';

// A driver works at every branch in driveroutlet.
const AT_OUTLET =
  'id IN (SELECT driverId FROM driveroutlet WHERE outletId = ?)';

type DriverResponse = Omit<DriverRow, 'active'> & { active: boolean };

// A merchant's OWN drivers. A driver may be linked to a staff account
// (driver.userId, see auth/staff-accounts.service.ts) or work by run links only. Every query is scoped
// by shopId, and a branch user is pinned to its outlet through
// resolveOutletFilter (a driver at another outlet is a 404, never a 403).
@Injectable()
export class DriversService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
    private readonly cash: DriverCashService,
  ) {}

  async findAll(
    ctx: TenantContext,
    query: ListDriversQueryDto,
  ): Promise<DriverResponse[]> {
    const outletId = resolveOutletFilter(ctx, query.outletId);
    if (outletId !== undefined) {
      // A list with a RESOLVED outlet must assert the permission too: only an
      // unresolved (shop-wide admin) list skips it.
      await this.branchRoles.assertPermission(ctx, outletId, 'deliveries.view');
    }
    const conditions = ['shopId = ?'];
    const params: QueryParam[] = [ctx.shopId];
    if (outletId !== undefined) {
      conditions.push(AT_OUTLET);
      params.push(outletId);
    }
    if (query.active !== undefined) {
      conditions.push('active = ?');
      params.push(query.active === 'true' ? 1 : 0);
    }
    return this.db.query<(DriverRow & RowDataPacket)[]>(
      `SELECT * FROM driver WHERE ${conditions.join(' AND ')} ORDER BY active DESC, name ASC`,
      params,
    );
  }

  // The Riders page: who is online, what each has to do, and the cash they hold.
  // For one branch, its own deliveries and cash only, plus anyone who still
  // holds that branch's cash but no longer works there.
  async board(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    const cash = await this.cash.held(ctx, outletId);
    const at = outletId === undefined ? '' : ' AND r.outletId = ?';
    const atParams = outletId === undefined ? [] : [outletId];
    const holding = cash.drivers.map((d) => d.driverId);
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT timezone FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const drivers = await this.db.query<RowDataPacket[]>(
      `SELECT d.id, d.name, d.phone, d.active, d.userId, d.lastSeenAt,
              ${RIDER_ONLINE} AS isOnline,
              (SELECT u.invitePending FROM user u WHERE u.id = d.userId AND u.shopId = d.shopId) AS invitePending
         FROM driver d
        WHERE d.shopId = ?${
          outletId === undefined
            ? ''
            : ` AND (d.${AT_OUTLET}${holding.length ? ` OR d.id IN (${holding.map(() => '?').join(', ')})` : ''})`
        }
        ORDER BY d.active DESC, d.name, d.id`,
      [ctx.shopId, ...atParams, ...(outletId === undefined ? [] : holding)],
    );
    if (drivers.length === 0) return { riders: [], handovers: cash.handovers };
    const ids = drivers.map((d) => d.id as number);
    const list = `(${ids.map(() => '?').join(', ')})`;
    const [counts, outlets, areas] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT r.driverId,
                SUM(s.activeOrderId IS NOT NULL AND r.status IN ('draft', 'dispatched', 'in_progress')) AS activeOrders,
                SUM(s.status = 'delivered' AND s.deliveredAt >= ?) AS deliveredToday
           FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
          WHERE s.shopId = ? AND r.driverId IN ${list}${at}
          GROUP BY r.driverId`,
        [startOfDay(shop.timezone as string), ctx.shopId, ...ids, ...atParams],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT driverId, outletId FROM driveroutlet WHERE driverId IN ${list} ORDER BY outletId`,
        ids,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT x.driverId, g.nameEn AS name FROM driverregion x JOIN region g ON g.id = x.regionId WHERE x.driverId IN ${list}
         UNION ALL
         SELECT x.driverId, z.name FROM driverzone x JOIN deliveryzone z ON z.id = x.zoneId WHERE x.driverId IN ${list}
         ORDER BY name`,
        [...ids, ...ids],
      ),
    ]);
    const count = new Map(counts.map((c) => [c.driverId as number, c]));
    const held = new Map(cash.drivers.map((d) => [d.driverId, d.held]));
    const of = (rows: RowDataPacket[], id: number) =>
      rows.filter((x) => x.driverId === id);
    return {
      riders: drivers.map((d) => {
        const id = d.id as number;
        return {
          id,
          name: d.name as string,
          phone: d.phone as string,
          active: Boolean(d.active),
          userId: d.userId as number | null,
          invitePending: Boolean(d.invitePending),
          isOnline: Boolean(d.active) && Number(d.isOnline) === 1,
          lastSeenAt: d.lastSeenAt as Date | null,
          outletIds: of(outlets, id).map((o) => o.outletId as number),
          // Empty = every area.
          areas: of(areas, id).map((a) => a.name as string),
          activeOrders: Number(count.get(id)?.activeOrders ?? 0),
          deliveredToday: Number(count.get(id)?.deliveredToday ?? 0),
          cashHeld: held.get(id) ?? [],
        };
      }),
      handovers: cash.handovers,
    };
  }

  // The one scoped lookup every by-id operation goes through. `permission` is
  // checked against the FETCHED row's own outlet, not the request's.
  async load(
    ctx: TenantContext,
    id: number,
    permission: 'deliveries.view' | 'deliveries.manage',
  ): Promise<DriverRow> {
    const outletId = resolveOutletFilter(ctx);
    const conditions = ['id = ?', 'shopId = ?'];
    const params: QueryParam[] = [id, ctx.shopId];
    if (outletId !== undefined) {
      conditions.push(AT_OUTLET);
      params.push(outletId);
    }
    const rows = await this.db.query<(DriverRow & RowDataPacket)[]>(
      `SELECT * FROM driver WHERE ${conditions.join(' AND ')}`,
      params,
    );
    if (rows.length === 0)
      throw new NotFoundException(`Driver ${id} not found`);
    await this.branchRoles.assertPermission(
      ctx,
      outletId ?? rows[0].outletId,
      permission,
    );
    return rows[0];
  }

  // A driver with a login is changed on the Team page, so the name, phone and
  // on/off of the account and of the driver can never disagree.
  private assertNoAccount(driver: DriverRow) {
    if (driver.userId !== null) {
      throw new ConflictException(
        'This driver has an account. Change it in Settings > Team.',
      );
    }
  }

  findOne(ctx: TenantContext, id: number) {
    return this.load(ctx, id, 'deliveries.view');
  }

  async create(ctx: TenantContext, dto: CreateDriverDto) {
    const outletId = resolveOutletFilter(ctx, dto.outletId);
    if (outletId === undefined) {
      throw new BadRequestException('outletId is required');
    }
    const outlets = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, ctx.shopId],
    );
    if (outlets.length === 0) {
      throw new BadRequestException('outletId is invalid for this shop');
    }
    await this.branchRoles.assertPermission(ctx, outletId, 'deliveries.manage');
    const result = await this.db.transaction(async (conn) => {
      const [created] = await conn.query<ResultSetHeader>(
        `INSERT INTO driver (shopId, outletId, name, phone) VALUES (?, ?, ?, ?)`,
        [ctx.shopId, outletId, dto.name, dto.phone],
      );
      await conn.query(
        `INSERT INTO driveroutlet (driverId, outletId) VALUES (?, ?)`,
        [created.insertId, outletId],
      );
      return created;
    });
    await this.audit.logCtx(ctx, {
      action: 'driver.created',
      entityType: 'driver',
      entityId: result.insertId,
      after: { name: dto.name, outletId },
    });
    return this.findOne(ctx, result.insertId);
  }

  async update(ctx: TenantContext, id: number, dto: UpdateDriverDto) {
    const before = await this.load(ctx, id, 'deliveries.manage');
    this.assertNoAccount(before);
    const set = buildSetClause({
      name: dto.name,
      phone: dto.phone,
      active: dto.active === undefined ? undefined : dto.active ? 1 : 0,
    });
    if (!set) return before;
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE driver SET ${set.setClause}, updatedAt = NOW(3) WHERE id = ? AND shopId = ?`,
        [...set.params, id, ctx.shopId],
      );
      // A deactivated driver's links die with it, in the same transaction, so
      // there is no window in which an inactive driver still holds a live link.
      // (DriverAppService also joins driver.active on every request.)
      if (dto.active === false) {
        await conn.query(
          `UPDATE deliveryrunlink SET revokedAt = NOW(3)
            WHERE driverId = ? AND shopId = ? AND revokedAt IS NULL`,
          [id, ctx.shopId],
        );
      }
    });
    await this.audit.logCtx(ctx, {
      action:
        dto.active === false
          ? 'driver.deactivated'
          : dto.active === true && !before.active
            ? 'driver.activated'
            : 'driver.updated',
      entityType: 'driver',
      entityId: id,
      before: { name: before.name, phone: before.phone, active: before.active },
      after: { name: dto.name, phone: dto.phone, active: dto.active },
    });
    return this.findOne(ctx, id);
  }

  // Delete when the driver has no history; otherwise deactivate (and kill its
  // links), because runs and cash records keep pointing at the row.
  async remove(ctx: TenantContext, id: number) {
    const driver = await this.load(ctx, id, 'deliveries.manage');
    this.assertNoAccount(driver);
    const result = await this.db.transaction(async (conn) => {
      // Driver row first, the same order DriverLinksService.issue takes.
      await conn.query(
        `SELECT id FROM driver WHERE id = ? AND shopId = ? FOR UPDATE`,
        [id, ctx.shopId],
      );
      await conn.query(
        `UPDATE deliveryrunlink SET revokedAt = NOW(3)
          WHERE driverId = ? AND shopId = ? AND revokedAt IS NULL`,
        [id, ctx.shopId],
      );
      const [runs] = await conn.query<RowDataPacket[]>(
        `SELECT 1 FROM deliveryrun WHERE driverId = ? AND shopId = ? LIMIT 1 FOR UPDATE`,
        [id, ctx.shopId],
      );
      const [paid] = await conn.query<RowDataPacket[]>(
        `SELECT 1 FROM \`order\` WHERE cashCollectedByDriverId = ? AND shopId = ? LIMIT 1`,
        [id, ctx.shopId],
      );
      if (runs.length > 0 || paid.length > 0) {
        await conn.query(
          `UPDATE driver SET active = 0 WHERE id = ? AND shopId = ?`,
          [id, ctx.shopId],
        );
        return { deleted: false, deactivated: true };
      }
      await conn.query(`DELETE FROM driver WHERE id = ? AND shopId = ?`, [
        id,
        ctx.shopId,
      ]);
      return { deleted: true, deactivated: false };
    });
    await this.audit.logCtx(ctx, {
      action: result.deleted ? 'driver.deleted' : 'driver.deactivated',
      entityType: 'driver',
      entityId: id,
      before: { name: driver.name, active: driver.active },
    });
    return result;
  }
}
