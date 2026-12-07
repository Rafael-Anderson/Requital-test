// The basic scanner: the original Scan to Stock pipeline (tesseract.js OCR,
// English, then the heuristic line parser). Free, local, and the fallback
// whenever the AI reader is off, unconfigured, over its limit, failing, or
// answers with something that does not validate.
//
// Keyword rules are NOT applied here: the scan service applies them to both
// readers' lines the same way.

import { OcrService } from '../ocr.service';
import { parseInvoiceText } from '../ocr-parser';
import {
  emptyDocument,
  type LineField,
  type ScanDocumentInput,
  type ScanExtraction,
  type ScanExtractor,
} from './scan-extraction';

export class BasicScannerCannotReadPdfError extends Error {
  constructor() {
    super('The basic scanner reads photos only, not PDFs.');
  }
}

export class TesseractExtractor implements ScanExtractor {
  readonly kind = 'basic' as const;

  constructor(private readonly ocr: OcrService) {}

  async extract(input: ScanDocumentInput): Promise<ScanExtraction> {
    if (input.kind === 'pdf') throw new BasicScannerCannotReadPdfError();
    const rawText = await this.ocr.recognize(input.buffer);
    const lines = parseInvoiceText(rawText, [], []).map((p) => {
      const uncertain: LineField[] = [];
      if (!p.quantityFound) uncertain.push('quantity');
      if (p.price === null) uncertain.push('unit_price');
      return {
        rawLine: p.rawLine,
        name: p.name,
        quantity: p.quantity,
        unit: null,
        unitPrice: p.price,
        lineTotal: null,
        uncertainFields: uncertain,
      };
    });
    return { extractor: 'basic', lines, document: emptyDocument(), rawText };
  }
}
