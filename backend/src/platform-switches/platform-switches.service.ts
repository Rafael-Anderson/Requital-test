import { Injectable } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { PlatformswitchRow } from '../db/types';
import {
  PLATFORM_SWITCHES,
  PLATFORM_SWITCH_NAMES,
  type PlatformSwitch,
} from './platform-switch-list';

@Injectable()
export class PlatformSwitchesService {
  constructor(private readonly db: DatabaseService) {}

  // No row is off. Read at call time, so a change works at once.
  // Pass `conn` inside a transaction.
  async isOn(name: PlatformSwitch, conn?: PoolConnection): Promise<boolean> {
    const sql = `SELECT enabled FROM platformswitch WHERE name = ?`;
    const rows = conn
      ? (
          await conn.query<(PlatformswitchRow & RowDataPacket)[]>(sql, [name])
        )[0]
      : await this.db.query<(PlatformswitchRow & RowDataPacket)[]>(sql, [name]);
    return Boolean(rows[0]?.enabled);
  }

  async list() {
    const rows = await this.db.query<
      (PlatformswitchRow & { updatedByName: string | null } & RowDataPacket)[]
    >(
      `SELECT s.*, a.name AS updatedByName FROM platformswitch s
         LEFT JOIN platformadmin a ON a.id = s.updatedBy`,
    );
    return PLATFORM_SWITCH_NAMES.filter((n) => n !== 'merchant_billing').map(
      (name) => {
        const row = rows.find((r) => r.name === name);
        return {
          name,
          ...PLATFORM_SWITCHES[name],
          enabled: Boolean(row?.enabled),
          updatedAt: row?.updatedAt ?? null,
          updatedBy: row?.updatedByName ?? null,
        };
      },
    );
  }

  async write(
    conn: PoolConnection,
    name: PlatformSwitch,
    enabled: boolean,
    adminId: number,
  ) {
    await conn.query(
      `INSERT INTO platformswitch (name, enabled, updatedBy) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), updatedBy = VALUES(updatedBy),
                               updatedAt = CURRENT_TIMESTAMP(3)`,
      [name, enabled, adminId],
    );
  }
}
