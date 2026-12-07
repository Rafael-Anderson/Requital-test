// Turns an uploaded Scan to Stock file into the normalised input both readers
// take. Real content sniffing, never the declared Content-Type.
//   - JPEG / PNG / WebP / GIF: decoded by sharp with a pixel cap (decompression
//     bombs), auto-rotated by its EXIF orientation, resized so the long edge is
//     at most AI_IMAGE_LONG_EDGE, and re-encoded as JPEG. Re-encoding drops all
//     metadata (EXIF, including GPS), so neither the stored copy nor what is
//     sent to the AI reader carries it.
//   - PDF: kept as uploaded (the AI reader takes PDFs natively); the page count
//     is read when the file says it, else unknown.
//   - HEIC / HEIF: refused with a message. The image library on the server
//     cannot decode HEVC, and iPhone Safari already converts a photo to JPEG
//     when it is picked through a web upload.

import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { sniffImageType } from '../storage/image-sniff';
import { AI_IMAGE_LONG_EDGE } from './extractors/scan-ai-config';
import type { ScanDocumentInput } from './extractors/scan-extraction';

const MAX_INPUT_PIXELS = 40_000_000;
const HEIF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'mif1',
  'msf1',
]);

export function isPdf(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}

export function isHeif(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(4, 8).toString('latin1') === 'ftyp' &&
    HEIF_BRANDS.has(buf.subarray(8, 12).toString('latin1'))
  );
}

// Page objects in the file ("/Type /Page", not "/Pages"). A PDF that keeps its
// objects in compressed streams hides them: then the answer is null (unknown),
// never a guess.
export function countPdfPages(buf: Buffer): number | null {
  const text = buf.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return matches && matches.length > 0 ? matches.length : null;
}

export async function normaliseScanUpload(
  buf: Buffer,
): Promise<ScanDocumentInput> {
  if (isPdf(buf)) {
    return { kind: 'pdf', buffer: buf, pages: countPdfPages(buf) };
  }
  if (isHeif(buf)) {
    throw new BadRequestException(
      'HEIC photos cannot be read. Upload the photo as JPEG or PNG (on iPhone: Settings > Camera > Formats > Most Compatible).',
    );
  }
  if (!sniffImageType(buf)) {
    throw new BadRequestException(
      'Unsupported file. Upload a photo (JPEG, PNG, WebP) or a PDF.',
    );
  }
  let out: Buffer;
  try {
    out = await sharp(buf, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
    })
      .rotate()
      .resize({
        width: AI_IMAGE_LONG_EDGE,
        height: AI_IMAGE_LONG_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer();
  } catch {
    throw new BadRequestException(
      'This image could not be read. Try another photo.',
    );
  }
  return { kind: 'image', buffer: out, pages: 1 };
}
