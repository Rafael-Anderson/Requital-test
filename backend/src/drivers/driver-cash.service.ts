import { noteForBooks } from '../books/book-note';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService, type QueryParam } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { decimalToMinor, minorToDecimal, parseCashInput } from './cash';
import type { CashReceivedDto } from './dto/delivery-run.dto';

export interface CashAmount {
  currency: string;
  amount: string;
  deliveries: number;
}

// The cash a driver took at the door and has not handed in. Only deliveries
// recorded since cash was tracked count (deliveryrunstop.cashHeld = 1): older
// ones are unknown, not owed. Never summed across currencies.
@Injectable()
export class DriverCashService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
  ) {}

  private sum(rows: RowDataPacket[]): CashAmount[] {
    const by = new Map<string, { minor: number; deliveries: number }>();
    for (const r of rows) {
      const currency = r.cashCurrency as string;
      const b = by.get(currency) ?? { minor: 0, deliveries: 0 };
      b.minor += decimalToMinor(r.cashCollectedAmount as string, currency) ?? 0;
      b.deliveries += 1;
      by.set(currency, b);
    }
    return [...by].map(([currency, b]) => ({
      currency,
      amount: minorToDecimal(b.minor, currency),
      deliveries: b.deliveries,
    }));
  }

  async heldByDriver(shopId: number, driverId: number): Promise<CashAmount[]> {
    return this.sum(
      await this.db.query<RowDataPacket[]>(
        `SELECT s.cashCollectedAmount, s.cashCurrency
           FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
          WHERE s.shopId = ? AND r.driverId = ? AND s.cashHeld = 1`,
        [shopId, driverId],
      ),
    );
  }

  // Every driver holding cash, plus when each last handed some in.
  async held(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(ctx, outletId, 'deliveries.view');
    }
    const params: QueryParam[] = [ctx.shopId];
    if (outletId !== undefined) params.push(outletId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT r.driverId, d.name, s.cashCollectedAmount, s.cashCurrency
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
         JOIN driver d ON d.id = r.driverId AND d.shopId = r.shopId
        WHERE s.shopId = ? AND s.cashHeld = 1${outletId === undefined ? '' : ' AND r.outletId = ?'}
        ORDER BY d.name, r.driverId`,
      params,
    );
    const byDriver = new Map<number, RowDataPacket[]>();
    for (const r of rows) {
      const id = r.driverId as number;
      byDriver.set(id, [...(byDriver.get(id) ?? []), r]);
    }
    const last = await this.db.query<RowDataPacket[]>(
      `SELECT h.id, h.driverId, d.name, h.currency, h.expected, h.received, h.note, h.createdAt,
              u.name AS receivedBy
         FROM drivercashhandover h
         JOIN driver d ON d.id = h.driverId AND d.shopId = h.shopId
         LEFT JOIN user u ON u.id = h.receivedByUserId AND u.shopId = h.shopId
        WHERE h.shopId = ?${outletId === undefined ? '' : ' AND h.outletId = ?'}
        ORDER BY h.id DESC LIMIT 50`,
      params,
    );
    return {
      drivers: [...byDriver].map(([driverId, stops]) => ({
        driverId,
        name: stops[0].name as string,
        held: this.sum(stops),
      })),
      handovers: last.map((h) => {
        const currency = h.currency as string;
        const expected = decimalToMinor(h.expected as string, currency) ?? 0;
        const received = decimalToMinor(h.received as string, currency) ?? 0;
        return {
          id: h.id as number,
          driverId: h.driverId as number,
          name: h.name as string,
          currency,
          expected: minorToDecimal(expected, currency),
          received: minorToDecimal(received, currency),
          difference: minorToDecimal(received - expected, currency),
          note: h.note as string | null,
          receivedBy: h.receivedBy as string | null,
          createdAt: h.createdAt as Date,
        };
      }),
    };
  }

  // "Cash received": closes every held delivery of this driver in one currency.
  // A difference needs a note; the amounts are kept as they were counted.
  async receive(ctx: TenantContext, dto: CashReceivedDto) {
    const outletId = resolveOutletFilter(ctx, dto.outletId);
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(
        ctx,
        outletId,
        'deliveries.manage',
      );
    }
    const expected = parseCashInput(dto.expected, dto.currency);
    const received = parseCashInput(dto.received, dto.currency);
    if (expected === null || received === null) {
      throw new BadRequestException(`Enter the amount in ${dto.currency}`);
    }
    if (expected !== received && !dto.note) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'note_required',
        message: 'The amount is different. Add a short note to say why',
      });
    }
    const id = await this.db.transaction(async (conn) => {
      const [driver] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM driver WHERE id = ? AND shopId = ? FOR UPDATE`,
        [dto.driverId, ctx.shopId],
      );
      if (!driver[0]) throw new NotFoundException('Driver not found');
      const [stops] = await conn.query<RowDataPacket[]>(
        `SELECT s.id, s.cashCollectedAmount, s.cashCurrency
           FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
          WHERE s.shopId = ? AND r.driverId = ? AND s.cashHeld = 1 AND s.cashCurrency = ?
                ${outletId === undefined ? '' : 'AND r.outletId = ?'}
          ORDER BY s.id FOR UPDATE`,
        [
          ctx.shopId,
          dto.driverId,
          dto.currency,
          ...(outletId === undefined ? [] : [outletId]),
        ],
      );
      const now = this.sum(stops)[0];
      if (!now || decimalToMinor(now.amount, dto.currency) !== expected) {
        throw new ConflictException({
          statusCode: 409,
          code: 'cash_changed',
          message: 'The amount changed since you opened this. Check it again',
        });
      }
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO drivercashhandover (shopId, driverId, outletId, currency, expected, received, note, receivedByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          dto.driverId,
          outletId ?? null,
          dto.currency,
          minorToDecimal(expected, dto.currency),
          minorToDecimal(received, dto.currency),
          dto.note || null,
          ctx.userId,
        ],
      );
      await conn.query(
        `UPDATE deliveryrunstop SET cashHeld = 0, cashHandoverId = ?
          WHERE shopId = ? AND id IN (${stops.map(() => '?').join(', ')})`,
        [res.insertId, ctx.shopId, ...stops.map((s) => s.id as number)],
      );
      await noteForBooks(conn, ctx.shopId, 'handover', res.insertId, 'made');
      return res.insertId;
    });
    await this.audit.logCtx(ctx, {
      action: 'driver.cash_received',
      entityType: 'driver',
      entityId: dto.driverId,
      after: {
        handoverId: id,
        currency: dto.currency,
        expected: dto.expected,
        received: dto.received,
        note: dto.note ?? null,
      },
    });
    return this.held(ctx, outletId);
  }
}
