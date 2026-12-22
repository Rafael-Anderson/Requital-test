import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { RowDataPacket } from 'mysql2';
import sharp from 'sharp';
import { emailAssetUrl } from '../../../common/email-asset-url';
import { safeFetchImage } from '../../../common/safe-fetch';
import { DatabaseService } from '../../../database/database.service';
import { StorageService } from '../../../storage/storage.service';

// Deliveroo takes JPEG or PNG at 1920x1080, 16:9, by URL. Merchants' photos are
// mostly square WebP, so this makes the version Deliveroo needs when it asks for
// it. Nothing is stored: Deliveroo downloads each URL once and keeps its copy.
export const DELIVEROO_IMAGE_WIDTH = 1920;
export const DELIVEROO_IMAGE_HEIGHT = 1080;
const SIZE = { width: DELIVEROO_IMAGE_WIDTH, height: DELIVEROO_IMAGE_HEIGHT };
const MAX_PIXELS = 50_000_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const CONCURRENCY = 2;
const MAX_WAITING = 500;
const CACHE_ENTRIES = 30;
const ROUTE = '/channels/deliveroo/images';
const WHITE = '#ffffff';
const DARK = '#1f2937';

interface CoverSources {
  banners: string[];
  logo: string | null;
  color: string | null;
  photos: string[];
}

// Keyed by the server's own secret, so nobody can make up a URL and have the
// server render images on demand.
function sign(...parts: (string | number)[]): string {
  const key = createHmac('sha256', process.env.JWT_SECRET ?? '')
    .update('deliveroo-image-v1')
    .digest();
  return createHmac('sha256', key)
    .update(JSON.stringify(parts))
    .digest('hex')
    .slice(0, 32);
}

function sameSig(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function absoluteApiUrl(path: string): string {
  return `https://api.${process.env.STOREFRONT_ROOT_DOMAIN ?? 'requital.io'}${path}`;
}

export function productImagePath(productId: number, source: string): string {
  return `${ROUTE}/products/${productId}-${sign('product', productId, source)}.jpg`;
}

const decode = (b: Buffer) =>
  sharp(b, { limitInputPixels: MAX_PIXELS }).rotate();

// The whole photo on a white 16:9 page: nothing of the product is cut off.
export async function productJpeg(source: Buffer): Promise<Buffer> {
  return decode(source)
    .flatten({ background: WHITE })
    .resize({ ...SIZE, fit: 'contain', background: WHITE })
    .jpeg({ quality: 85 })
    .toBuffer();
}

export async function coverJpeg(source: Buffer): Promise<Buffer> {
  return decode(source)
    .flatten({ background: WHITE })
    .resize({ ...SIZE, fit: 'cover' })
    .jpeg({ quality: 88 })
    .toBuffer();
}

const luminance = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

function hexColor(v: string | null): { hex: string; light: boolean } | null {
  const m = /^#([0-9a-f]{6})$/i.exec(v ?? '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return {
    hex: `#${m[1]}`,
    light: luminance(n >> 16, (n >> 8) & 255, n & 255) > 170,
  };
}

// The logo in the middle of a page it stands out on: white, or the brand colour
// (else a dark grey) for a light, see-through logo.
export async function logoCoverJpeg(
  source: Buffer,
  brand: string | null,
): Promise<Buffer> {
  const logo = await decode(source)
    .resize({ width: 900, height: 520, fit: 'inside' })
    .ensureAlpha()
    .png()
    .toBuffer();
  const { data } = await sharp(logo)
    .resize(64, 64, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  let weight = 0;
  let clear = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += luminance(data[i], data[i + 1], data[i + 2]) * data[i + 3];
    weight += data[i + 3];
    if (data[i + 3] < 128) clear++;
  }
  const lightLogo =
    clear > data.length / 40 && weight > 0 && sum / weight > 190;
  const color = hexColor(brand);
  const background = !lightLogo
    ? WHITE
    : color && !color.light
      ? color.hex
      : DARK;
  return sharp({ create: { ...SIZE, channels: 3, background } })
    .composite([{ input: logo, gravity: 'centre' }])
    .jpeg({ quality: 90 })
    .toBuffer();
}

