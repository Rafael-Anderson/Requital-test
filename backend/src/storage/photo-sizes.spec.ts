import { mkdtemp, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import express from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { publicUploads } from './private-uploads';
import {
  canBeSized,
  parseSizedKey,
  PHOTO_WIDTHS,
  PhotoSizes,
  shrinkPhoto,
} from './photo-sizes';

const photo = (width: number, height = width) =>
  sharp({ create: { width, height, channels: 3, background: '#c33' } })
    .jpeg()
    .toBuffer();

describe('smaller copies of photos', () => {
  let dir: string;
  let files: Record<string, Buffer>;
  let reads: string[];
  let sizes: PhotoSizes;
  const old = process.env.PHOTO_SIZES_DIR;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sizes-'));
    process.env.PHOTO_SIZES_DIR = dir;
    files = { 'products/1/a.jpg': await photo(900) };
    reads = [];
    sizes = new PhotoSizes((key) => {
      reads.push(key);
      return Promise.resolve(files[key] ?? null);
    });
  });
  afterEach(async () => {
    if (old === undefined) delete process.env.PHOTO_SIZES_DIR;
    else process.env.PHOTO_SIZES_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const app = () => {
    const a = express();
    a.use('/uploads', sizes.handler());
    a.use('/uploads', publicUploads(express.static(join(dir, 'none'))));
    a.use((_req, res) => res.status(401).end());
    return a;
  };
  const get = (path: string) => request(app()).get(path).buffer(true);

  it('reads only the widths the storefront asks for', () => {
    expect(parseSizedKey('products/1/a.jpg.w384.webp')).toEqual({
      original: 'products/1/a.jpg',
      width: 384,
    });
    for (const key of ['a.jpg.w385.webp', 'a.gif.w384.webp', 'a.jpg', 'a.webp'])
      expect(parseSizedKey(`products/1/${key}`)).toBeNull();
    expect(canBeSized('products/1/a.jpg')).toBe(true);
    expect(canBeSized('scans/1/a.jpg')).toBe(false);
    expect(canBeSized('delivery-proof/1/a.jpg')).toBe(false);
  });

  it('makes one on the first request, keeps it, and leaves the original alone', async () => {
    const first = await get('/uploads/products/1/a.jpg.w384.webp').expect(200);
    expect(first.headers['content-type']).toBe('image/webp');
    expect(first.headers['cache-control']).toContain('immutable');
    expect((await sharp(first.body as Buffer).metadata()).width).toBe(384);
    await get('/uploads/products/1/a.jpg.w384.webp').expect(200);
    expect(reads).toEqual(['products/1/a.jpg']);
    expect((await stat(join(dir, 'products/1/a.jpg.w384.webp'))).size).toBe(
      (first.body as Buffer).length,
    );
  });

  it('works once however many ask at the same moment', async () => {
    const all = await Promise.all(
      Array.from({ length: 12 }, () => sizes.make('products/1/a.jpg', 640)),
    );
    expect(reads).toHaveLength(1);
    expect(new Set(all.map((m) => m?.bytes.length)).size).toBe(1);
  });

  it('answers 404 without an original, and never opens a closed folder', async () => {
    const none = await get('/uploads/products/1/none.jpg.w384.webp').expect(404);
    expect(none.headers['cache-control']).toBe('no-store');
    files['scans/1/a.jpg'] = files['products/1/a.jpg'];
    await get('/uploads/scans/1/a.jpg.w384.webp').expect(401);
    await get('/uploads/products/../scans/1/a.jpg.w384.webp').expect(401);
    await get('/uploads/products%2F..%2Fscans/1/a.jpg.w384.webp').expect(401);
    await get('/uploads/products/..%2F..%2F..%2Fetc%2Fa.jpg.w384.webp').expect(401);
    expect(reads.filter((r) => r.includes('scans'))).toEqual([]);
  });

  it('sends the original when it cannot be made smaller, and does not keep that', async () => {
    files['products/1/bad.jpg'] = Buffer.from('not a photo');
    const res = await get('/uploads/products/1/bad.jpg.w384.webp').expect(200);
    expect((res.body as Buffer).toString()).toBe('not a photo');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await sizes.prepare('products/1/bad.jpg')).toBe('skipped');
  });

  it('prepares every width once, never larger than the photo', async () => {
    expect(await sizes.prepare('products/1/a.jpg')).toBe('made');
    for (const w of PHOTO_WIDTHS) {
      const made = await readFile(join(dir, `products/1/a.jpg.w${w}.webp`));
      expect((await sharp(made).metadata()).width).toBe(Math.min(w, 900));
      expect(made.equals(await shrinkPhoto(files['products/1/a.jpg'], w))).toBe(true);
    }
    // 1080, 1200 and 1920 are the same picture: one file with three names.
    const at = (w: number) => stat(join(dir, `products/1/a.jpg.w${w}.webp`));
    expect((await at(1920)).ino).toBe((await at(1080)).ino);
    expect(await sizes.prepare('products/1/a.jpg')).toBe('ready');
  });

  it('follows the photo when it gets a second name or is deleted', async () => {
    await sizes.prepare('products/1/a.jpg');
    await sizes.copied('products/1/a.jpg', 'products/1/red-roses-1.jpg');
    await sizes.remove('products/1/a.jpg');
    const there = (k: string) => stat(join(dir, k)).then(() => true, () => false);
    expect(await there('products/1/a.jpg.w384.webp')).toBe(false);
    expect(await there('products/1/red-roses-1.jpg.w384.webp')).toBe(true);
  });
});
