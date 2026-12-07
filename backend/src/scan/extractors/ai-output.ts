// The JSON schema the AI reader must answer in (sent as a structured output,
// output_config.format), and the server-side validation of what came back.
// The schema constrains the SHAPE; it cannot express numeric bounds (the API's
// structured outputs do not support minimum/maximum), so every number is
// checked again here, and a value that fails is nulled or flagged uncertain,
// never guessed.

import {
  DOCUMENT_FIELDS,
  LINE_FIELDS,
  emptyDocument,
  type DocumentField,
  type ExtractedDocument,
  type ExtractedLine,
  type LineField,
} from './scan-extraction';

const nullable = (type: 'string' | 'number') => ({
  anyOf: [{ type }, { type: 'null' }],
});

export const MAX_AI_LINES = 200;
const MAX_TEXT = 200;

export const SCAN_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['document', 'lines'],
  properties: {
    document: {
      type: 'object',
      additionalProperties: false,
      required: [...DOCUMENT_FIELDS, 'uncertain_fields'],
      properties: {
        supplier_name: nullable('string'),
        invoice_number: nullable('string'),
        invoice_date: nullable('string'),
        currency: nullable('string'),
        subtotal: nullable('number'),
        tax: nullable('number'),
        total: nullable('number'),
        uncertain_fields: {
          type: 'array',
          items: { type: 'string', enum: [...DOCUMENT_FIELDS] },
        },
      },
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'name_as_written',
          'quantity',
          'unit',
          'unit_price',
          'line_total',
          'uncertain_fields',
        ],
        properties: {
          name_as_written: { type: 'string' },
          quantity: nullable('number'),
          unit: nullable('string'),
          unit_price: nullable('number'),
          line_total: nullable('number'),
          uncertain_fields: {
            type: 'array',
            items: { type: 'string', enum: [...LINE_FIELDS] },
          },
        },
      },
    },
  },
} as const;

export class InvalidAiOutputError extends Error {
  constructor(readonly detail: string) {
    super(`AI output failed validation: ${detail}`);
  }
}

// Line total vs quantity x unit price: within 2% or 0.02, whichever is larger
// (rounding on the document itself, three-decimal currencies).
export function totalsAgree(
  qty: number,
  unitPrice: number,
  lineTotal: number,
): boolean {
  const expected = qty * unitPrice;
  const tolerance = Math.max(0.02, Math.abs(lineTotal) * 0.02);
  return Math.abs(expected - lineTotal) <= tolerance;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// A field the model left out, or typed wrongly, is a broken answer (the schema
// should have made that impossible), so the whole answer is refused and the
// basic scanner takes over. A field that is present and well typed but not
// sensible (a negative price, a zero quantity) is nulled and flagged instead.
function readNullableString(
  o: Record<string, unknown>,
  key: string,
): string | null {
  if (!(key in o)) throw new InvalidAiOutputError(`missing ${key}`);
  const v = o[key];
  if (v === null) return null;
  if (typeof v !== 'string')
    throw new InvalidAiOutputError(`${key} is not a string`);
  const t = cleanText(v);
  return t === '' ? null : t;
}

function readNullableNumber(
  o: Record<string, unknown>,
  key: string,
): number | null | 'bad' {
  if (!(key in o)) throw new InvalidAiOutputError(`missing ${key}`);
  const v = o[key];
  if (v === null) return null;
  if (typeof v !== 'number')
    throw new InvalidAiOutputError(`${key} is not a number`);
  if (!Number.isFinite(v) || v < 0 || v > 1e9) return 'bad';
  return v;
}

function readUncertain<T extends string>(
  o: Record<string, unknown>,
  allowed: readonly T[],
): Set<T> {
  const v = o.uncertain_fields;
  if (!Array.isArray(v))
    throw new InvalidAiOutputError('uncertain_fields is not a list');
  const out = new Set<T>();
  for (const f of v) {
    if (typeof f === 'string' && (allowed as readonly string[]).includes(f))
      out.add(f as T);
  }
  return out;
}

// Control and invisible characters out, whitespace collapsed, length capped.
// The text is shown in the admin as plain React text, never as HTML.
function isInvisible(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff
  );
}