@Injectable()
export class DeliverooImagesService {
  // Replaceable in tests; production always uses the SSRF-safe fetcher.
  fetchImage: typeof safeFetchImage = safeFetchImage;
  private readonly cache = new Map<string, Buffer>();
  private readonly inflight = new Map<string, Promise<Buffer>>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  // ---- the cover ---------------------------------------------------------

  // `url` is what Deliveroo gets, `path` what the admin shows.
  async cover(
    shopId: number,
  ): Promise<{ url: string; path: string; isDefault: boolean }> {
    const own = await this.ownCover(shopId);
    const ownUrl = emailAssetUrl(own);
    if (own && ownUrl) return { url: ownUrl, path: own, isDefault: false };
    const path = `${ROUTE}/covers/${shopId}-${this.coverSig(shopId, await this.coverSources(shopId))}.jpg`;
    return { url: absoluteApiUrl(path), path, isDefault: true };
  }

  // JPEG, PNG or WebP of at least 1920x1080; cropped to 16:9 around the middle
  // and stored as a JPEG.
  async uploadCover(shopId: number, file: Express.Multer.File): Promise<void> {
    let jpeg: Buffer;
    let width = 0;
    let height = 0;
    try {
      const meta = await decode(file.buffer).metadata();
      width = meta.autoOrient?.width ?? meta.width ?? 0;
      height = meta.autoOrient?.height ?? meta.height ?? 0;
      if (!['jpeg', 'png', 'webp'].includes(meta.format ?? ''))
        throw new Error('format');
      jpeg = await coverJpeg(file.buffer);
    } catch {
      throw new BadRequestException(
        'Could not read that image. Upload a JPEG, PNG or WebP photo.',
      );
    }
    if (width < SIZE.width || height < SIZE.height)
      throw new BadRequestException(
        `The cover image must be at least ${SIZE.width} x ${SIZE.height} pixels. This one is ${width} x ${height}.`,
      );
    const { url } = await this.storage.saveJpeg(shopId, 'channels', jpeg);
    await this.setCover(shopId, url);
  }

  async setCover(shopId: number, url: string | null): Promise<void> {
    await this.db.execute(
      `INSERT INTO deliveroosetting (shopId, coverImageUrl, updatedAt) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE coverImageUrl = VALUES(coverImageUrl), updatedAt = VALUES(updatedAt)`,
      [shopId, url, new Date()],
    );
  }

