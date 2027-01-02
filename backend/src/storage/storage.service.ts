import { randomBytes, randomUUID } from 'crypto';
import sharp from 'sharp';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { StorageProvider } from './storage-provider.interface';
import { sniffImageType } from './image-sniff';
import { isFilenameSafe } from './filename';
import {
  isPrivateUploadPath,
  staffFolderOf,
  type PublicUploadFolder,
  type UploadFolder,
} from './private-uploads';
import { resizeImage } from './resize-image';
import { PhotoSizes } from './photo-sizes';
import {
  buildImageKey,
  deriveVariantKeys,
  extractShopIdFromKey,
} from './storage-key';

export const THUMBNAIL_WIDTH = 200;
export const MEDIUM_WIDTH = 600;

// Configurable (docs/audit-2026-08.md §1.3 found a 5MB cap already
// enforced via multer's `limits.fileSize`); this is a second, explicit
// check inside the service — multer's limit stops an oversized file from
// ever fully buffering in memory (the primary defense), this is
// defense-in-depth plus a clean, typed error instead of a raw multer
// stream error if the two ever drift apart.
function getMaxUploadBytes(): number {
  const mb = Number(process.env.MAX_UPLOAD_SIZE_MB) || 10;
  return mb * 1024 * 1024;
}

export interface UploadImageResult {
  // Unchanged meaning from before Phase 6 — the original, full-size image.
  // Every existing caller reading `.url` off this response keeps working
  // identically; thumbnailUrl/mediumUrl are additive.
  url: string;
  thumbnailUrl: string;
  mediumUrl: string;
}

// The single entry point every image-upload controller routes through
// (mirrors createImageUploadOptions being the single shared multer config
// before this phase) — validates real content (not the declared
// Content-Type), generates resized variants, and persists all three
// through whichever StorageProvider is active.
export class StorageService {
  // The smaller copies shoppers are sent (photo-sizes.ts).
  readonly sizes: PhotoSizes;

  constructor(private readonly provider: StorageProvider) {
    this.sizes = new PhotoSizes((key) => this.provider.read(key));
  }

  async uploadImage(
    shopId: number,
    subdir: UploadFolder,
    file: Express.Multer.File,
  ): Promise<UploadImageResult> {
    if (!isFilenameSafe(file.originalname)) {
      throw new BadRequestException('Invalid filename');
    }

    const maxBytes = getMaxUploadBytes();
    if (file.buffer.length > maxBytes) {
      throw new BadRequestException(
        `File exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB upload limit`,
      );
    }

    // Real magic-byte sniffing — never the client's declared Content-Type
    // (see docs/audit-2026-08.md §1.3). Also what rejects SVG: XML text
    // never matches a binary image signature, so it falls straight into
    // this same "unrecognized" branch with no SVG-specific special case.
    const sniffed = sniffImageType(file.buffer);
    if (!sniffed) {
      throw new BadRequestException(
        'Unrecognized or unsupported image format: only JPEG, PNG, WebP, and GIF are allowed',
      );
    }

    const id = randomUUID();
    const format = sniffed.ext === 'jpg' ? 'jpeg' : (sniffed.ext as 'png' | 'webp' | 'gif');

    const [thumbBuffer, mediumBuffer] = await Promise.all([
      resizeImage(file.buffer, THUMBNAIL_WIDTH, format),
      resizeImage(file.buffer, MEDIUM_WIDTH, format),
    ]);

    const [original, thumb, medium] = await Promise.all([
      this.provider.save({
        key: buildImageKey(subdir, shopId, id, '', sniffed.ext),
        buffer: file.buffer,
        contentType: sniffed.mime,
      }),
      this.provider.save({
        key: buildImageKey(subdir, shopId, id, 'thumb', sniffed.ext),
        buffer: thumbBuffer,
        contentType: sniffed.mime,
      }),
      this.provider.save({
        key: buildImageKey(subdir, shopId, id, 'medium', sniffed.ext),
        buffer: mediumBuffer,
        contentType: sniffed.mime,
      }),
    ]);

    this.sizes.soon(original.key);

    // A staff file is always opened through our own address, wherever it is stored.
    const at = (f: { key: string; url: string }) =>
      staffFolderOf(f.key) ? `/uploads/${f.key}` : f.url;
    return {
      url: at(original),
      thumbnailUrl: at(thumb),
      mediumUrl: at(medium),
    };
  }

