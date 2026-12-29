import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { ShopRow } from '../db/types';
import { shopOwnHosts } from '../common/storefront-url';
import { normalizeBeaconHost } from './maps-error-codes';
import type { ReportMapsErrorDto } from './dto/report-maps-error.dto';
import type { ReportMapsOkDto } from './dto/report-maps-ok.dto';

@Injectable()
export class MapsHealthService {
  constructor(private readonly db: DatabaseService) {}

  // Public beacon. Advisory: it can only ever touch rows keyed by this shop, one
  // of the known codes and one of the shop's own hosts (at most a handful of rows per
  // shop), so spoofing it cannot grow storage or reach another tenant. A host
  // that is not the shop's own is dropped silently so the endpoint never
  // reveals which hosts a shop has.
  async report(shopSlug: string, dto: ReportMapsErrorDto) {
    const at = await this.ownHost(shopSlug, dto.host);
    if (!at) return;
    const { shop, host } = at;
    const now = new Date();
    // MySQL applies the assignments left to right: firstSeenAt must be decided
    // from the OLD hitCount (0 = a fresh run of hits).
    await this.db.execute(
      `INSERT INTO mapserrorlog (shopId, code, host, hitCount, firstSeenAt, lastSeenAt)
       VALUES (?, ?, ?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE
         firstSeenAt = IF(hitCount = 0, VALUES(firstSeenAt), firstSeenAt),
         hitCount = LEAST(hitCount + 1, 4294967295),
         lastSeenAt = VALUES(lastSeenAt)`,
      [shop.id, dto.code, host, now, now],
    );
  }

  // The same trust as an error report: one row per own address, nothing else.
  async working(shopSlug: string, dto: ReportMapsOkDto) {
    const at = await this.ownHost(shopSlug, dto.host);
    if (!at) return;
    await this.db.execute(
      `INSERT INTO mapsworking (shopId, host, lastOkAt) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE lastOkAt = VALUES(lastOkAt)`,
      [at.shop.id, at.host, new Date()],
    );
  }

  private async ownHost(shopSlug: string, raw: string) {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE subdomain = ? LIMIT 1`,
      [shopSlug],
    );
    const shop = rows[0];
    if (!shop || shop.suspendedAt || !shop.published) {
      throw new NotFoundException(`Shop '${shopSlug}' not found`);
    }
    const host = normalizeBeaconHost(raw);
    return shopOwnHosts(shop).includes(host) ? { shop, host } : null;
  }
}
