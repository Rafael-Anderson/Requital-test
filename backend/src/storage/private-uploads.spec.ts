import express from 'express';
import request from 'supertest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { get } from 'http';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  isPrivateUploadPath,
  PUBLIC_UPLOAD_FOLDERS,
  publicUploads,
} from './private-uploads';
import { CRAWLABLE_UPLOADS } from '../sitemap/api-robots.controller';

describe('uploads that need a sign-in', () => {
  const root = mkdtempSync(join(tmpdir(), 'uploads-'));
  for (const dir of [
    ...PUBLIC_UPLOAD_FOLDERS,
    'delivery-proof',
    'ingredients',
    'scans',
    'something-new',
  ]) {
    mkdirSync(join(root, dir, '1'), { recursive: true });
    writeFileSync(join(root, dir, '1', 'f.jpg'), 'bytes');
  }
  const app = express();
  app.use('/uploads', publicUploads(express.static(root)));
  // Stands in for UploadsController: whatever gets here asks for a sign-in.
  app.use('/uploads', (_req, res) => void res.status(401).end());

  it.each([
    '/uploads/delivery-proof/1/f.jpg',
    '/uploads/ingredients/1/f.jpg',
    '/uploads/scans/1/f.jpg',
    '/uploads/something-new/1/f.jpg',
    '/uploads/Scans/1/f.jpg',
    '/uploads/%73cans/1/f.jpg',
    '/uploads//scans/1/f.jpg',
    '/uploads/./scans/1/f.jpg',
    '/uploads/products/../scans/1/f.jpg',
    '/uploads/products/%2e%2e/scans/1/f.jpg',
    '/uploads/products/..%2fscans/1/f.jpg',
    '/uploads/products/..%5cscans/1/f.jpg',
    '/uploads/f.jpg',
    '/uploads/',
  ])('is not served to everyone: %s', async (url) => {
    // Raw, so the test client does not tidy the address first.
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const status = await new Promise<number>((resolve, reject) => {
        get({ port, path: url }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }).on('error', reject);
      });
      expect(status).toBe(401);
    } finally {
      server.close();
    }
  });

  it.each([...PUBLIC_UPLOAD_FOLDERS])(
    'still serves what shoppers see: %s',
    async (dir) => {
      const res = await request(app).get(`/uploads/${dir}/1/f.jpg`);
      expect(res.status).toBe(200);
      expect((res.body as Buffer).toString()).toBe('bytes');
    },
  );

  it('answers 404, not a sign-in, for a photo that is gone', async () => {
    const res = await request(app).get('/uploads/products/1/none.jpg');
    expect(res.status).toBe(404);
  });

  it('refuses a malformed escape', () => {
    expect(isPrivateUploadPath('/%E0%A4%A')).toBe(true);
  });

  it('search engines are only pointed at folders that are open', () => {
    for (const dir of CRAWLABLE_UPLOADS) {
      expect(PUBLIC_UPLOAD_FOLDERS).toContain(dir);
    }
  });

  it('main.ts serves uploads through it, and in no other way', () => {
    const src = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    expect(src).toMatch(/publicUploads\(\s*express\.static\(/);
    expect(src).not.toContain('useStaticAssets');
  });
});
