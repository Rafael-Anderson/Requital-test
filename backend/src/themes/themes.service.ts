import { requestLanguage } from '../common/request-language';
import { themeConfigIn } from './theme-arabic';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import { upsert } from '../database/upsert.util';
import type { TenantContext } from '../common/tenant-context';
import type { ThemeRow, ThemeversionRow } from '../db/types';
import { CreateThemeDto } from './dto/create-theme.dto';
import { PreviewTemplateDto } from './dto/preview-template.dto';
import { StarterClaimDto } from './dto/starter-claim.dto';
import { answerClaim, starterClaims } from './starter-claims';
import { UpdateThemeDraftDto } from './dto/update-theme-draft.dto';
import { DEFAULT_THEME_CONFIG } from './constants';
import { TEMPLATE_KEYS, TEMPLATE_META, THEME_TEMPLATES, isTemplateKey } from './templates';
import { assertValidThemeConfig } from './theme-config.validation';
import { ThemeConfigCache } from './theme-config-cache';
import { cloneConfigWithFreshIds } from './clone-config';
import { applyTemplateToConfig } from './apply-template';
import type { ThemeConfig } from './theme-config.types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Generic deep-merge of `override` onto `defaults`, recursing into plain
// objects at any depth so a missing field is backfilled from its default
// regardless of how deeply nested it is. Arrays and any other non-plain-
// object value are treated as leaves and replaced wholesale by the
// override's own value when present, never merged element-by-element —
// deep-merging an array (colorSchemes) would silently combine an old
// theme's own scheme list with the defaults' one instead of just using it.
function deepMergeDefaults<T>(defaults: T, override: T | undefined): T {
  if (!isPlainObject(defaults) || !isPlainObject(override)) {
    return override !== undefined ? override : defaults;
  }
  const merged: Record<string, unknown> = { ...defaults };
  for (const key of Object.keys(override)) {
    merged[key] = deepMergeDefaults(
      (defaults as Record<string, unknown>)[key],
      (override as Record<string, unknown>)[key],
    );
  }
  return merged as T;
}

// Bug 6 QA-sweep fix: GlobalThemeSettings has grown by 18 categories over
// several phases (see constants.ts's own history), each added by editing
// DEFAULT_THEME_CONFIG going forward - nothing ever backfilled that new
// category (or a new field inside an existing category) into theme rows
// that already existed in the database at the time. Confirmed for real,
// not assumed, twice: theme id 1's own stored config (this repo's long-
// lived local dev/e2e theme) had no globalSettings.collectionPage key at
// all (crashed CollectionPageSettings.tsx and the storefront collection
// page outright), and separately had a productCards object missing its
// three newer color fields (crashed ColorPicker.tsx's normalizeHex on an
// undefined value — see that component's own comment). The first fix here
// only special-cased collectionPage, deliberately, since deep-merging every
// category untested risked masking a shape it didn't actually handle
// correctly; the second crash confirmed the same latent gap really did
// exist elsewhere, so this is now a generic recursive merge (deepMergeDefaults
// above) applied across the whole globalSettings object instead of one
// hand-enumerated category — any future field addition backfills for free.
// Every read of a theme's config goes through this before reaching a
// caller, so an old row behaves exactly like a freshly-created one.
export function backfillGlobalSettings(config: ThemeConfig): ThemeConfig {
  const globalSettings = deepMergeDefaults(
    DEFAULT_THEME_CONFIG.globalSettings,
    config.globalSettings,
  );
  // On in new themes, but a theme saved before the setting existed keeps its look:
  // filling it in as `true` would change live shops by itself.
  globalSettings.prices.showCompareAt =
    config.globalSettings?.prices?.showCompareAt ?? false;
  return { ...config, globalSettings };
}

// How many published versions of a theme are kept to go back to.
const VERSIONS_KEPT = 20;

