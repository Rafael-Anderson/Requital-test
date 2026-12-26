import { createHash } from 'crypto';

// What the owner can write in Arabic for a thing with its own row. Everything else
// (options, menu lines, areas, shop texts) is a phrase, kept by its English text.
export const TRANSLATED_FIELDS = {
  product: [
    'name',
    'description',
    'shortSummary',
    'longSummary',
    'additionalInfo',
    'metaTitle',
    'metaDescription',
  ],
  collection: ['name', 'description', 'metaTitle', 'metaDescription'],
  policypage: ['content', 'metaTitle', 'metaDescription'],
  template: ['title', 'description'],
} as const;

export type TranslatedType = keyof typeof TRANSLATED_FIELDS;
export const TRANSLATED_TYPES = Object.keys(
  TRANSLATED_FIELDS,
) as TranslatedType[];

// Fields a shopper reads. The rest is for search engines, and falls back to these.
export const REQUIRED_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'title',
  'description',
  'shortSummary',
  'longSummary',
  'additionalInfo',
  'content',
]);

export const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  title: 'Name',
  description: 'Description',
  shortSummary: 'Short summary',
  longSummary: 'Long summary',
  additionalInfo: 'Extra information',
  content: 'Text',
  metaTitle: 'Google title',
  metaDescription: 'Google description',
};

export function normaliseSource(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function sourceHash(text: string): string {
  return createHash('sha1').update(normaliseSource(text)).digest('hex');
}
