import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../audit-log/audit-log.service';
import { neutraliseFormula } from '../exports/export-definitions';
import { readTable } from '../common/table-file';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import { ArabicAccessService } from './arabic-access.service';
import { ArabicContentService } from './arabic-content.service';
import type {
  ListTranslationsQueryDto,
  TranslationInput,
} from './dto/translations.dto';
import {
  GROUPS,
  GROUP_KEYS,
  entityUnits,
  phraseUnits,
  type GroupKey,
  type Unit,
} from './translation-groups';
import { sourceHash, type TranslatedType } from './translation-fields';

export interface UnitWithArabic extends Unit {
  ar: string;
  // The English was changed after this Arabic was written.
  outdated: boolean;
}

export const CSV_HEADERS = [
  'Key',
  'Section',
  'Where',
  'Field',
  'English',
  'Arabic',
] as const;

const MAX_AR = 20_000;

// The owner's side of Arabic: what there is to write, what is missing, and saving it.
@Injectable()
export class TranslationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly content: ArabicContentService,
    private readonly auditLog: AuditLogService,
    private readonly access: ArabicAccessService,
  ) {}

  async summary(ctx: TenantContext) {
    const [units, shops, access] = await Promise.all([
      this.units(ctx.shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT arabicEnabled, arabicFirst FROM shop WHERE id = ?`,
        [ctx.shopId],
      ),
      this.access.forShop(ctx.shopId),
    ]);
    return {
      enabled: Boolean(shops[0]?.arabicEnabled),
      first: Boolean(shops[0]?.arabicFirst),
      // Whether Requital has approved its own Arabic texts, and whether this shop may turn
      // Arabic on (approved, or let in early).
      approved: access.approved,
      mayTurnOn: access.allowed,
      groups: GROUP_KEYS.map((key) => {
        const own = units.filter((u) => u.group === key && !u.optional);
        return {
          key,
          label: GROUPS[key],
          total: own.length,
          missing: own.filter((u) => !u.ar).length,
          outdated: own.filter((u) => u.outdated).length,
        };
      }),
    };
  }

  async list(ctx: TenantContext, query: ListTranslationsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const search = query.search?.trim().toLowerCase();
    const units = (await this.units(ctx.shopId, [query.group])).filter(
      (u) =>
        (!query.missing || (!u.optional && !u.ar) || u.outdated) &&
        (!search ||
          [u.en, u.ar, u.where].some((t) => t.toLowerCase().includes(search))),
    );
    return {
      data: units.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: units.length,
    };
  }

  // The Arabic card of one product, collection or page. Another shop's id answers the
  // same as one that does not exist.
  async forEntity(ctx: TenantContext, type: TranslatedType, id: number) {
    const shops = await this.db.query<RowDataPacket[]>(
      `SELECT arabicEnabled FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    if (!shops[0]?.arabicEnabled) return { enabled: false, items: [] };
    const units = await this.withArabic(
      ctx.shopId,
      await entityUnits(this.db, ctx.shopId, { type, id }),
    );
    return { enabled: true, items: units };
  }

  async save(ctx: TenantContext, items: TranslationInput[]) {
    const wanted = new Map(items.map((i) => [i.key, i.ar.trim()]));
    const units = await this.unitsByKey(ctx.shopId, [...wanted.keys()]);
    if (units.size !== wanted.size) {
      throw new NotFoundException(
        'One of these texts is no longer in your shop. Reload the page.',
      );
    }
    const saved = await this.write(ctx, units, wanted);
    await this.auditLog.logCtx(ctx, {
      action: 'translation.saved',
      entityType: 'translation',
      metadata: { saved },
    });
    return { saved };
  }

  async exportRows(ctx: TenantContext): Promise<string[][]> {
    const units = await this.units(ctx.shopId);
    return units.map((u) => [
      u.key,
      GROUPS[u.group],
      neutraliseFormula(u.where),
      u.label,
      neutraliseFormula(u.en),
      neutraliseFormula(u.ar),
    ]);
  }

  // Preview and confirm read the same file the same way. An empty Arabic cell changes
  // nothing, so a half-filled file never takes Arabic away.
  async importFile(
    ctx: TenantContext,
    file: { buffer: Buffer; originalname: string },
    write: boolean,
  ) {
    const table = readTable(file, { allowXlsx: true });
    if (!table.headers.includes('Key') || !table.headers.includes('Arabic')) {
      throw new BadRequestException(
        'This file needs the columns "Key" and "Arabic". Download the file from this page and fill in the Arabic column.',
      );
    }
    const units = new Map(
      (await this.units(ctx.shopId)).map((u) => [u.key, u]),
    );
    const wanted = new Map<string, string>();
    let empty = 0;
    let same = 0;
    let unknown = 0;
    let changedEnglish = 0;
    const tooLong: string[] = [];
    for (const row of table.rows) {
      const unit = units.get(row.Key ?? '');
      const ar = (row.Arabic ?? '').replace(/^'(?=[=+\-@])/, '').trim();
      if (!ar) empty += 1;
      else if (!unit) unknown += 1;
      else if (ar === unit.ar && !unit.outdated) same += 1;
      else if (ar.length > MAX_AR) tooLong.push(unit.where);
      else {
        const english = (row.English ?? '').replace(/^'(?=[=+\-@])/, '');
        if (english && sourceHash(english) !== sourceHash(unit.en))
          changedEnglish += 1;
        wanted.set(unit.key, ar);
      }
    }
    if (write && wanted.size > 0) {
      const chosen = new Map(
        [...units].filter(([key]) => wanted.has(key)) as [
          string,
          UnitWithArabic,
        ][],
      );
      await this.write(ctx, chosen, wanted);
      await this.auditLog.logCtx(ctx, {
        action: 'translation.imported',
        entityType: 'translation',
        metadata: { saved: wanted.size },
      });
    }
    return {
      toSave: wanted.size,
      empty,
      same,
      unknown,
      changedEnglish,
      tooLong: tooLong.slice(0, 20),
    };
  }

  // For an import that carries Arabic next to the English (products, collections). On the
  // caller's own connection, so both are saved or neither is.
  async writeEntityTexts(
    conn: PoolConnection,
    shopId: number,
    type: TranslatedType,
    id: number,
    texts: { field: string; en: string | null | undefined; ar?: string }[],
  ) {
    for (const t of texts) {
      if (!t.ar?.trim() || !t.en?.trim()) continue;
      await this.upsertEntity(
        conn,
        shopId,
        type,
        id,
        t.field,
        t.ar.trim(),
        sourceHash(t.en),
      );
    }
  }

  private async units(shopId: number, groups?: GroupKey[]) {
    const [entities, phrases] = await Promise.all([
      entityUnits(this.db, shopId, undefined, groups),
      phraseUnits(this.db, shopId, groups),
    ]);
    return this.withArabic(shopId, [...entities, ...phrases]);
  }

  private async unitsByKey(shopId: number, keys: string[]) {
    const entityIds = new Set<string>();
    let phrases = false;
    for (const key of keys) {
      const [type, id] = key.split(':');
      if (type === 'phrase') phrases = true;
      else if (/^[1-9]\d{0,9}$/.test(id ?? '')) entityIds.add(`${type}:${id}`);
    }
    // One product saves with one small read; a page of the list reads its lists.
    const found =
      entityIds.size <= 3 && !phrases
        ? (
            await Promise.all(
              [...entityIds].map((e) => {
                const [type, id] = e.split(':');
                return entityUnits(this.db, shopId, {
                  type: type as TranslatedType,
                  id: Number(id),
                });
              }),
            )
          ).flat()
        : await this.units(shopId);
    const wanted = new Set(keys);
    return new Map(
      found.filter((u) => wanted.has(u.key)).map((u) => [u.key, u as Unit]),
    );
  }

  private async withArabic(
    shopId: number,
    units: Unit[],
  ): Promise<UnitWithArabic[]> {
    const single =
      units.length > 0 && units.every((u) => u.id === units[0].id && u.id);
    const [entities, phrases] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT entityType, entityId, field, value, sourceHash FROM contenttranslation
          WHERE shopId = ?${single ? ' AND entityId = ?' : ''}`,
        single ? [shopId, units[0].id!] : [shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT sourceHash, value FROM shopphrase WHERE shopId = ?`,
        [shopId],
      ),
    ]);
    const saved = new Map<string, { value: string; hash: string }>();
    for (const r of entities)
      saved.set(`${r.entityType}:${r.entityId}:${r.field}`, {
        value: r.value as string,
        hash: r.sourceHash as string,
      });
    for (const r of phrases)
      saved.set(`phrase:${r.sourceHash}`, {
        value: r.value as string,
        hash: r.sourceHash as string,
      });
    return units.map((u) => {
      const s = saved.get(u.key);
      return {
        ...u,
        ar: s?.value ?? '',
        outdated: !!s && s.hash !== sourceHash(u.en),
      };
    });
  }

  private async write(
    ctx: TenantContext,
    units: Map<string, Unit>,
    wanted: Map<string, string>,
  ) {
    await this.db.transaction(async (conn) => {
      for (const [key, unit] of units) {
        const ar = wanted.get(key) ?? '';
        const hash = sourceHash(unit.en);
        if (unit.type && unit.id && unit.field) {
          if (ar)
            await this.upsertEntity(
              conn,
              ctx.shopId,
              unit.type,
              unit.id,
              unit.field,
              ar,
              hash,
            );
          else
            await conn.query(
              `DELETE FROM contenttranslation WHERE shopId = ? AND entityType = ? AND entityId = ? AND field = ?`,
              [ctx.shopId, unit.type, unit.id, unit.field],
            );
        } else if (ar) {
          await conn.query(
            `INSERT INTO shopphrase (shopId, sourceHash, source, value, updatedAt) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE value = VALUES(value), updatedAt = VALUES(updatedAt)`,
            [ctx.shopId, hash, unit.en, ar, new Date()],
          );
        } else {
          await conn.query(
            `DELETE FROM shopphrase WHERE shopId = ? AND sourceHash = ?`,
            [ctx.shopId, hash],
          );
        }
      }
    });
    this.content.invalidate(ctx.shopId);
    return units.size;
  }

  private async upsertEntity(
    conn: PoolConnection,
    shopId: number,
    type: TranslatedType,
    id: number,
    field: string,
    ar: string,
    hash: string,
  ) {
    await conn.query(
      `INSERT INTO contenttranslation (shopId, entityType, entityId, field, value, sourceHash, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), sourceHash = VALUES(sourceHash), updatedAt = VALUES(updatedAt)`,
      [shopId, type, id, field, ar, hash, new Date()],
    );
  }
}
