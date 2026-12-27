import { BadRequestException } from '@nestjs/common';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';

// A rider's branches and areas, written inside the caller's transaction. Shared
// by the Team page (staff accounts) and the drivers list.
export interface DriverProfile {
  outletIds?: number[];
  regionIds?: number[];
  zoneIds?: number[];
}

async function assertAll(
  conn: PoolConnection,
  sql: string,
  shopId: number,
  ids: number[],
  message: string,
) {
  if (!ids.length) return;
  const [rows] = await conn.query<RowDataPacket[]>(
    sql.replace('(?)', `(${ids.map(() => '?').join(', ')})`),
    [...ids, shopId],
  );
  if (new Set(rows.map((r) => r.id as number)).size !== ids.length) {
    throw new BadRequestException(message);
  }
}

const unique = (ids: number[]) => [...new Set(ids)];

// Every id is proved to belong to the shop (a region: to the shop's country)
// before it is written. Another shop's branch reads the same as a missing one.
export async function writeDriverProfile(
  conn: PoolConnection,
  shopId: number,
  driverId: number,
  profile: DriverProfile,
) {
  if (profile.outletIds !== undefined) {
    const ids = unique(profile.outletIds);
    if (!ids.length) {
      throw new BadRequestException('Choose at least one branch for the rider');
    }
    await assertAll(
      conn,
      `SELECT id FROM outlet WHERE id IN (?) AND shopId = ?`,
      shopId,
      ids,
      'Outlet does not belong to this shop',
    );
    await conn.query(`DELETE FROM driveroutlet WHERE driverId = ?`, [driverId]);
    await conn.query(
      `INSERT INTO driveroutlet (driverId, outletId) VALUES ${ids.map(() => '(?, ?)').join(', ')}`,
      ids.flatMap((id) => [driverId, id]),
    );
    // driver.outletId is the first branch: keep it when it is still one of them.
    await conn.query(
      `UPDATE driver SET outletId = IF(outletId IN (${ids.map(() => '?').join(', ')}), outletId, ?), updatedAt = NOW(3)
        WHERE id = ? AND shopId = ?`,
      [...ids, ids[0], driverId, shopId],
    );
  }
  if (profile.regionIds !== undefined) {
    const ids = unique(profile.regionIds);
    await assertAll(
      conn,
      `SELECT r.id FROM region r WHERE r.id IN (?)
          AND r.countryCode = (SELECT countryCode FROM shop WHERE id = ?)`,
      shopId,
      ids,
      'Choose areas from the list',
    );
    await conn.query(`DELETE FROM driverregion WHERE driverId = ?`, [driverId]);
    if (ids.length) {
      await conn.query(
        `INSERT INTO driverregion (driverId, regionId) VALUES ${ids.map(() => '(?, ?)').join(', ')}`,
        ids.flatMap((id) => [driverId, id]),
      );
    }
  }
  if (profile.zoneIds !== undefined) {
    const ids = unique(profile.zoneIds);
    await assertAll(
      conn,
      `SELECT z.id FROM deliveryzone z JOIN outlet o ON o.id = z.outletId
        WHERE z.id IN (?) AND o.shopId = ?`,
      shopId,
      ids,
      'Choose areas from the list',
    );
    await conn.query(`DELETE FROM driverzone WHERE driverId = ?`, [driverId]);
    if (ids.length) {
      await conn.query(
        `INSERT INTO driverzone (driverId, zoneId) VALUES ${ids.map(() => '(?, ?)').join(', ')}`,
        ids.flatMap((id) => [driverId, id]),
      );
    }
  }
}

// Gives a staff account its driver record: the one named, else an existing
// driver of the same shop with the same phone and no account, else a new one.
// The history (runs, photos, cash) stays on the driver row.
export async function linkDriverToUser(
  conn: PoolConnection,
  shopId: number,
  user: { id: number; name: string; phone: string },
  opts: { driverId?: number; outletId: number },
): Promise<number> {
  const [linked] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM driver WHERE userId = ? AND shopId = ? FOR UPDATE`,
    [user.id, shopId],
  );
  if (linked[0]) {
    await conn.query(
      `UPDATE driver SET active = 1, name = ?, phone = ?, updatedAt = NOW(3) WHERE id = ?`,
      [user.name.slice(0, 120), user.phone, linked[0].id],
    );
    return linked[0].id as number;
  }
  let driverId = opts.driverId;
  if (driverId === undefined) {
    // Drivers' phones were typed freely, so compare the last nine digits.
    const [same] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM driver
        WHERE shopId = ? AND userId IS NULL
          AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 9) = RIGHT(?, 9)
        ORDER BY active DESC, id ASC LIMIT 2`,
      [shopId, user.phone.replace(/\D/g, '')],
    );
    if (same.length === 1) driverId = same[0].id as number;
  }
  if (driverId !== undefined) {
    const [claimed] = await conn.query<ResultSetHeader>(
      `UPDATE driver SET userId = ?, active = 1, name = ?, phone = ?, updatedAt = NOW(3)
        WHERE id = ? AND shopId = ? AND userId IS NULL`,
      [user.id, user.name.slice(0, 120), user.phone, driverId, shopId],
    );
    if (claimed.affectedRows === 0) {
      throw new BadRequestException(
        'That driver was not found or already has an account',
      );
    }
    return driverId;
  }
  await assertAll(
    conn,
    `SELECT id FROM outlet WHERE id IN (?) AND shopId = ?`,
    shopId,
    [opts.outletId],
    'Outlet does not belong to this shop',
  );
  const [created] = await conn.query<ResultSetHeader>(
    `INSERT INTO driver (shopId, outletId, userId, name, phone) VALUES (?, ?, ?, ?, ?)`,
    [shopId, opts.outletId, user.id, user.name.slice(0, 120), user.phone],
  );
  await conn.query(
    `INSERT INTO driveroutlet (driverId, outletId) VALUES (?, ?)`,
    [created.insertId, opts.outletId],
  );
  return created.insertId;
}

// Stops a driver from delivering: no new runs, and every open link dies.
export async function deactivateDriverOfUser(
  conn: PoolConnection,
  shopId: number,
  userId: number,
) {
  await conn.query(
    `UPDATE driver SET active = 0, updatedAt = NOW(3) WHERE userId = ? AND shopId = ?`,
    [userId, shopId],
  );
  await conn.query(
    `UPDATE deliveryrunlink l JOIN driver d ON d.id = l.driverId
        SET l.revokedAt = NOW(3)
      WHERE d.userId = ? AND d.shopId = ? AND l.revokedAt IS NULL`,
    [userId, shopId],
  );
}
