// One result shape for both readers of a Scan to Stock document: the AI reader
// (VisionLlmExtractor, Claude) and the basic scanner (TesseractExtractor, the
// original OCR + heuristic parser). The review screen consumes this shape and
// nothing else, so the two readers are interchangeable and the fallback is a
// plain swap.
//
// "uncertain" is the honest answer for a field that could not be read or did
// not add up: the value is then null (never guessed) or kept but flagged, and
// the review screen highlights it. Nothing here writes stock.

export type ExtractorKind = 'ai' | 'basic';

export const LINE_FIELDS = [
  'name',
  'quantity',
  'unit',
  'unit_price',
  'line_total',
] as const;
export type LineField = (typeof LINE_FIELDS)[number];

export const DOCUMENT_FIELDS = [
  'supplier_name',
  'invoice_number',
  'invoice_date',
  'currency',
  'subtotal',
  'tax',
  'total',
] as const;
export type DocumentField = (typeof DOCUMENT_FIELDS)[number];

export interface ExtractedLine {
  // The line as written on the document (AI: the name exactly as printed;
  // basic: the raw OCR line).
  rawLine: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  lineTotal: number | null;
  uncertainFields: LineField[];
}

export interface ExtractedDocument {
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  uncertainFields: DocumentField[];
}

export interface ScanExtraction {
  extractor: ExtractorKind;
  lines: ExtractedLine[];
  document: ExtractedDocument;
  // Raw OCR text: the basic scanner only (the review screen's cross-check view).
  rawText: string | null;
}

export function emptyDocument(): ExtractedDocument {
  return {
    supplierName: null,
    invoiceNumber: null,
    invoiceDate: null,
    currency: null,
    subtotal: null,
    tax: null,
    total: null,
    uncertainFields: [],
  };
}

// The input both readers take: a normalised document (see scan-document.ts).
export interface ScanDocumentInput {
  kind: 'image' | 'pdf';
  // image: JPEG bytes, auto-rotated, EXIF stripped, long edge <= the limit.
  // pdf: the file as uploaded.
  buffer: Buffer;
  // PDF page count when it could be read; null = unknown. Always 1 for an image.
  pages: number | null;
}

export interface ScanExtractor {
  readonly kind: ExtractorKind;
  extract(input: ScanDocumentInput): Promise<ScanExtraction>;
}
