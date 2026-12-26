import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { ContenttranslationRow, ShopphraseRow } from '../db/types';
import { requestLanguage } from '../common/request-language';
import {
  normaliseSource,
  sourceHash,
  type TranslatedType,
} from './translation-fields';

const CACHE_MS = 30_000;

export type Phrase = (text: string) => string;
export interface OrderedLine {
  productId: number | null;
  productName: string;
  variantLabel: string | null;
}
export type EntityTexts = Map<number, Record<string, string>>;

// Reads the owner's Arabic for the storefront, the emails and the invoice. A text
// without Arabic comes back in English, never blank.
@Injectable()
export class ArabicContentService {
  private cache = new Map<
    number,
    { until: number; map: Map<string, string> }
  >();

  constructor(private readonly db: DatabaseService) {}

  // For the plain functions that only hold something that can query.
  static on(db: Pick<DatabaseService, 'query'>) {
    return new ArabicContentService(db as DatabaseService);
  }

  invalidate(shopId: number) {
    this.cache.delete(shopId);
  }

  // The translator of this request, or null for a shopper reading English (who then
  // costs no query at all).
  async forRequest(shopId: number): Promise<Phrase | null> {
    return requestLanguage() === 'ar' ? this.phrases(shopId) : null;
  }

  async phrases(shopId: number): Promise<Phrase> {
    let entry = this.cache.get(shopId);
    if (!entry || entry.until < Date.now()) {
      const rows = await this.db.query<(ShopphraseRow & RowDataPacket)[]>(
        `SELECT sourceHash, value FROM shopphrase WHERE shopId = ?`,
        [shopId],
      );
      entry = {
        until: Date.now() + CACHE_MS,
        map: new Map(rows.map((r) => [r.sourceHash, r.value])),
      };
      this.cache.set(shopId, entry);
    }
    const { map } = entry;
    return (text) =>
      map.size > 0 && normaliseSource(text)
        ? (map.get(sourceHash(text)) ?? text)
        : text;
  }

  async entities(
    shopId: number,
    type: TranslatedType,
    ids: number[],
  ): Promise<EntityTexts> {
    const out: EntityTexts = new Map();
    const unique = [...new Set(ids)];
    if (unique.length === 0) return out;
    const rows = await this.db.query<(ContenttranslationRow & RowDataPacket)[]>(
      `SELECT entityId, field, value FROM contenttranslation
        WHERE shopId = ? AND entityType = ? AND entityId IN (${unique.map(() => '?').join(', ')})`,
      [shopId, type, ...unique],
    );
    for (const r of rows) {
      const texts = out.get(r.entityId) ?? {};
      texts[r.field] = r.value;
      out.set(r.entityId, texts);
    }
    return out;
  }

  // Puts the Arabic over the named fields of rows that are about to be answered.
  async overlay<T extends { id: number }>(
    shopId: number,
    type: TranslatedType,
    rows: T[],
    fields: (keyof T & string)[],
  ): Promise<T[]> {
    if (requestLanguage() !== 'ar' || rows.length === 0) return rows;
    const texts = await this.entities(
      shopId,
      type,
      rows.map((r) => r.id),
    );
    return rows.map((row) => {
      const ar = texts.get(row.id);
      if (!ar) return row;
      const copy = { ...row };
      for (const f of fields) {
        if (ar[f]) (copy as Record<string, unknown>)[f] = ar[f];
      }
      return copy;
    });
  }

  // An order keeps the name a product had when it was bought. The Arabic name belongs to
  // the product as it is today, so it is used only while the English is still the same.
  async orderLineNames(
    shopId: number,
    lines: OrderedLine[],
  ): Promise<{ productName: string; variantLabel: string | null }[]> {
    const ids = [
      ...new Set(
        lines.map((l) => l.productId).filter((id): id is number => id != null),
      ),
    ];
    const [phrase, texts, products] = await Promise.all([
      this.phrases(shopId),
      this.entities(shopId, 'product', ids),
      ids.length
        ? this.db.query<RowDataPacket[]>(
            `SELECT id, name FROM product WHERE shopId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
            [shopId, ...ids],
          )
        : Promise.resolve([] as RowDataPacket[]),
    ]);
    const today = new Map(
      products.map((p) => [p.id as number, p.name as string]),
    );
    return lines.map((l) => {
      const ar =
        l.productId != null && today.get(l.productId) === l.productName
          ? texts.get(l.productId)?.name
          : undefined;
      return {
        productName: ar ?? phrase(l.productName),
        variantLabel: l.variantLabel && phraseLabel(phrase, l.variantLabel),
      };
    });
  }
}

// "Red / Large": each part is an option value with its own Arabic.
export function phraseLabel(phrase: Phrase, label: string): string {
  const whole = phrase(label);
  if (whole !== label) return whole;
  return label
    .split(' / ')
    .map((part) => phrase(part))
    .join(' / ');
}
