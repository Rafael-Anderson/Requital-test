import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import type { NotFoundLogRow, ShopRow, UrlRedirectRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import { parseCsv } from '../common/csv.util';
import { shopOwnHosts } from '../common/storefront-url';
import { publicProductSql } from '../public/public-visibility';
import { CreateUrlRedirectDto } from './dto/create-url-redirect.dto';
import { UpdateUrlRedirectDto } from './dto/update-url-redirect.dto';
import { ListUrlRedirectsQueryDto } from './dto/list-url-redirects-query.dto';
import { LogNotFoundDto } from './dto/log-not-found.dto';
import { RedirectHitDto } from './dto/record-redirect-hits.dto';
import {
  MAX_REDIRECTS_PER_SHOP,
  canonicalizeRequestPath,
  checkChain,
  fallbackSlugFor,
  normalizeNotFoundPath,
  referrerHost,
  resolveRedirect,
  validateFromPath,
  validateStatusCode,
  validateTarget,
  type RedirectEntry,
  type ResolvedRedirect,
  type ValidTarget,
} from './redirect-rules';

// The 404 log is written by an UNAUTHENTICATED endpoint, so it is advisory and
// bounded: distinct paths per shop are capped and the row seen longest ago is
// dropped to make room, so the list stays the shop's RECENT 404s. Bot noise
// (wp-admin, .php, .env, ...) is never logged (redirect-rules.ts).
const MAX_NOT_FOUND_PATHS_PER_SHOP = 5_000;
const MAX_IMPORT_ROWS = MAX_REDIRECTS_PER_SHOP;
const IMPORT_REPORT_ROW_CAP = 1_000;
const UPSERT_CHUNK = 500;

// invalid = the row itself is wrong (bad path, other host, reserved...);
// loop = the row is valid but would create a loop or a chain of redirects.
export type ImportAction = 'create' | 'update' | 'skip' | 'invalid' | 'loop';

export interface ImportRowReport {
  rowNumber: number;
  from: string;
  to: string;
  status: number;
  action: ImportAction;
  errors: string[];
  // The target is not a product, collection or page this shop has. Saved
  // anyway (the page may be created next), but the merchant is told.
  warnings: string[];
}

export interface ImportReport {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  // invalid + loops (kept for older clients).
  errors: number;
  invalid: number;
  loops: number;
  warnings: number;
  // Errors first, then the rest, capped; the counts above are always complete.
  rows: ImportRowReport[];
  truncated: boolean;
}

interface PlannedRow {
  from: string;
  to: string;
  status: number;
  action: 'create' | 'update' | 'skip';
}

type RedirectRow = UrlRedirectRow & RowDataPacket;

// What a redirect target may point at, for the "this page does not exist"
// warning. Loaded once per write or import.
export interface TargetCatalog {
  productSlugs: ReadonlySet<string>;
  collectionSlugs: ReadonlySet<string>;
  brandIds: ReadonlySet<string>;
}

// Storefront pages that exist for every shop (no catalogue row behind them).
const ALWAYS_PAGES = new Set([
  'cart',
  'checkout',
  'account',
  'policies',
  'newsletter',
  'bio',
  'search',
]);

// A warning when the target is not a product, collection or page of this
// shop, else null. Never blocks: the page may simply be created later.
export function targetWarning(
  target: ValidTarget,
  catalog: TargetCatalog,
): string | null {
  const path = target.canonicalPath;
  if (path === null || path === '/') return null;
  const segments = path
    .split('/')
    .slice(1)
    .map((x) => {
      try {
        return decodeURIComponent(x);
      } catch {
        return x;
      }
    });
  const [first, second] = segments;
  if (ALWAYS_PAGES.has(first)) return null;
  if (segments.length === 2) {
    if (first === 'products' && catalog.productSlugs.has(second)) return null;
    if (first === 'collections' && catalog.collectionSlugs.has(second))
      return null;
    if (first === 'brands' && catalog.brandIds.has(second)) return null;
  }
  return `No product, collection or page was found at ${path}. The redirect is saved; check the target.`;
}

// CSV cells are text the merchant opens in a spreadsheet: neutralise formula
// starters (the ANL-11 rule) and quote.
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

@Injectable()
export class UrlRedirectsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // ---------------------------------------------------------------- admin

  async list(ctx: TenantContext, query: ListUrlRedirectsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);
    const where = ['shopId = ?'];
    const params: (string | number)[] = [ctx.shopId];
    if (query.search?.trim()) {
      const like = `%${escapeLike(query.search.trim().toLowerCase())}%`;
      where.push('(fromPath LIKE ? OR toTarget LIKE ?)');
      params.push(like, like);
    }
    const [countRows, data] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM urlredirect WHERE ${where.join(' AND ')}`,
        params,
      ),
      this.db.query<RedirectRow[]>(
        `SELECT * FROM urlredirect WHERE ${where.join(' AND ')}
         ORDER BY ${query.sort === 'hits' ? 'hitCount DESC, id DESC' : 'id DESC'}
         LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    return {
      data,
      page,
      pageSize,
      total: Number(countRows[0].total),
      limit: MAX_REDIRECTS_PER_SHOP,
    };
  }

  async create(ctx: TenantContext, dto: CreateUrlRedirectDto) {
    const shop = await this.loadShopById(ctx.shopId);
    const hosts = shopOwnHosts(shop);
    const existing = await this.loadEntries(ctx.shopId);
    if (existing.size >= MAX_REDIRECTS_PER_SHOP) {
      throw new ConflictException(
        `A shop can have at most ${MAX_REDIRECTS_PER_SHOP} redirects`,
      );
    }
    const valid = this.validateOne(
      dto.fromPath,
      dto.toTarget,
      dto.statusCode ?? 301,
      existing,
      hosts,
    );
    const active = dto.active ?? true;
    try {
      const result = await this.db.execute(
        `INSERT INTO urlredirect (shopId, fromPath, toTarget, statusCode, active, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          valid.from,
          valid.target.value,
          valid.status,
          active,
          new Date(),
        ],
      );
      await this.auditLogService.logCtx(ctx, {
        action: 'url_redirect.created',
        entityType: 'url_redirect',
        entityId: result.insertId,
        after: { fromPath: valid.from, toTarget: valid.target.value },
      });
      return this.withWarning(
        ctx.shopId,
        await this.findOne(ctx, result.insertId),
        valid.target,
      );
    } catch (error) {
      this.rethrowDuplicate(error, valid.from);
    }
  }

  async update(ctx: TenantContext, id: number, dto: UpdateUrlRedirectDto) {
    const current = await this.findOne(ctx, id);
    const shop = await this.loadShopById(ctx.shopId);
    const hosts = shopOwnHosts(shop);
    const existing = await this.loadEntries(ctx.shopId);
    // Validate the edited row against everyone ELSE: its own old entry must not
    // take part in the loop/chain walk.
    existing.delete(current.fromPath);
    const valid = this.validateOne(
      dto.fromPath ?? current.fromPath,
      dto.toTarget ?? current.toTarget,
      dto.statusCode ?? current.statusCode,
      existing,
      hosts,
    );
    try {
      await this.db.execute(
        `UPDATE urlredirect SET fromPath = ?, toTarget = ?, statusCode = ?, active = ?, updatedAt = ?
         WHERE id = ? AND shopId = ?`,
        [
          valid.from,
          valid.target.value,
          valid.status,
          dto.active ?? current.active,
          new Date(),
          id,
          ctx.shopId,
        ],
      );
    } catch (error) {
      this.rethrowDuplicate(error, valid.from);
    }
    await this.auditLogService.logCtx(ctx, {
      action: 'url_redirect.updated',
      entityType: 'url_redirect',
      entityId: id,
      before: { fromPath: current.fromPath, toTarget: current.toTarget },
      after: { fromPath: valid.from, toTarget: valid.target.value },
    });
    return this.withWarning(
      ctx.shopId,
      await this.findOne(ctx, id),
      valid.target,
    );
  }

  async remove(ctx: TenantContext, id: number) {
    const current = await this.findOne(ctx, id);
    await this.db.execute(
      `DELETE FROM urlredirect WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    await this.auditLogService.logCtx(ctx, {
      action: 'url_redirect.deleted',
      entityType: 'url_redirect',
      entityId: id,
      before: { fromPath: current.fromPath, toTarget: current.toTarget },
    });
    return { deleted: true };
  }

  private async findOne(ctx: TenantContext, id: number) {
    const rows = await this.db.query<RedirectRow[]>(
      `SELECT * FROM urlredirect WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (rows.length === 0)
      throw new NotFoundException(`Redirect ${id} not found`);
    return rows[0];
  }

  // CSV import. Preview and confirm run the SAME plan() so they cannot
  // disagree; confirm re-parses and re-validates the uploaded file itself (the
  // client re-submits the file, nothing from the preview is trusted).
  async previewImport(ctx: TenantContext, file: Express.Multer.File) {
    const { report } = await this.planImport(ctx, file);
    return report;
  }

  async confirmImport(ctx: TenantContext, file: Express.Multer.File) {
    const { report, planned } = await this.planImport(ctx, file);
    const writes = planned.filter((p) => p.action !== 'skip');
    const creates = planned.filter((p) => p.action === 'create').length;
    const existingCount = await this.countRows(ctx.shopId);
    if (existingCount + creates > MAX_REDIRECTS_PER_SHOP) {
      throw new BadRequestException(
        `This import would take the shop over ${MAX_REDIRECTS_PER_SHOP} redirects`,
      );
    }
    const now = new Date();
    await this.db.transaction(async (conn) => {
      for (let i = 0; i < writes.length; i += UPSERT_CHUNK) {
        const chunk = writes.slice(i, i + UPSERT_CHUNK);
        await conn.query(
          `INSERT INTO urlredirect (shopId, fromPath, toTarget, statusCode, active, updatedAt)
           VALUES ?
           ON DUPLICATE KEY UPDATE toTarget = VALUES(toTarget), statusCode = VALUES(statusCode),
             active = TRUE, updatedAt = VALUES(updatedAt)`,
          [chunk.map((p) => [ctx.shopId, p.from, p.to, p.status, true, now])],
        );
      }
    });
    await this.auditLogService.logCtx(ctx, {
      action: 'url_redirect.imported',
      entityType: 'url_redirect',
      metadata: {
        created: report.created,
        updated: report.updated,
        skipped: report.skipped,
        errors: report.errors,
      },
    });
    return report;
  }

  private async planImport(ctx: TenantContext, file: Express.Multer.File) {
    const rawRows = parseCsv(file.buffer.toString('utf-8')).map((row) => {
      const lowered: Record<string, string> = {};
      for (const [k, v] of Object.entries(row))
        lowered[k.trim().toLowerCase()] = v;
      return lowered;
    });
    if (rawRows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `A file can have at most ${MAX_IMPORT_ROWS} rows`,
      );
    }
    const fromKey = ['from', 'redirect from'].find(
      (k) => rawRows[0] && k in rawRows[0],
    );
    const toKey = ['to', 'redirect to'].find(
      (k) => rawRows[0] && k in rawRows[0],
    );
    if (rawRows.length > 0 && (!fromKey || !toKey)) {
      throw new BadRequestException(
        'The file needs "from" and "to" columns (and optionally "status")',
      );
    }

    const shop = await this.loadShopById(ctx.shopId);
    const hosts = shopOwnHosts(shop);
    const existing = await this.loadEntries(ctx.shopId);

    // Pass 1: syntax + safety per row, de-duplicating within the file.
    interface Candidate {
      rowNumber: number;
      from: string;
      target: ValidTarget;
      status: 301 | 302;
      errors: string[];
      loop: boolean;
      rawFrom: string;
      rawTo: string;
    }
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    rawRows.forEach((row, i) => {
      const rawFrom = (fromKey && row[fromKey]) || '';
      const rawTo = (toKey && row[toKey]) || '';
      const errors: string[] = [];
      const from = validateFromPath(rawFrom);
      if (!from.ok) errors.push(from.error);
      const target = validateTarget(rawTo, hosts);
      if (!target.ok) errors.push(target.error);
      const rawStatus = (row['status'] ?? '').trim();
      const status = validateStatusCode(
        rawStatus === '' ? 301 : Number(rawStatus),
      );
      if (!status.ok) errors.push(status.error);
      if (from.ok) {
        if (seen.has(from.value))
          errors.push('Duplicate "from" earlier in this file');
        seen.add(from.value);
      }
      candidates.push({
        rowNumber: i + 2,
        from: from.ok ? from.value : rawFrom,
        target: target.ok
          ? target.value
          : { value: rawTo, kind: 'path', canonicalPath: null },
        status: status.ok ? status.value : 301,
        errors,
        loop: false,
        rawFrom,
        rawTo,
      });
    });

    // Pass 2: loops and long chains against the FINAL state (existing rows
    // overlaid with every syntactically valid row of this file).
    const finalState = new Map(existing);
    for (const c of candidates) {
      if (c.errors.length === 0) {
        finalState.set(c.from, {
          fromPath: c.from,
          toTarget: c.target.value,
          statusCode: c.status,
          active: true,
        });
      }
    }
    for (const c of candidates) {
      if (c.errors.length > 0) continue;
      const chain = checkChain(c.from, c.target, finalState, hosts);
      if (chain) {
        c.errors.push(chain.message);
        c.loop = true;
      }
    }
    const catalog = await this.loadTargetCatalog(ctx.shopId);

    const planned: PlannedRow[] = [];
    const reportRows: ImportRowReport[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let invalid = 0;
    let loops = 0;
    let warned = 0;
    for (const c of candidates) {
      let action: ImportAction;
      const warnings: string[] = [];
      if (c.errors.length > 0) {
        action = c.loop ? 'loop' : 'invalid';
        if (c.loop) loops += 1;
        else invalid += 1;
      } else {
        const missing = targetWarning(c.target, catalog);
        if (missing) {
          warnings.push(missing);
          warned += 1;
        }
        const current = existing.get(c.from);
        if (!current) {
          action = 'create';
          created += 1;
        } else if (
          current.toTarget === c.target.value &&
          current.statusCode === c.status &&
          current.active
        ) {
          action = 'skip';
          skipped += 1;
        } else {
          action = 'update';
          updated += 1;
        }
        planned.push({
          from: c.from,
          to: c.target.value,
          status: c.status,
          action,
        });
      }
      reportRows.push({
        rowNumber: c.rowNumber,
        from: c.rawFrom.slice(0, 200),
        to: c.rawTo.slice(0, 200),
        status: c.status,
        action,
        errors: c.errors,
        warnings,
      });
    }
    const isError = (r: ImportRowReport) =>
      r.action === 'invalid' || r.action === 'loop';
    const ordered = [
      ...reportRows.filter(isError),
      ...reportRows.filter((r) => !isError(r) && r.warnings.length > 0),
      ...reportRows.filter((r) => !isError(r) && r.warnings.length === 0),
    ];
    const report: ImportReport = {
      total: candidates.length,
      created,
      updated,
      skipped,
      errors: invalid + loops,
      invalid,
      loops,
      warnings: warned,
      rows: ordered.slice(0, IMPORT_REPORT_ROW_CAP),
      truncated: ordered.length > IMPORT_REPORT_ROW_CAP,
    };
    return { report, planned };
  }

  async listNotFound(ctx: TenantContext, query: ListUrlRedirectsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);
    const where = ['n.shopId = ?'];
    const params: (string | number)[] = [ctx.shopId];
    if (query.search?.trim()) {
      where.push('n.path LIKE ?');
      params.push(`%${escapeLike(query.search.trim().toLowerCase())}%`);
    }
    const [countRows, data] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM notfoundlog n WHERE ${where.join(' AND ')}`,
        params,
      ),
      this.db.query<
        (NotFoundLogRow & RowDataPacket & { redirectId: number | null })[]
      >(
        `SELECT n.*, r.id AS redirectId
         FROM notfoundlog n
         LEFT JOIN urlredirect r ON r.shopId = n.shopId AND r.fromPath = n.path
         WHERE ${where.join(' AND ')}
         ORDER BY ${query.sort === 'recent' ? 'n.lastSeenAt DESC' : 'n.hitCount DESC, n.lastSeenAt DESC'}
         LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    return {
      data: data.map((row) => ({
        id: row.id,
        path: row.path,
        hitCount: row.hitCount,
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        lastReferrer: row.lastReferrer,
        hasRedirect: row.redirectId !== null,
      })),
      page,
      pageSize,
      total: Number(countRows[0].total),
    };
  }

  async dismissNotFound(ctx: TenantContext, id: number) {
    const result = await this.db.execute(
      `DELETE FROM notfoundlog WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (result.affectedRows === 0) {
      throw new NotFoundException(`Log entry ${id} not found`);
    }
    return { deleted: true };
  }

  async clearNotFound(ctx: TenantContext) {
    const result = await this.db.execute(
      `DELETE FROM notfoundlog WHERE shopId = ?`,
      [ctx.shopId],
    );
    await this.auditLogService.logCtx(ctx, {
      action: 'url_redirect.not_found_log_cleared',
      entityType: 'url_redirect',
      metadata: { cleared: result.affectedRows },
    });
    return { cleared: result.affectedRows };
  }

  // --------------------------------------------------------------- public
  // Every method re-resolves the shop from the slug and scopes every query by
  // its id. A suspended or unpublished shop answers 404, exactly like the rest
  // of /public.

  async resolve(
    shopSlug: string,
    rawPath: string,
  ): Promise<ResolvedRedirect | null> {
    const shop = await this.resolvePublicShop(shopSlug);
    const requestPath = canonicalizeRequestPath(rawPath ?? '');
    if (requestPath === null || requestPath === '/') return null;
    const hosts = shopOwnHosts(shop);
    // Only the (at most) two rows a resolution can touch, never the whole map.
    const first = await this.db.query<RedirectRow[]>(
      `SELECT * FROM urlredirect WHERE shopId = ? AND fromPath = ? AND active = 1`,
      [shop.id, requestPath],
    );
    if (first.length === 0) return null;
    const entries = new Map<string, RedirectEntry>([
      [requestPath, this.toEntry(first[0])],
    ]);
    const firstTarget = validateTarget(first[0].toTarget, hosts);
    if (firstTarget.ok && firstTarget.value.canonicalPath) {
      const next = await this.db.query<RedirectRow[]>(
        `SELECT * FROM urlredirect WHERE shopId = ? AND fromPath = ? AND active = 1`,
        [shop.id, firstTarget.value.canonicalPath],
      );
      if (next.length > 0) {
        entries.set(firstTarget.value.canonicalPath, this.toEntry(next[0]));
      }
    }
    return resolveRedirect(requestPath, entries, hosts);
  }

  // The whole resolved map for one shop, for storefront/proxy.ts to hold for
  // 30s and match in-process (see that file for why this and not a call per
  // request). Versioned by ETag so an unchanged map costs one COUNT/MAX query
  // and no body. The version includes the shop's current hosts so a domain
  // disconnect re-validates every absolute target even if no row changed.
  async getMap(shopSlug: string, ifNoneMatch: string | undefined) {
    const shop = await this.resolvePublicShop(shopSlug);
    const hosts = shopOwnHosts(shop);
    const agg = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c, DATE_FORMAT(MAX(updatedAt), '%Y%m%d%H%i%s%f') AS m
       FROM urlredirect WHERE shopId = ?`,
      [shop.id],
    );
    const version = createHash('sha1')
      .update(`${String(agg[0].c)}|${String(agg[0].m)}|${hosts.join(',')}`)
      .digest('hex');
    const etag = `"${version}"`;
    if (ifNoneMatch === etag) return { etag, notModified: true as const };

    const entries = await this.loadEntries(shop.id);
    const out: { from: string; to: string; status: number }[] = [];
    for (const entry of entries.values()) {
      if (!entry.active) continue;
      const resolved = resolveRedirect(entry.fromPath, entries, hosts);
      if (resolved) {
        out.push({
          from: entry.fromPath,
          to: resolved.to,
          status: resolved.status,
        });
      }
    }
    return { etag, notModified: false as const, hosts, entries: out };
  }

  // Advisory counter, spoofable by anyone who can call the public API: it only
  // ever increments rows that already exist for THIS shop, clamped per entry,
  // and nothing in the product depends on the number.
  async recordHits(shopSlug: string, hits: RedirectHitDto[]) {
    const shop = await this.resolvePublicShop(shopSlug);
    for (const hit of hits) {
      const path = canonicalizeRequestPath(hit.path);
      if (path === null) continue;
      await this.db.execute(
        `UPDATE urlredirect
         SET hitCount = LEAST(hitCount + ?, 4294967295), lastHitAt = ?
         WHERE shopId = ? AND fromPath = ?`,
        [hit.count, new Date(), shop.id, path],
      );
    }
  }

  async logNotFound(shopSlug: string, dto: LogNotFoundDto) {
    const shop = await this.resolvePublicShop(shopSlug);
    const path = normalizeNotFoundPath(dto.path);
    if (path === null) return;
    const referrer = referrerHost(dto.referrer);
    const now = new Date();

    const bumped = await this.db.execute(
      `UPDATE notfoundlog
       SET hitCount = hitCount + 1, lastSeenAt = ?, lastReferrer = COALESCE(?, lastReferrer)
       WHERE shopId = ? AND path = ?`,
      [now, referrer, shop.id, path],
    );
    if (bumped.affectedRows > 0) return;

    // New distinct path: enforce the per-shop cap by evicting the least
    // valuable row. Soft under concurrency (it can overshoot by the number of
    // simultaneous requests); the cap exists to bound growth, not to be exact.
    const count = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM notfoundlog WHERE shopId = ?`,
      [shop.id],
    );
    if (Number(count[0].c) >= MAX_NOT_FOUND_PATHS_PER_SHOP) {
      await this.db.execute(
        `DELETE FROM notfoundlog WHERE shopId = ?
         ORDER BY lastSeenAt ASC, id ASC LIMIT 1`,
        [shop.id],
      );
    }
    await this.db.execute(
      `INSERT INTO notfoundlog (shopId, path, hitCount, firstSeenAt, lastSeenAt, lastReferrer)
       VALUES (?, ?, 1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE hitCount = hitCount + 1, lastSeenAt = VALUES(lastSeenAt),
         lastReferrer = COALESCE(VALUES(lastReferrer), lastReferrer)`,
      [shop.id, path, now, now, referrer],
    );
  }

  // ------------------------------------------------- settings and export

  async getSettings(ctx: TenantContext) {
    const shop = await this.loadShopById(ctx.shopId);
    return { autoRedirectOldUrls: Boolean(shop.autoRedirectOldUrls) };
  }

  async updateSettings(ctx: TenantContext, autoRedirectOldUrls: boolean) {
    const before = await this.getSettings(ctx);
    await this.db.execute(
      `UPDATE shop SET autoRedirectOldUrls = ? WHERE id = ?`,
      [autoRedirectOldUrls, ctx.shopId],
    );
    await this.auditLogService.logCtx(ctx, {
      action: 'url_redirect.settings_updated',
      entityType: 'shop',
      entityId: ctx.shopId,
      before,
      after: { autoRedirectOldUrls },
    });
    return { autoRedirectOldUrls };
  }

  // Every redirect of this shop as CSV (from,to,status): the same columns the
  // import reads, so an export can be edited and imported back.
  async exportCsv(ctx: TenantContext): Promise<string> {
    const rows = await this.db.query<RedirectRow[]>(
      `SELECT fromPath, toTarget, statusCode FROM urlredirect
       WHERE shopId = ? ORDER BY fromPath ASC`,
      [ctx.shopId],
    );
    const lines = ['from,to,status'];
    for (const r of rows) {
      lines.push(
        `${csvCell(r.fromPath)},${csvCell(r.toTarget)},${r.statusCode}`,
      );
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  // ------------------------------------------------- automatic fallback

  // For a storefront path the shop has no redirect row for: when the shop has
  // "Auto-redirect old URLs" on and the path is an old-website shape (2+
  // segments under no Requital route), its last segment is tried as a slug.
  // Exactly one Available product -> /products/<slug>; else exactly one
  // collection -> /collections/<slug>; else nothing. Exact match only.
  async fallback(
    shopSlug: string,
    rawPath: string,
  ): Promise<{ to: string; status: 301 } | null> {
    const shop = await this.resolvePublicShop(shopSlug);
    if (!shop.autoRedirectOldUrls) return null;
    const requestPath = canonicalizeRequestPath(rawPath ?? '');
    if (requestPath === null) return null;
    const slug = fallbackSlugFor(requestPath);
    if (slug === null) return null;
    // A merchant row for this path always wins (the storefront asks only after
    // its map missed; this re-check covers a row added in the last 30s).
    const own = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM urlredirect WHERE shopId = ? AND fromPath = ? AND active = 1 LIMIT 1`,
      [shop.id, requestPath],
    );
    if (own.length > 0) return null;
    const products = await this.db.query<RowDataPacket[]>(
      `SELECT slug FROM product WHERE shopId = ? AND slug = ? AND ${publicProductSql()} LIMIT 2`,
      [shop.id, slug],
    );
    if (products.length === 1) {
      return {
        to: `/products/${encodeURIComponent(String(products[0].slug))}`,
        status: 301,
      };
    }
    if (products.length > 1) return null;
    const collections = await this.db.query<RowDataPacket[]>(
      `SELECT slug FROM collection WHERE shopId = ? AND slug = ? LIMIT 2`,
      [shop.id, slug],
    );
    if (collections.length === 1) {
      return {
        to: `/collections/${encodeURIComponent(String(collections[0].slug))}`,
        status: 301,
      };
    }
    return null;
  }

  // -------------------------------------------------------------- helpers

  private async loadTargetCatalog(shopId: number): Promise<TargetCatalog> {
    const [products, collections, brands] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT slug FROM product WHERE shopId = ? AND ${publicProductSql()}`,
        [shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT slug FROM collection WHERE shopId = ?`,
        [shopId],
      ),
      this.db.query<RowDataPacket[]>(`SELECT id FROM brand WHERE shopId = ?`, [
        shopId,
      ]),
    ]);
    const lower = (v: unknown) => String(v).normalize('NFC').toLowerCase();
    return {
      productSlugs: new Set(products.map((r) => lower(r.slug))),
      collectionSlugs: new Set(collections.map((r) => lower(r.slug))),
      brandIds: new Set(brands.map((r) => String(r.id))),
    };
  }

  private async withWarning(
    shopId: number,
    row: RedirectRow,
    target: ValidTarget,
  ) {
    const warning = targetWarning(target, await this.loadTargetCatalog(shopId));
    return { ...row, warning };
  }

  private validateOne(
    rawFrom: string,
    rawTo: string,
    rawStatus: number,
    existing: ReadonlyMap<string, RedirectEntry>,
    hosts: readonly string[],
  ) {
    const from = validateFromPath(rawFrom);
    if (!from.ok) throw new BadRequestException(from.error);
    const target = validateTarget(rawTo, hosts);
    if (!target.ok) throw new BadRequestException(target.error);
    const status = validateStatusCode(rawStatus);
    if (!status.ok) throw new BadRequestException(status.error);
    const chain = checkChain(from.value, target.value, existing, hosts);
    if (chain) throw new BadRequestException(chain.message);
    return { from: from.value, target: target.value, status: status.value };
  }

  private rethrowDuplicate(error: unknown, from: string): never {
    if (isDuplicateKeyError(error)) {
      throw new ConflictException(`A redirect from ${from} already exists`);
    }
    throw error;
  }

  private toEntry(row: UrlRedirectRow): RedirectEntry {
    return {
      fromPath: row.fromPath,
      toTarget: row.toTarget,
      statusCode: row.statusCode,
      active: row.active,
    };
  }

  private async loadEntries(
    shopId: number,
  ): Promise<Map<string, RedirectEntry>> {
    const rows = await this.db.query<RedirectRow[]>(
      `SELECT fromPath, toTarget, statusCode, active FROM urlredirect WHERE shopId = ?`,
      [shopId],
    );
    return new Map(rows.map((r) => [r.fromPath, this.toEntry(r)]));
  }

  private async countRows(shopId: number): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM urlredirect WHERE shopId = ?`,
      [shopId],
    );
    return Number(rows[0].c);
  }

  private async loadShopById(shopId: number): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE id = ? LIMIT 1`,
      [shopId],
    );
    if (rows.length === 0) throw new NotFoundException('Shop not found');
    return rows[0];
  }

  private async resolvePublicShop(shopSlug: string): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE subdomain = ? LIMIT 1`,
      [shopSlug],
    );
    const shop = rows[0];
    // Suspended and unpublished shops serve nothing, same as the rest of
    // /public (PublicService.resolveShop + assertPublished).
    if (!shop || shop.suspendedAt || !shop.published) {
      throw new NotFoundException(`Shop '${shopSlug}' not found`);
    }
    return shop;
  }
}
