import { mkdir, link, rename, rm, stat, statfs, writeFile } from 'fs/promises';
import { randomUUID } from 'crypto';
import { cpus, loadavg } from 'os';
import { dirname, join } from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import sharp from 'sharp';
import { createLogger } from '../common/logging/logger';
import { isPrivateUploadPath, uploadKey } from './private-uploads';

const logger = createLogger('PhotoSizes');

// The smaller copies of a shopper photo: "<original key>.w<width>.webp", at the
// same address as the original. They live in their OWN folder, never inside
// uploads/: every file here can be made again from its original, so the folder can
// be emptied at any time and is no part of a backup. Originals are only ever read.
//
// The storefront asks for them by these widths (storefront/lib/image-url.ts,
// changed together by hand).
export const PHOTO_WIDTHS = [
  64, 128, 256, 384, 640, 828, 1080, 1200, 1920,
] as const;
const QUALITY = 75;
// Two at a time for shoppers who are waiting; the background work uses one.
const AT_ONCE = 2;
// Below this much free disk nothing more is stored (a photo is still served).
const MIN_FREE_BYTES = 5 * 1024 ** 3;
const YEAR = 'public, max-age=31536000, immutable';

export const photoSizesRoot = (): string =>
  process.env.PHOTO_SIZES_DIR?.trim() || join(process.cwd(), 'photo-sizes');

export function parseSizedKey(
  key: string,
): { original: string; width: number } | null {
  const m = /^(.+\.(?:jpe?g|png|webp))\.w(\d{2,4})\.webp$/i.exec(key);
  const width = Number(m?.[2]);
  return m && (PHOTO_WIDTHS as readonly number[]).includes(width)
    ? { original: m[1], width }
    : null;
}

export const canBeSized = (key: string): boolean =>
  /\.(jpe?g|png|webp)$/i.test(key) &&
  !parseSizedKey(key) &&
  !isPrivateUploadPath(key);

const sizedPath = (key: string, width: number): string =>
  join(photoSizesRoot(), `${key}.w${width}.webp`);

const fileThere = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