  private async ownCover(shopId: number): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT coverImageUrl FROM deliveroosetting WHERE shopId = ?`,
      [shopId],
    );
    return (rows[0]?.coverImageUrl as string | null) ?? null;
  }

  private coverSig(shopId: number, s: CoverSources): string {
    return sign('cover', shopId, JSON.stringify(s));
  }

  private async coverSources(shopId: number): Promise<CoverSources> {
    const [[shop], banners, photos] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT s.logoUrl AS shopLogo, t.logoUrl AS themeLogo, t.bannerUrl, t.brandColor
           FROM shop s LEFT JOIN themesettings t ON t.shopId = s.id
          WHERE s.id = ? LIMIT 1`,
        [shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT url FROM bannerimage WHERE shopId = ? ORDER BY \`order\`, id LIMIT 3`,
        [shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT thumbnail FROM product
          WHERE shopId = ? AND status = 'Available' AND systemRole IS NULL AND thumbnail <> ''
          ORDER BY id LIMIT 3`,
        [shopId],
      ),
    ]);
    const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const logo = text(shop?.themeLogo) ?? text(shop?.shopLogo);
    return {
      banners: [
        text(shop?.bannerUrl),
        ...banners.map((b) => text(b.url)),
      ].filter((u): u is string => !!u),
      logo,
      color: text(shop?.brandColor),
      // Only without a logo, so a new first product does not change the cover.
      photos: logo ? [] : photos.map((p) => String(p.thumbnail)),
    };
  }

  // The shop's banner when it is large enough and close to 16:9 (a wide strip
  // would lose its text to the crop), else its logo, else a product photo, else
  // its colour. Always gives an image, so the first sync never waits for one.
  private async renderCover(shopId: number, s: CoverSources): Promise<Buffer> {
    for (const url of s.banners) {
      const jpeg = await this.attempt(async () => {
        const src = await this.load(shopId, url);
        const m = await decode(src).metadata();
        const w = m.autoOrient?.width ?? m.width ?? 0;
        const h = m.autoOrient?.height ?? m.height ?? 1;
        return w >= 1280 && w / h >= 1.4 && w / h <= 2.2
          ? coverJpeg(src)
          : null;
      });
      if (jpeg) return jpeg;
    }
    const { logo } = s;
    if (logo) {
      const jpeg = await this.attempt(async () =>
        logoCoverJpeg(await this.load(shopId, logo), s.color),
      );
      if (jpeg) return jpeg;
    }
    for (const photo of s.photos) {
      const jpeg = await this.attempt(async () =>
        productJpeg(await this.load(shopId, photo)),
      );
      if (jpeg) return jpeg;
    }
    return sharp({
      create: {
        ...SIZE,
        channels: 3,
        background: hexColor(s.color)?.hex ?? DARK,
      },
    })
      .jpeg({ quality: 90 })
      .toBuffer();
  }

  private async attempt(
    fn: () => Promise<Buffer | null>,
  ): Promise<Buffer | null> {
    try {
      return await fn();
    } catch {
      return null;
    }
  }

  // ---- the public routes ---------------------------------------------------

  // The signature names the source photo, so the URL changes when the photo
  // does and an old URL answers 404. `render` false (a HEAD request) only checks.
  async product(
    productId: number,
    sig: string,
    render: boolean,
  ): Promise<Buffer | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.shopId, p.thumbnail AS url FROM product p WHERE p.id = ?
       UNION ALL
       SELECT p.shopId, pi.url FROM productimage pi JOIN product p ON p.id = pi.productId WHERE p.id = ?`,
      [productId, productId],
    );
    const hit = rows.find((r) =>
      sameSig(sig, sign('product', productId, String(r.url))),
    );
    if (!hit) throw new NotFoundException();
    if (!render) return null;
    return this.rendered(sig, async () =>
      productJpeg(await this.load(Number(hit.shopId), String(hit.url))),
    );
  }

  async defaultCover(
    shopId: number,
    sig: string,
    render: boolean,
  ): Promise<Buffer | null> {
    const sources = await this.coverSources(shopId);
    if (!sameSig(sig, this.coverSig(shopId, sources)))
      throw new NotFoundException();
    if (!render) return null;
    return this.rendered(sig, () => this.renderCover(shopId, sources));
  }

  private async load(shopId: number, url: string): Promise<Buffer> {
    if (url.startsWith('/uploads/'))
      return this.storage.readPublicImage(shopId, url);
    return (await this.fetchImage(url, { maxBytes: MAX_SOURCE_BYTES })).buffer;
  }

  // Two at a time, one render per URL, and the last few kept in memory.
  private async rendered(
    key: string,
    make: () => Promise<Buffer>,
  ): Promise<Buffer> {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const job = this.limited(make)
      .then((buf) => {
        this.cache.set(key, buf);
        if (this.cache.size > CACHE_ENTRIES)
          this.cache.delete(this.cache.keys().next().value as string);
        return buf;
      })
      .catch((e) => {
        if (e instanceof HttpException) throw e;
        throw new NotFoundException();
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= CONCURRENCY) {
      if (this.waiting.length >= MAX_WAITING)
        throw new HttpException(
          { statusCode: 503, message: 'Busy, try again' },
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      await new Promise<void>((res) => this.waiting.push(res));
    } else this.running++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