  // A Scan to Stock PDF (supplier invoice). The caller has already checked the
  // %PDF- signature and the upload size cap. Stored once, no variants, under
  // the shop's own scans/ namespace; the returned URL goes on the scanbatch
  // audit row exactly like a scanned photo's.
  async uploadScanPdf(shopId: number, buffer: Buffer): Promise<{ url: string }> {
    if (buffer.length > getMaxUploadBytes()) {
      throw new BadRequestException('File exceeds the upload limit');
    }
    if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('Not a PDF');
    }
    const saved = await this.provider.save({
      key: buildImageKey('scans', shopId, randomUUID(), '', 'pdf'),
      buffer,
      contentType: 'application/pdf',
    });
    return { url: `/uploads/${saved.key}` };
  }

  // One ready-made JPEG (already decoded and re-encoded by the caller), stored
  // once under the shop's namespace, no variants.
  async saveJpeg(
    shopId: number,
    subdir: PublicUploadFolder,
    buffer: Buffer,
  ): Promise<{ url: string }> {
    const saved = await this.provider.save({
      key: buildImageKey(subdir, shopId, randomUUID(), '', 'jpg'),
      buffer,
      contentType: 'image/jpeg',
    });
    return { url: saved.url };
  }

  // A staff-only file's bytes. The caller (StaffFilesService) has checked whose it is.
  async readStaffFile(key: string): Promise<Buffer | null> {
    return staffFolderOf(key) ? this.provider.read(key) : null;
  }

  // The bytes behind a public "/uploads/..." image URL. Another shop's file and
  // anything that is not an image or not public answer the same 404. A key with
  // no shop in it (files from before shop folders) is allowed.
  async readPublicImage(shopId: number, url: string): Promise<Buffer> {
    const key = url.startsWith('/uploads/') ? url.slice(9) : '';
    const owner = extractShopIdFromKey(key);
    const allowed =
      /\.(jpe?g|png|webp|gif)$/i.test(key) &&
      !key.includes('..') &&
      !isPrivateUploadPath(key) &&
      (owner === null || owner === shopId);
    const bytes = allowed ? await this.provider.read(key) : null;
    if (!bytes) throw new NotFoundException('File not found');
    return bytes;
  }

  // How many bytes a public "/uploads/..." image is, null when the file is gone. For
  // the platform's own checks; the same limits as readPublicImage.
  async publicImageSize(shopId: number, url: string): Promise<number | null> {
    const key = url.startsWith('/uploads/') ? url.slice(9) : '';
    const owner = extractShopIdFromKey(key);
    if (
      key.includes('..') ||
      isPrivateUploadPath(key) ||
      (owner !== null && owner !== shopId)
    )
      return null;
    if (this.provider.size) return this.provider.size(key);
    return (await this.provider.read(key))?.length ?? null;
  }

  // Copies an uploaded image and its _thumb/_medium variants to a new key in
  // the SAME shop's namespace (both keys are checked against shopId). The old
  // files are left in place, so any URL already handed out keeps working.
  // Returns the new original's public URL.
  async copyImageSet(shopId: number, fromKey: string, toKey: string): Promise<string> {
    if (extractShopIdFromKey(fromKey) !== shopId || extractShopIdFromKey(toKey) !== shopId) {
      throw new NotFoundException('File not found');
    }
    const from = deriveVariantKeys(fromKey);
    const to = deriveVariantKeys(toKey);
    const ext = (/\.([a-zA-Z0-9]+)$/.exec(toKey)?.[1] ?? '').toLowerCase();
    const contentType = CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
    let url: string | null = null;
    for (let i = 0; i < from.length; i++) {
      const buffer = await this.provider.read(from[i]);
      if (!buffer) {
        if (i === 0) throw new NotFoundException('File not found');
        continue; // a variant that was never written (old uploads)
      }
      const saved = await this.provider.save({ key: to[i], buffer, contentType });
      if (i === 0) url = saved.url;
    }
    await this.sizes.copied(fromKey, toKey);
    return url!;
  }

  // Whether a key already holds a file (a name is taken).
  async exists(key: string): Promise<boolean> {
    return (await this.provider.read(key)) !== null;
  }


  // extractShopIdFromKey) — a key with no shopId segment (every pre-Phase-6
  // file) or a shopId that doesn't match the caller's own ctx.shopId 404s,
  // never a 403, so this can't be used to confirm another shop's file
  // exists. Deletes the original plus its _thumb/_medium variants in one
  // call since all three were always written together at upload time.
  async deleteImage(shopId: number, key: string): Promise<void> {
    const ownerShopId = extractShopIdFromKey(key);
    if (ownerShopId === null || ownerShopId !== shopId) {
      throw new NotFoundException('File not found');
    }
    await Promise.all(
      deriveVariantKeys(key).map((k) => this.provider.delete(k)),
    );
    await this.sizes.remove(key);
  }

  // Proof-of-delivery photo (SHP-5). Unlike uploadImage this is not a catalogue
  // image: it is re-encoded, stored once, and its URL is shown to STAFF only.
  //   - real content sniffing (never the declared Content-Type); JPEG/PNG/WebP only
  //   - a hard 5MB cap and a pixel cap before decoding (decompression bombs)
  //   - re-encoded to JPEG through sharp: EXIF (including GPS) is dropped, EXIF
  //     orientation is applied, and a polyglot/corrupt file fails to decode
  //   - the key carries 256 bits of randomness and lives under the shop's own
  //     namespace, so deleteProof/readProof can verify ownership from the key
  //     alone. It is PRIVATE: no URL is returned or stored, the local static
  //     route refuses the prefix (private-uploads.ts), and staff read it through
  //     an authenticated endpoint (readProof).
  async uploadProof(
    shopId: number,
    file: Express.Multer.File,
  ): Promise<{ key: string }> {
    if (!isFilenameSafe(file.originalname)) {
      throw new BadRequestException('Invalid filename');
    }
    if (file.buffer.length > PROOF_MAX_BYTES) {
      throw new BadRequestException('Photo is larger than 5MB');
    }
    const sniffed = sniffImageType(file.buffer);
    if (!sniffed || sniffed.ext === 'gif') {
      throw new BadRequestException('Photo must be a JPEG, PNG or WebP image');
    }
    let out: Buffer;
    try {
      out = await sharp(file.buffer, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 80 })
        .toBuffer();
    } catch {
      throw new BadRequestException('Could not read that image');
    }
    const key = `delivery-proof/${shopId}/${randomBytes(32).toString('hex')}.jpg`;
    const saved = await this.provider.save({
      key,
      buffer: out,
      contentType: 'image/jpeg',
    });
    // The provider's public URL is deliberately dropped: proof photos are only
    // ever read back through readProof, behind an authenticated endpoint.
    return { key: saved.key };
  }

  // A supplier's bill, or a photo of what was wrong with a delivery. Private like a
  // delivery photo: never opened by address, only read back through its own endpoint.
  // The bytes come from normaliseScanUpload (a decoded JPEG or a checked PDF).
  async savePrivate(
    shopId: number,
    folder: PrivateFolder,
    buffer: Buffer,
    kind: 'image' | 'pdf',
  ): Promise<string> {
    if (buffer.length > getMaxUploadBytes())
      throw new BadRequestException('File exceeds the upload limit');
    const saved = await this.provider.save({
      key: `${folder}/${shopId}/${randomBytes(32).toString('hex')}.${kind === 'pdf' ? 'pdf' : 'jpg'}`,
      buffer,
      contentType: kind === 'pdf' ? 'application/pdf' : 'image/jpeg',
    });
    return saved.key;
  }

  async readPrivate(
    shopId: number,
    folder: PrivateFolder,
    key: string,
  ): Promise<{ bytes: Buffer; type: string }> {
    const own =
      extractShopIdFromKey(key) === shopId && key.startsWith(`${folder}/`);
    const bytes = own ? await this.provider.read(key) : null;
    if (!bytes) throw new NotFoundException('File not found');
    return {
      bytes,
      type: key.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
    };
  }

  private assertProofKey(shopId: number, key: string): void {
    const owner = extractShopIdFromKey(key);
    if (
      owner === null ||
      owner !== shopId ||
      !key.startsWith('delivery-proof/')
    ) {
      throw new NotFoundException('File not found');
    }
  }

  async deleteProof(shopId: number, key: string): Promise<void> {
    this.assertProofKey(shopId, key);
    await this.provider.delete(key);
  }

  // Same ownership rule as deleteProof; a wrong shop, a wrong prefix and a
  // missing file are all the same 404.
  async readProof(shopId: number, key: string): Promise<Buffer> {
    this.assertProofKey(shopId, key);
    const bytes = await this.provider.read(key);
    if (!bytes) throw new NotFoundException('File not found');
    return bytes;
  }
}

export type PrivateFolder = 'supplier-bills' | 'complaints' | 'expenses';

export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};
