import 'dotenv/config';
import express from 'express';
import request from 'supertest';
import type { App } from 'supertest/types';
import { join } from 'path';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { hash } from 'bcryptjs';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { publicUploads } from '../src/storage/private-uploads';
import { UPLOAD_ROOT } from '../src/storage/providers/local-storage.provider';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// Files only staff may open: same address as before, now with a sign-in.
describe('staff files need a sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const run = Date.now();
  const old: string[] = [];

  beforeAll(async () => {
    const m = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = m.createNestApplication();
    // As main.ts does.
    app.use('/uploads', publicUploads(express.static(UPLOAD_ROOT)));
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    db = app.get(DatabaseService);
  });

  afterAll(async () => {
    for (const f of old) rmSync(join(UPLOAD_ROOT, f), { force: true });
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const open = (url: string, token?: string) =>
    token
      ? http().get(url).set('Authorization', `Bearer ${token}`)
      : http().get(url);

  async function shop(name: string) {
    const slug = `${name}-${run}`;
    const res = await http()
      .post('/auth/signup')
      .send({
        name: 'Owner',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: slug,
        subdomain: slug,
      })
      .expect(201);
    const [row] = await db.query<RowDataPacket[]>(
      'SELECT id FROM shop WHERE subdomain = ?',
      [slug],
    );
    return {
      id: row.id as number,
      slug,
      owner: (res.body as { accessToken: string }).accessToken,
    };
  }

  async function staff(shopId: number, role: string, outletId: number | null) {
    const email = `${role}-${randomUUID()}@test.com`;
    await db.execute(
      `INSERT INTO user (shopId, outletId, name, email, passwordHash, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [shopId, outletId, role, email, await hash('password123', 4), role],
    );
    const res = await http()
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(201);
    return (res.body as { accessToken: string }).accessToken;
  }

  const upload = async (path: string, token: string) =>
    (
      await http()
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', PNG, { filename: 'p.png', contentType: 'image/png' })
        .expect(201)
    ).body as { url: string; thumbnailUrl: string };

  // A file from before shop folders: no shop in its name.
  function oldFile(folder: string): string {
    const key = `${folder}/${randomUUID()}.png`;
    mkdirSync(join(UPLOAD_ROOT, folder), { recursive: true });
    writeFileSync(join(UPLOAD_ROOT, key), PNG);
    old.push(key);
    return `/uploads/${key}`;
  }

  it('opens an ingredient photo for the right staff of that shop only', async () => {
    const a = await shop('staff-a');
    const b = await shop('staff-b');
    const [outlet] = await db.query<RowDataPacket[]>(
      'SELECT id FROM outlet WHERE shopId = ? LIMIT 1',
      [a.id],
    );
    const { url, thumbnailUrl } = await upload(
      '/shop/ingredients/upload',
      a.owner,
    );
    await open(url).expect(401);
    await open(url, b.owner).expect(404);
    const ok = await open(url, a.owner).expect(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.headers['cache-control']).toContain('private');
    expect(ok.headers['cross-origin-resource-policy']).toBe('same-site');
    await open(thumbnailUrl, a.owner).expect(200);
    for (const [role, status] of [
      ['manager', 200],
      ['viewer', 200],
      ['order_manager', 200],
      ['branch', 200],
      ['cashier', 403],
      ['rider', 403],
    ] as const) {
      const token = await staff(a.id, role, outlet.id as number);
      await open(url, token).expect(status);
      // An invoice scan is for the owner and managers.
      await open(`/uploads/scans/${a.id}/none.jpg`, token).expect(
        role === 'manager' ? 404 : 403,
      );
    }
  });

  it('covers files stored before shop folders, by the row that uses them', async () => {
    const a = await shop('staff-old-a');
    const b = await shop('staff-old-b');
    const scan = oldFile('scans');
    const photo = oldFile('ingredients');
    const [user] = await db.query<RowDataPacket[]>(
      'SELECT id FROM user WHERE shopId = ? LIMIT 1',
      [a.id],
    );
    await db.execute(
      'INSERT INTO scanbatch (shopId, imageUrl, actorUserId) VALUES (?, ?, ?)',
      [a.id, scan, user.id as number],
    );
    await db.execute(
      `INSERT INTO ingredient (shopId, name, unit, image) VALUES (?, 'Rose', 'stem', ?)`,
      [a.id, photo],
    );
    // A later row in another shop does not take the file over.
    await db.execute(
      `INSERT INTO ingredient (shopId, name, unit, image) VALUES (?, 'Rose', 'stem', ?)`,
      [b.id, photo],
    );
    for (const url of [scan, photo]) {
      await open(url).expect(401);
      await open(url, a.owner).expect(200);
      await open(url, b.owner).expect(404);
    }
    await open(oldFile('scans'), a.owner).expect(404); // used by nobody
  });

  it('keeps shopper photos open and everything else closed', async () => {
    const a = await shop('staff-pub');
    const { url } = await upload('/products/upload', a.owner);
    await open(url).expect(200);
    for (const path of [
      `/uploads/delivery-proof/${a.id}/x.jpg`,
      `/uploads/new-kind/${a.id}/x.jpg`,
    ]) {
      await open(path).expect(401);
      await open(path, a.owner).expect(404);
    }
  });
});
