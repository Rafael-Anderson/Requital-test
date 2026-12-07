// AI scan limits and usage. One scanaiusage row per scan that tries the AI
// reader; it holds counts, the model, the estimated cost and the outcome, and
// NO document content.
//
// The monthly limit is enforced by reserving: a 'pending' row is inserted
// BEFORE the API call, in a transaction that first locks the shop row, so two
// simultaneous scans at 99 of 100 cannot both get through. Every reserved row
// counts, whatever its outcome (a failed call can still have cost money). A
// month is the calendar month in UTC.

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { estimateCostUsd, scanAiConfig } from './extractors/scan-ai-config';
import type { AiCallUsage } from './extractors/vision-llm.extractor';

export type UsageOutcome =
  | 'pending'
  | 'ok'
  | 'invalid_output'
  | 'refused'
  | 'timeout'
  | 'rate_limited'
  | 'api_error'
  | 'auth_error'
  | 'network_error';

export interface MonthWindow {
  month: string; // YYYY-MM
  start: Date;
  end: Date;
}

export function monthWindow(month?: string, now = new Date()): MonthWindow {
  let y: number;
  let m: number; // 0-based
  if (month !== undefined) {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (!match) throw new BadRequestException('month must be YYYY-MM');
    y = Number(match[1]);
    m = Number(match[2]) - 1;
    if (m < 0 || m > 11 || y < 2000 || y > 2100) {
      throw new BadRequestException('month must be YYYY-MM');
    }
  } else {
    y = now.getUTCFullYear();
    m = now.getUTCMonth();
  }
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 1));
  return { month: `${y}-${String(m + 1).padStart(2, '0')}`, start, end };
}

export interface ShopAiUsage {
  month: string;
  used: number;
  limit: number;
  limitSource: 'shop' | 'platform';
}

export type ReserveResult =
  { ok: true; usageId: number } | { ok: false; used: number; limit: number };

@Injectable()
export class ScanAiUsageService {
  constructor(private readonly db: DatabaseService) {}