@Injectable()
export class ThemesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly cache: ThemeConfigCache,
    private readonly jwtService: JwtService,
  ) {}

  async list(ctx: TenantContext) {
    return this.db.query<RowDataPacket[]>(
      `SELECT id, name, isPublished, publishedAt, updatedAt,
              (publishedConfig IS NOT NULL AND config <> publishedConfig) AS hasUnpublishedChanges
       FROM theme
       WHERE shopId = ? AND deletedAt IS NULL
       ORDER BY updatedAt DESC`,
      [ctx.shopId],
    );
  }

  async findOne(ctx: TenantContext, id: number) {
    return this.getOwnedTheme(ctx, id);
  }

  // Session-cookie migration (security audit finding #1), phase 2 — the
  // theme builder's live preview embeds a token in the storefront iframe's
  // URL (see admin's PreviewFrame.tsx) so the storefront's own read
  // endpoints can bypass assertPublished for a shop that hasn't gone live
  // yet. That token used to just be the staff member's own real access
  // token (already sitting in localStorage); now that the real session is
  // an httpOnly cookie, PreviewFrame.tsx can't read it into a URL anymore.
  // This mints a separate, narrow, short-lived `typ: 'theme_preview'` token
  // instead — {shopId, exp} only, no user identity — deliberately meant to
  // be JS-readable and URL-embedded, unlike the real session. Verified the
  // same way the real session used to be, just against a narrower claim set
  // (see PublicService.isAuthorizedPreview). It lasts for a working session: with a shorter life the
  // products in the preview disappeared while the owner was still editing.
  async issuePreviewToken(ctx: TenantContext, id: number) {
    await this.getOwnedTheme(ctx, id); // 404s if wrong shop or soft-deleted
    const previewToken = await this.jwtService.signAsync(
      { shopId: ctx.shopId, typ: 'theme_preview' },
      { expiresIn: '4h' },
    );
    return { previewToken };
  }

  // Phase G0 — Flow A: "new theme from template". Returns the built-in
  // starter templates' preview metadata for the library picker (never the
  // full config — the config only ever leaves the server as a created row).
  listTemplates() {
    return TEMPLATE_KEYS.map((key) => TEMPLATE_META[key]);
  }

  async create(ctx: TenantContext, dto: CreateThemeDto) {
    if (dto.duplicateFromId !== undefined && dto.fromTemplate !== undefined) {
      throw new BadRequestException('Provide at most one of duplicateFromId or fromTemplate');
    }

    let config: ThemeConfig;
    if (dto.duplicateFromId !== undefined) {
      const source = await this.getOwnedTheme(ctx, dto.duplicateFromId);
      config = cloneConfigWithFreshIds(source.config as ThemeConfig);
    } else if (dto.fromTemplate !== undefined) {
      // isTemplateKey is redundant with the DTO's @IsIn, but keeps the
      // index access type-safe and guards a direct service call.
      if (!isTemplateKey(dto.fromTemplate)) {
        throw new BadRequestException(`Unknown template: ${dto.fromTemplate}`);
      }
      config = cloneConfigWithFreshIds(THEME_TEMPLATES[dto.fromTemplate]);
    } else {
      config = cloneConfigWithFreshIds(DEFAULT_THEME_CONFIG);
    }

    const result = await this.db.execute(
      `INSERT INTO theme (shopId, name, config) VALUES (?, ?, ?)`,
      [ctx.shopId, dto.name, JSON.stringify(config)],
    );
    return this.getOwnedTheme(ctx, result.insertId);
  }

  // `baseRevision` is the revision the editor last loaded or saved. When another tab or
  // person saved in between, nothing is written and the editor is told, instead of one of
  // them silently losing work.
  async updateDraft(ctx: TenantContext, id: number, dto: UpdateThemeDraftDto) {
    await this.getOwnedTheme(ctx, id); // 404s if wrong shop or soft-deleted

    if (dto.config !== undefined) {
      assertValidThemeConfig(dto.config);
    }

    const built = buildSetClause({
      name: dto.name,
      config: dto.config !== undefined ? JSON.stringify(dto.config) : undefined,
    });
    if (built) {
      const result = await this.db.execute(
        `UPDATE theme SET ${built.setClause}, revision = revision + 1
         WHERE id = ? AND shopId = ? AND deletedAt IS NULL${dto.baseRevision !== undefined ? ' AND revision = ?' : ''}`,
        [...built.params, id, ctx.shopId, ...(dto.baseRevision !== undefined ? [dto.baseRevision] : [])],
      );
      if (result.affectedRows === 0) this.throwChangedElsewhere();
    }
    return this.getOwnedTheme(ctx, id);
  }

  private throwChangedElsewhere(): never {
    throw new ConflictException('This theme was changed in another window. Reload it to see the latest version.');
  }

  // "Apply a template" to an existing theme: works out the result and returns it. Nothing is
  // saved here; the builder previews it and saves it as an ordinary draft change, so it can be
  // undone. `config` is the editor's current state, which may be ahead of the last save.
  async previewTemplate(ctx: TenantContext, id: number, dto: PreviewTemplateDto) {
    const theme = await this.getOwnedTheme(ctx, id);
    if (!isTemplateKey(dto.template)) {
      throw new BadRequestException(`Unknown template: ${dto.template}`);
    }
    let current = theme.config as ThemeConfig;
    if (dto.config !== undefined) {
      assertValidThemeConfig(dto.config);
      current = backfillGlobalSettings(dto.config as unknown as ThemeConfig);
    }
    const template = backfillGlobalSettings(THEME_TEMPLATES[dto.template]);
    return { config: applyTemplateToConfig(current, template) };
  }

  async listVersions(ctx: TenantContext, id: number) {
    await this.getOwnedTheme(ctx, id);
    return this.db.query<RowDataPacket[]>(
      `SELECT v.id, v.publishedAt, u.name AS publishedByName
         FROM themeversion v
         LEFT JOIN user u ON u.id = v.publishedBy AND u.shopId = v.shopId
        WHERE v.shopId = ? AND v.themeId = ?
        ORDER BY v.id DESC`,
      [ctx.shopId, id],
    );
  }

  async getVersion(ctx: TenantContext, id: number, versionId: number) {
    await this.getOwnedTheme(ctx, id);
    const rows = await this.db.query<(ThemeversionRow & RowDataPacket)[]>(
      `SELECT * FROM themeversion WHERE id = ? AND themeId = ? AND shopId = ?`,
      [versionId, id, ctx.shopId],
    );
    const version = rows[0];
    if (!version) throw new NotFoundException(`Version ${versionId} not found`);
    return {
      id: version.id,
      publishedAt: version.publishedAt,
      config: backfillGlobalSettings(version.config as ThemeConfig),
    };
  }

  // Keeps a copy of what just went live. The first time a theme that was already live is
  // published again, the version it had before is stored too, so there is something to go back to.
  private async recordVersion(conn: PoolConnection, ctx: TenantContext, id: number, before: ThemeRow) {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT v.id, v.config = t.publishedConfig AS same
         FROM themeversion v JOIN theme t ON t.id = v.themeId AND t.shopId = v.shopId
        WHERE v.shopId = ? AND v.themeId = ?
        ORDER BY v.id DESC LIMIT ${VERSIONS_KEPT}`,
      [ctx.shopId, id],
    );
    if (rows.length === 0 && before.publishedConfig) {
      await conn.query(
        `INSERT INTO themeversion (shopId, themeId, config, publishedAt)
         SELECT shopId, id, ?, ? FROM theme
          WHERE id = ? AND shopId = ? AND publishedConfig <> CAST(? AS JSON)`,
        [
          JSON.stringify(before.publishedConfig),
          before.publishedAt ?? before.updatedAt,
          id,
          ctx.shopId,
          JSON.stringify(before.publishedConfig),
        ],
      );
    }
    if (rows[0]?.same) return; // published again without a change
    await conn.query<ResultSetHeader>(
      `INSERT INTO themeversion (shopId, themeId, config, publishedAt, publishedBy)
       SELECT shopId, id, publishedConfig, publishedAt, ? FROM theme WHERE id = ? AND shopId = ?`,
      [ctx.userId, id, ctx.shopId],
    );
    const oldest = rows[VERSIONS_KEPT - 1]?.id as number | undefined;
    if (oldest) {
      await conn.query(`DELETE FROM themeversion WHERE shopId = ? AND themeId = ? AND id <= ?`, [
        ctx.shopId,
        id,
        oldest,
      ]);
    }
  }

  // Publish is the one-published-theme-per-shop CAS: unpublish whatever was
  // published, then publish this one, inside one transaction — MySQL has no
  // partial-unique-index equivalent to enforce "at most one isPublished=true
  // row per shopId" declaratively. Also flips themesettings.homepageLayout
  // (NOT a shop column — see theme/theme.service.ts, homepageLayout has
  // always lived on themesettings) to 'custom' (the value theme/constants.ts
  // already reserves for this builder) so the storefront's existing
  // homepageLayout dispatch picks up section-driven rendering as a side
  // effect of this specific action only — never touched by any other code
  // path. Upserted, not a plain UPDATE — a shop may not have a themesettings
  // row yet (see ThemeService.findOne's own "no row yet is a valid state"
  // comment); every other column falls back to its DB-level default.
  async publish(ctx: TenantContext, id: number, baseRevision?: number) {
    await this.db.transaction(async (conn) => {
      // Locks the row, so what is checked here is exactly what goes live.
      const [found] = await conn.query<(ThemeRow & RowDataPacket)[]>(
        `SELECT * FROM theme WHERE id = ? AND shopId = ? AND deletedAt IS NULL FOR UPDATE`,
        [id, ctx.shopId],
      );
      const before = found[0];
      if (!before) throw new NotFoundException(`Theme ${id} not found`);
      if (baseRevision !== undefined && before.revision !== baseRevision) this.throwChangedElsewhere();
      await conn.query(
        `UPDATE theme SET isPublished = false WHERE shopId = ? AND isPublished = true`,
        [ctx.shopId],
      );
      await conn.query(
        `UPDATE theme SET isPublished = true, publishedConfig = config, publishedAt = NOW(3)
         WHERE id = ? AND shopId = ?`,
        [id, ctx.shopId],
      );
      await this.recordVersion(conn, ctx, id, before);
      await upsert(conn, 'themesettings', { shopId: ctx.shopId, homepageLayout: 'custom' }, [
        'homepageLayout',
      ]);
    });
    this.cache.invalidate(ctx.shopId);
    return this.getOwnedTheme(ctx, id);
  }

  // Old template promises the live theme still shows, for the owner to answer.
  async starterClaims(ctx: TenantContext) {
    const rows = await this.db.query<(ThemeRow & RowDataPacket)[]>(
      `SELECT id, publishedConfig FROM theme
        WHERE shopId = ? AND isPublished = 1 AND deletedAt IS NULL LIMIT 1`,
      [ctx.shopId],
    );
    const claims = starterClaims((rows[0]?.publishedConfig ?? null) as ThemeConfig | null);
    return { themeId: rows[0]?.id ?? null, claims };
  }

  // The owner's answer goes to the live theme and to the draft, and nothing else in the
  // draft is published with it. The version before it is kept, so it can be brought back.
  async answerStarterClaim(ctx: TenantContext, id: number, dto: StarterClaimDto) {
    await this.db.transaction(async (conn) => {
      const [found] = await conn.query<(ThemeRow & RowDataPacket)[]>(
        `SELECT * FROM theme WHERE id = ? AND shopId = ? AND isPublished = 1 AND deletedAt IS NULL FOR UPDATE`,
        [id, ctx.shopId],
      );
      const before = found[0];
      const live =
        before?.publishedConfig && answerClaim(before.publishedConfig as ThemeConfig, dto.part, dto.answer);
      if (!live) throw new NotFoundException('That text is no longer in your theme');
      const draft = answerClaim(before.config as ThemeConfig, dto.part, dto.answer) ?? before.config;
      await conn.query(
        `UPDATE theme SET config = ?, publishedConfig = ?, publishedAt = NOW(3), revision = revision + 1
          WHERE id = ? AND shopId = ?`,
        [JSON.stringify(draft), JSON.stringify(live), id, ctx.shopId],
      );
      await this.recordVersion(conn, ctx, id, before);
    });
    this.cache.invalidate(ctx.shopId);
    return this.starterClaims(ctx);
  }

  // Soft delete. If the deleted theme was the published one, resets
  // themesettings.homepageLayout back to 'classic' and invalidates the
  // cache — a merchant should never be left with a live storefront pointing
  // at a deleted theme's now-stale published config.
  async remove(ctx: TenantContext, id: number) {
    const theme = await this.getOwnedTheme(ctx, id);
    await this.db.execute(`UPDATE theme SET deletedAt = NOW(3) WHERE id = ? AND shopId = ?`, [
      id,
      ctx.shopId,
    ]);
    if (theme.isPublished) {
      await upsert(this.db.pool, 'themesettings', { shopId: ctx.shopId, homepageLayout: 'classic' }, [
        'homepageLayout',
      ]);
      this.cache.invalidate(ctx.shopId);
    }
    return { success: true };
  }

  // Public/storefront-facing read — resolved shopId only (no TenantContext;
  // the caller is PublicService, which has already resolved shopSlug ->
  // shop.id itself). Preview requests bypass the cache entirely (drafts
  // change on every autosave/postMessage tick, and only the merchant's own
  // admin session ever hits this path) and are additionally shop-scoped so a
  // guessed cross-shop themeId 404s rather than leaking another shop's
  // draft.
  async getPublicConfig(
    shopId: number,
    opts: { preview: boolean; themeId?: number },
  ): Promise<ThemeConfig | null> {
    if (opts.preview) {
      if (opts.themeId === undefined) {
        throw new BadRequestException('themeId is required when preview=true');
      }
      const rows = await this.db.query<(ThemeRow & RowDataPacket)[]>(
        `SELECT * FROM theme WHERE id = ? AND shopId = ? AND deletedAt IS NULL`,
        [opts.themeId, shopId],
      );
      const theme = rows[0];
      if (!theme) {
        throw new NotFoundException(`Theme ${opts.themeId} not found`);
      }
      return backfillGlobalSettings(theme.config as ThemeConfig);
    }

    const config = await this.publishedConfig(shopId);
    return config && themeConfigIn(config, requestLanguage() === 'ar');
  }

  private async publishedConfig(shopId: number): Promise<ThemeConfig | null> {
    const cached = this.cache.get(shopId);
    if (cached.hit) return cached.config;

    const rows = await this.db.query<(ThemeRow & RowDataPacket)[]>(
      `SELECT * FROM theme WHERE shopId = ? AND isPublished = true AND deletedAt IS NULL LIMIT 1`,
      [shopId],
    );
    const theme = rows[0];
    const config = theme && theme.publishedConfig ? backfillGlobalSettings(theme.publishedConfig as ThemeConfig) : null;
    this.cache.set(shopId, config);
    return config;
  }

  private async getOwnedTheme(ctx: TenantContext, id: number): Promise<ThemeRow> {
    const rows = await this.db.query<(ThemeRow & RowDataPacket)[]>(
      `SELECT * FROM theme WHERE id = ? AND shopId = ? AND deletedAt IS NULL`,
      [id, ctx.shopId],
    );
    const theme = rows[0];
    if (!theme) {
      throw new NotFoundException(`Theme ${id} not found`);
    }
    theme.config = backfillGlobalSettings(theme.config as ThemeConfig);
    if (theme.publishedConfig) {
      theme.publishedConfig = backfillGlobalSettings(theme.publishedConfig as ThemeConfig);
    }
    return theme;
  }
}
