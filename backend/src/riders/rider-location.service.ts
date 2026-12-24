import { randomBytes } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { hashToken } from '../common/token-hash';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import type { RiderLocationDto } from './dto';

// How often the phone reports, and how old a place may be to be worth showing.
const EVERY_SECONDS = 20;
const SHOW_MINUTES = 15;
// Said on the rider's own screen and in the docs; change them together.
const KEEP_MINUTES = 60;

// A delivery is under way from "picked up" until it is delivered or failed.
const UNDER_WAY = `EXISTS (SELECT 1 FROM deliveryrunstop s
    JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
    JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId AND o.status = 'out_for_delivery'
   WHERE r.driverId = l.driverId AND r.shopId = l.shopId AND s.status = 'pending' AND r.status IN ('dispatched', 'in_progress'))`;

const SIGNED_IN = `EXISTS (SELECT 1 FROM driver d
    JOIN user u ON u.id = d.userId AND u.shopId = d.shopId AND u.disabledAt IS NULL
    JOIN refreshtoken t ON t.familyId = l.sessionId AND t.userId = u.id AND t.revokedAt IS NULL AND t.expiresAt > NOW(3)
   WHERE d.id = l.driverId AND d.shopId = l.shopId AND d.active = 1)`;

export interface RiderPlace {
  lat: number;
  lng: number;
  accuracy: number | null;
  secondsAgo: number;
}

// Where a rider is, for their own shop, while they carry a delivery. Refusing it
// never holds a delivery up, so nothing else may depend on it. Not shown to customers.
@Injectable()
export class RiderLocationService {
  constructor(private readonly db: DatabaseService) {}

  // The phone reports with a key of its own, also while the app is in a pocket and its
  // sign-in token is locked away. The key can do nothing but report a place.
  async start(ctx: TenantContext) {
    const key = randomBytes(32).toString('base64url');
    // The person's own driver row; the insert writes nothing when no delivery is out.
    const done = await this.db.execute(
      `INSERT INTO driverlocation (driverId, shopId, sessionId, keyHash, startedAt)
       SELECT l.driverId, l.shopId, ?, ?, NOW(3)
         FROM (SELECT id AS driverId, shopId FROM driver WHERE userId = ? AND shopId = ? AND active = 1) l
        WHERE ${UNDER_WAY}
       ON DUPLICATE KEY UPDATE sessionId = VALUES(sessionId), keyHash = VALUES(keyHash), startedAt = VALUES(startedAt)`,
      [ctx.sessionId ?? '', hashToken(key), ctx.userId, ctx.shopId],
    );
    if (done.affectedRows === 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'no_delivery',
        message: 'There is no delivery under way',
      });
    }
    return { key, seconds: EVERY_SECONDS };
  }

  // `on: false` tells the phone to stop. An unknown key gets the same answer.
  async report(key: string | undefined, dto: RiderLocationDto) {
    if (!key || !/^[\w-]{43}$/.test(key)) return { on: false };
    const hash = hashToken(key);
    const saved = await this.db.execute(
      `UPDATE driverlocation l
          SET l.lat = ?, l.lng = ?, l.accuracy = ?, l.at = NOW(3) - INTERVAL ? SECOND
        WHERE l.keyHash = ? AND ${SIGNED_IN} AND ${UNDER_WAY}`,
      [dto.lat, dto.lng, dto.accuracy ?? null, dto.agoSeconds ?? 0, hash],
    );
    if (saved.affectedRows > 0) return { on: true };
    await this.db.execute(`DELETE FROM driverlocation WHERE keyHash = ?`, [
      hash,
    ]);
    return { on: false };
  }

  async stop(ctx: TenantContext) {
    await this.db.execute(
      `DELETE l FROM driverlocation l JOIN driver d ON d.id = l.driverId
        WHERE d.userId = ? AND d.shopId = ? AND l.shopId = d.shopId`,
      [ctx.userId, ctx.shopId],
    );
    return { on: false };
  }

  // The last delivery ended: the place goes at once.
  async endIfDone(ctx: TenantContext) {
    await this.db.execute(
      `DELETE l FROM driverlocation l JOIN driver d ON d.id = l.driverId
        WHERE d.userId = ? AND l.shopId = ? AND NOT ${UNDER_WAY}`,
      [ctx.userId, ctx.shopId],
    );
  }

  // Whatever way a delivery ended (staff closed it, the phone died).
  @Cron('*/5 * * * *')
  async clear() {
    await this.db.execute(
      `DELETE l FROM driverlocation l
        WHERE COALESCE(l.at, l.startedAt) < NOW(3) - INTERVAL ? MINUTE OR NOT ${UNDER_WAY} OR NOT ${SIGNED_IN}`,
      [KEEP_MINUTES],
    );
  }

  // For staff who may see that branch's deliveries: the caller checks that and passes
  // drivers of its own orders only.
  async of(
    shopId: number,
    driverIds: number[],
  ): Promise<Map<number, RiderPlace>> {
    if (!driverIds.length) return new Map();
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT l.driverId, l.lat, l.lng, l.accuracy, GREATEST(0, TIMESTAMPDIFF(SECOND, l.at, NOW(3))) AS ago
         FROM driverlocation l
        WHERE l.shopId = ? AND l.driverId IN (${driverIds.map(() => '?').join(', ')})
          AND l.at > NOW(3) - INTERVAL ${SHOW_MINUTES} MINUTE AND ${UNDER_WAY}`,
      [shopId, ...driverIds],
    );
    return new Map(
      rows.map((r) => [
        r.driverId as number,
        {
          lat: Number(r.lat),
          lng: Number(r.lng),
          accuracy: r.accuracy as number | null,
          secondsAgo: Number(r.ago),
        },
      ]),
    );
  }
}