export function cleanText(v: string): string {
  let out = '';
  for (const ch of v) out += isInvisible(ch.codePointAt(0) ?? 0) ? ' ' : ch;
  return out.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

const CURRENCY = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ValidatedAiOutput {
  document: ExtractedDocument;
  lines: ExtractedLine[];
  droppedLines: number;
}

export function validateAiOutput(raw: unknown): ValidatedAiOutput {
  if (!isObject(raw)) throw new InvalidAiOutputError('not an object');
  if (!isObject(raw.document))
    throw new InvalidAiOutputError('document is not an object');
  if (!Array.isArray(raw.lines))
    throw new InvalidAiOutputError('lines is not a list');

  const d = raw.document;
  const docUncertain = readUncertain<DocumentField>(d, DOCUMENT_FIELDS);
  const document = emptyDocument();
  document.supplierName = readNullableString(d, 'supplier_name');
  document.invoiceNumber = readNullableString(d, 'invoice_number');

  const date = readNullableString(d, 'invoice_date');
  if (date !== null && !DATE.test(date)) {
    // Kept as written (the merchant reads it), but flagged.
    docUncertain.add('invoice_date');
  }
  document.invoiceDate = date;

  const currency = readNullableString(d, 'currency');
  if (currency !== null) {
    const upper = currency.toUpperCase();
    if (CURRENCY.test(upper)) document.currency = upper;
    else docUncertain.add('currency');
  }

  for (const [key, field] of [
    ['subtotal', 'subtotal'],
    ['tax', 'tax'],
    ['total', 'total'],
  ] as const) {
    const n = readNullableNumber(d, key);
    if (n === 'bad') docUncertain.add(field);
    else document[field] = n;
  }
  document.uncertainFields = DOCUMENT_FIELDS.filter((f) => docUncertain.has(f));

  const lines: ExtractedLine[] = [];
  let droppedLines = 0;
  for (const item of raw.lines.slice(0, MAX_AI_LINES)) {
    if (!isObject(item))
      throw new InvalidAiOutputError('line is not an object');
    if (typeof item.name_as_written !== 'string') {
      throw new InvalidAiOutputError('line name is not a string');
    }
    const name = cleanText(item.name_as_written);
    const unc = readUncertain<LineField>(item, LINE_FIELDS);
    const unit = readNullableString(item, 'unit');
    const quantityRaw = readNullableNumber(item, 'quantity');
    const unitPriceRaw = readNullableNumber(item, 'unit_price');
    const lineTotalRaw = readNullableNumber(item, 'line_total');
    if (name === '') {
      // Nothing to match or create against: a line with no name cannot be
      // reviewed into stock.
      droppedLines++;
      continue;
    }
    let quantity: number | null = null;
    if (quantityRaw === 'bad' || quantityRaw === 0) unc.add('quantity');
    else quantity = quantityRaw;
    let unitPrice: number | null = null;
    if (unitPriceRaw === 'bad') unc.add('unit_price');
    else unitPrice = unitPriceRaw;
    let lineTotal: number | null = null;
    if (lineTotalRaw === 'bad') unc.add('line_total');
    else lineTotal = lineTotalRaw;

    if (quantity === null) unc.add('quantity');
    if (
      quantity !== null &&
      unitPrice !== null &&
      lineTotal !== null &&
      !totalsAgree(quantity, unitPrice, lineTotal)
    ) {
      unc.add('quantity');
      unc.add('unit_price');
      unc.add('line_total');
    }
    lines.push({
      rawLine: name,
      name,
      quantity,
      unit,
      unitPrice,
      lineTotal,
      uncertainFields: LINE_FIELDS.filter((f) => unc.has(f)),
    });
  }
  droppedLines += Math.max(0, raw.lines.length - MAX_AI_LINES);
  return { document, lines, droppedLines };
}