  async limitFor(
    shopId: number,
  ): Promise<{ limit: number; source: 'shop' | 'platform' }> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT monthlyLimit FROM scanailimit WHERE shopId = ?`,
      [shopId],
    );
    if (rows[0]) return { limit: Number(rows[0].monthlyLimit), source: 'shop' };
    return { limit: scanAiConfig().defaultMonthlyLimit, source: 'platform' };
  }

  async shopUsage(shopId: number): Promise<ShopAiUsage> {
    const w = monthWindow();
    const [{ limit, source }, rows] = await Promise.all([
      this.limitFor(shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM scanaiusage WHERE shopId = ? AND createdAt >= ? AND createdAt < ?`,
        [shopId, w.start, w.end],
      ),
    ]);
    return {
      month: w.month,
      used: Number(rows[0]?.n ?? 0),
      limit,
      limitSource: source,
    };
  }

  // Reserve one AI scan for this shop this month, or report that the limit is
  // reached. Read the limit before the transaction (nested-pool rule).
  async reserve(
    shopId: number,
    userId: number | null,
    model: string,
    documentType: 'image' | 'pdf',
    pages: number | null,
  ): Promise<ReserveResult> {
    const { limit } = await this.limitFor(shopId);
    const w = monthWindow();
    return this.db.transaction(async (conn) => {
      await conn.query(`SELECT id FROM shop WHERE id = ? FOR UPDATE`, [shopId]);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM scanaiusage WHERE shopId = ? AND createdAt >= ? AND createdAt < ?`,
        [shopId, w.start, w.end],
      );
      const used = Number(rows[0]?.n ?? 0);
      if (used >= limit) return { ok: false as const, used, limit };
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO scanaiusage (shopId, userId, model, documentType, pages, outcome)
         VALUES (?, ?, ?, ?, ?, 'pending')`,
        [shopId, userId, model, documentType, pages],
      );
      return { ok: true as const, usageId: res.insertId };
    });
  }

  async finish(
    usageId: number,
    outcome: Exclude<UsageOutcome, 'pending'>,
    usage: AiCallUsage,
    durationMs: number,
  ): Promise<void> {
    const cfg = scanAiConfig();
    const cost =
      usage.inputTokens !== null && usage.outputTokens !== null
        ? estimateCostUsd(usage.inputTokens, usage.outputTokens, cfg)
        : null;
    await this.db.execute(
      `UPDATE scanaiusage
          SET outcome = ?, inputTokens = ?, outputTokens = ?, estimatedCostUsd = ?,
              httpStatus = ?, durationMs = ?
        WHERE id = ?`,
      [
        outcome,
        usage.inputTokens,
        usage.outputTokens,
        cost === null ? null : cost.toFixed(6),
        usage.httpStatus,
        Math.max(0, Math.round(durationMs)),
        usageId,
      ],
    );
  }

  // Platform admin: scans and estimated cost per shop for one month, plus the
  // total. Only shops that used the AI reader that month are listed.
  async platformUsage(month?: string) {
    const w = monthWindow(month);
    const cfg = scanAiConfig();
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT u.shopId, s.name AS shopName, s.subdomain,
              COUNT(*) AS scans,
              SUM(u.outcome = 'ok') AS succeeded,
              COALESCE(SUM(u.inputTokens), 0) AS inputTokens,
              COALESCE(SUM(u.outputTokens), 0) AS outputTokens,
              COALESCE(SUM(u.estimatedCostUsd), 0) AS estimatedCostUsd,
              l.monthlyLimit
         FROM scanaiusage u
         JOIN shop s ON s.id = u.shopId
         LEFT JOIN scanailimit l ON l.shopId = u.shopId
        WHERE u.createdAt >= ? AND u.createdAt < ?
        GROUP BY u.shopId, s.name, s.subdomain, l.monthlyLimit
        ORDER BY estimatedCostUsd DESC, u.shopId ASC`,
      [w.start, w.end],
    );
    const shops = rows.map((r) => ({
      shopId: Number(r.shopId),
      shopName: String(r.shopName),
      subdomain: r.subdomain === null ? null : String(r.subdomain),
      scans: Number(r.scans),
      succeeded: Number(r.succeeded ?? 0),
      inputTokens: Number(r.inputTokens),
      outputTokens: Number(r.outputTokens),
      estimatedCostUsd: Number(Number(r.estimatedCostUsd).toFixed(6)),
      limit:
        r.monthlyLimit === null
          ? cfg.defaultMonthlyLimit
          : Number(r.monthlyLimit),
      limitSource:
        r.monthlyLimit === null ? ('platform' as const) : ('shop' as const),
    }));
    const total = shops.reduce(
      (t, s) => ({
        scans: t.scans + s.scans,
        estimatedCostUsd: t.estimatedCostUsd + s.estimatedCostUsd,
      }),
      { scans: 0, estimatedCostUsd: 0 },
    );
    return {
      month: w.month,
      defaultLimit: cfg.defaultMonthlyLimit,
      model: cfg.model,
      configured: !!cfg.apiKey,
      shops,
      total: {
        scans: total.scans,
        estimatedCostUsd: Number(total.estimatedCostUsd.toFixed(6)),
      },
    };
  }

  // One shop's limit, for the platform shop page.
  async platformShopLimit(shopId: number) {
    await this.assertShop(shopId);
    const [{ limit, source }, usage] = await Promise.all([
      this.limitFor(shopId),
      this.shopUsage(shopId),
    ]);
    return {
      shopId,
      limit,
      limitSource: source,
      defaultLimit: scanAiConfig().defaultMonthlyLimit,
      usedThisMonth: usage.used,
      month: usage.month,
    };
  }

  // null = back to the platform default.
  async setShopLimit(
    shopId: number,
    limit: number | null,
    platformAdminId: number,
  ) {
    await this.assertShop(shopId);
    if (limit === null) {
      await this.db.execute(`DELETE FROM scanailimit WHERE shopId = ?`, [
        shopId,
      ]);
    } else {
      await this.db.execute(
        `INSERT INTO scanailimit (shopId, monthlyLimit, updatedAt, updatedBy)
         VALUES (?, ?, CURRENT_TIMESTAMP(3), ?)
         ON DUPLICATE KEY UPDATE monthlyLimit = VALUES(monthlyLimit),
           updatedAt = VALUES(updatedAt), updatedBy = VALUES(updatedBy)`,
        [shopId, limit, platformAdminId],
      );
    }
    return this.platformShopLimit(shopId);
  }

  private async assertShop(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!rows[0]) throw new NotFoundException('Shop not found');
  }
}
