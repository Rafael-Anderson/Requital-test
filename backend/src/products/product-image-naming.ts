import { Injectable } from '@nestjs/common';
import { createLogger } from '../common/logging/logger';
import { slugifyText } from '../common/slugify';
import { StorageService } from '../storage/storage.service';

const logger = createLogger('ProductImageNaming');

// products/<shopId>/<file> at the end of an image URL (local /uploads/<key> and
// the S3 provider's <endpoint>/<bucket>/<key> both end with the key). null when
// the URL is not one of THIS shop's product uploads (an external URL, another
// shop's file, an old key with no shop segment): those are never touched.
export function productImageKey(url: string, shopId: number): string | null {
  const m = /(?:^|\/)(products\/(\d+)\/([A-Za-z0-9._-]+))$/.exec(String(url ?? '').split(/[?#]/)[0]);
  if (!m || Number(m[2]) !== shopId) return null;
  if (m[3].includes('..')) return null;
  return m[1];
}

// The upload name the storage service gives a fresh image: a random UUID.
export function isUploadName(key: string): boolean {
  return /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpe?g|png|webp|gif)$/i.test(key);
}

// The base of a readable file name: the product handle, ASCII, no path
// characters, at most 60 characters; "product" when nothing usable is left.
export function imageBaseName(handle: string): string {
  return (slugifyText(handle).slice(0, 60).replace(/-+$/, '') || 'product');
}

// Already named after this handle ("<base>-<n>.<ext>")?
export function isNamedFor(key: string, base: string): boolean {
  const file = key.slice(key.lastIndexOf('/') + 1);
  return new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.[a-z0-9]+$`, 'i').test(file);
}

export interface NamedImage {
  url: string;
  order?: number;
  alt?: string | null;
}

// Renames product images to "<handle>-<n>.<ext>" (with matching _thumb and
// _medium), unique within the shop. The old files stay where they are, so a URL
// that was ever handed out keeps working. A failure to copy leaves that image's
// URL unchanged: naming is never a reason to fail a product save.
@Injectable()
export class ProductImageNamingService {
  constructor(private readonly storage: StorageService) {}

  // Returns old URL -> new URL for every image renamed.
  async rename(
    shopId: number,
    handle: string,
    urls: string[],
    which: (key: string) => boolean,
  ): Promise<Map<string, string>> {
    const base = imageBaseName(handle);
    const renamed = new Map<string, string>();
    let n = 1;
    for (const url of urls) {
      if (renamed.has(url)) continue;
      const key = productImageKey(url, shopId);
      if (!key || !which(key) || isNamedFor(key, base)) continue;
      const ext = (/\.([a-z0-9]+)$/i.exec(key)?.[1] ?? 'jpg').toLowerCase();
      // First free number in this shop's folder.
      let target = '';
      for (let guard = 0; guard < 500; guard++, n++) {
        const candidate = `products/${shopId}/${base}-${n}.${ext}`;
        if (!(await this.storage.exists(candidate))) {
          target = candidate;
          n++;
          break;
        }
      }
      if (!target) continue;
      try {
        const newUrl = await this.storage.copyImageSet(shopId, key, target);
        renamed.set(url, newUrl);
      } catch (e) {
        logger.warn('product image rename skipped', { shopId, error: e instanceof Error ? e.name : 'unknown' });
      }
    }
    return renamed;
  }
}