// Exactly what the storefront's image optimiser made before, so a photo looks the same.
export function shrinkPhoto(bytes: Buffer, width: number): Promise<Buffer> {
  return sharp(bytes)
    .timeout({ seconds: 20 })
    .rotate()
    .resize(width, undefined, { withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer();
}

export async function diskHasRoom(): Promise<boolean> {
  try {
    const at = photoSizesRoot();
    const fs = await statfs((await fileThere(at)) ? at : process.cwd());
    return fs.bavail * fs.bsize > MIN_FREE_BYTES;
  } catch {
    return false;
  }
}

// lasting false: the original was sent instead because it could not be shrunk just
// now, so nobody keeps this answer and the next request tries again.
type Made = { bytes: Buffer; lasting: boolean };

export class PhotoSizes {
  // One answer per file however many shoppers ask at the same moment.
  private readonly making = new Map<string, Promise<Made | null>>();
  private busy = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly queue = new Set<string>();
  private draining: Promise<void> | null = null;

  constructor(private readonly read: (key: string) => Promise<Buffer | null>) {}

  private async turn<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy >= AT_ONCE) {
      await new Promise<void>((go) => this.waiting.push(go));
    } else this.busy++;
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.busy--;
    }
  }

  private async store(path: string, bytes: Buffer): Promise<void> {
    // Written beside it and moved into place: nobody is ever sent half a photo.
    const part = `${path}.${randomUUID()}.part`;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(part, bytes);
      await rename(part, path);
    } catch (e) {
      await rm(part, { force: true }).catch(() => undefined);
      logger.warn('a smaller photo could not be stored', {
        error: e instanceof Error ? e.name : 'unknown',
      });
    }
  }

  // The photo at one width, made now if it is not there yet. The original's own bytes
  // when it cannot be shrunk (damaged, or moving); null when there is no original.
  make(key: string, width: number): Promise<Made | null> {
    const path = sizedPath(key, width);
    const running = this.making.get(path);
    if (running) return running;
    const work = this.turn(async () => {
      const original = await this.read(key);
      if (!original) return null;
      try {
        const { pages } = await sharp(original).metadata();
        // A moving picture stays as it is.
        const bytes =
          pages && pages > 1 ? original : await shrinkPhoto(original, width);
        if (await diskHasRoom()) await this.store(path, bytes);
        return { bytes, lasting: true };
      } catch {
        logger.warn('a photo could not be made smaller', { width });
        return { bytes: original, lasting: false };
      }
    }).finally(() => this.making.delete(path));
    this.making.set(path, work);
    return work;
  }

  // Every width of one photo. A width above the photo's own is the same picture
  // again, so it is a second name for one file instead of a second file.
  async prepare(key: string): Promise<'ready' | 'made' | 'skipped'> {
    if (!canBeSized(key)) return 'skipped';
    const missing: number[] = [];
    for (const w of PHOTO_WIDTHS)
      if (!(await fileThere(sizedPath(key, w)))) missing.push(w);
    if (missing.length === 0) return 'ready';
    if (!(await diskHasRoom())) return 'skipped';
    const original = await this.read(key);
    if (!original) return 'skipped';
    let own = Infinity;
    try {
      const m = await sharp(original).metadata();
      // A photo taken on its side is turned first (EXIF 5 to 8).
      own = ((m.orientation ?? 1) >= 5 ? m.height : m.width) ?? Infinity;
      if (m.pages && m.pages > 1) own = Infinity;
    } catch {
      return 'skipped';
    }
    let full: string | null = null;
    for (const w of missing) {
      const path = sizedPath(key, w);
      if (w >= own && full) {
        await link(full, path).catch(() => undefined);
        continue;
      }
      if (!(await this.make(key, w))?.lasting) return 'skipped';
      if (w >= own) full = path;
    }
    return 'made';
  }

  // After an upload: soon, one photo at a time, and never in the way of the upload.
  soon(key: string): void {
    if (process.env.NODE_ENV === 'test' || !canBeSized(key)) return;
    this.queue.add(key);
    this.draining ??= this.drain().finally(() => (this.draining = null));
  }

  private async drain(): Promise<void> {
    for (const key of this.queue) {
      this.queue.delete(key);
      await this.prepare(key).catch(() => undefined);
    }
  }

  // The same picture under a second name (product photos get a readable name).
  async copied(from: string, to: string): Promise<void> {
    if (!canBeSized(from) || !canBeSized(to)) return;
    for (const w of PHOTO_WIDTHS)
      await link(sizedPath(from, w), sizedPath(to, w)).catch(() => undefined);
    this.soon(to);
  }

  async remove(key: string): Promise<void> {
    this.queue.delete(key);
    if (!canBeSized(key)) return;
    await Promise.all(
      PHOTO_WIDTHS.map((w) => rm(sizedPath(key, w), { force: true })),
    );
  }

  // In front of the originals (main.ts): answers the addresses of smaller copies and
  // leaves every other address alone. A closed folder has no smaller copies.
  handler(): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const key = uploadKey(req.path);
      const want = key ? parseSizedKey(key) : null;
      if (!want || !canBeSized(want.original)) return next();
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', YEAR);
      res.sendFile(
        `${want.original}.w${want.width}.webp`,
        { root: photoSizesRoot(), cacheControl: false, dotfiles: 'deny' },
        (err) => {
          if (!err || res.headersSent) return;
          this.make(want.original, want.width).then(
            (made) => {
              if (res.headersSent) return;
              res.setHeader('Cache-Control', made?.lasting ? YEAR : 'no-store');
              if (!made) {
                res.removeHeader('Content-Type');
                return void res.status(404).end();
              }
              res.setHeader('Content-Type', 'image/webp');
              res.end(made.bytes);
            },
            () => res.headersSent || res.status(503).end(),
          );
        },
      );
    };
  }
}

// Is there time for work nobody is waiting for?
export const serverIsQuiet = (): boolean =>
  loadavg()[0] < Math.max(1, cpus().length * 0.6);
