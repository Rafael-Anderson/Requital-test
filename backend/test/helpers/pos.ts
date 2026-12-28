import type { INestApplication } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { verifySignupEmail } from './verify-signup-email';
import type { DatabaseService } from '../../src/database/database.service';

let n = 0;
export const newKey = (what = 'key') =>
  `${what}-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;

export async function enablePos(db: DatabaseService, shopId: number) {
  await db.query(
    `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'point_of_sale', 1)
       ON DUPLICATE KEY UPDATE enabled = 1`,
    [shopId],
  );
}

export interface PosShop {
  token: string;
  shopId: number;
  outletId: number;
}

export async function signUpPosShop(
  app: INestApplication<App>,
  db: DatabaseService,
  slug: string,
): Promise<PosShop> {
  const res = await request(app.getHttpServer())
    .post('/auth/signup')
    .send({
      name: 'Till Owner',
      email: `${slug}@test.com`,
      password: 'password123',
      shopName: `${slug} Shop`,
      subdomain: slug,
    })
    .expect(201);
  const token = (res.body as { accessToken: string }).accessToken;
  await verifySignupEmail(
    app.getHttpServer(),
    (res.body as { devVerificationLink?: string }).devVerificationLink,
  );
  const outlets = await request(app.getHttpServer())
    .get('/outlets')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  const outletId = (outlets.body as { id: number }[])[0].id;
  const [row] = await db.query<RowDataPacket[]>(
    `SELECT shopId FROM outlet WHERE id = ?`,
    [outletId],
  );
  await db.query(`UPDATE outlet SET active = 1 WHERE id = ? AND shopId = ?`, [
    outletId,
    row.shopId,
  ]);
  await enablePos(db, row.shopId as number);
  return { token, shopId: row.shopId as number, outletId };
}

const collections = new Map<string, number>();
async function collectionFor(app: INestApplication<App>, token: string) {
  const known = collections.get(token);
  if (known) return known;
  const res = await request(app.getHttpServer())
    .post('/collections')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'General' })
    .expect(201);
  const id = (res.body as { id: number }).id;
  collections.set(token, id);
  return id;
}

export async function addProduct(
  app: INestApplication<App>,
  token: string,
  name: string,
  price: number,
  extra: Record<string, unknown> = {},
): Promise<number> {
  const res = await request(app.getHttpServer())
    .post('/products')
    .set('Authorization', `Bearer ${token}`)
    .send({
      name,
      price,
      thumbnail: 'https://example.com/item.jpg',
      sku: `SKU-${Math.random().toString(36).slice(2, 10)}`,
      trackInventory: false,
      status: 'Available',
      collectionIds: [await collectionFor(app, token)],
      ...extra,
    });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return (res.body as { id: number }).id;
}

// Opens the first till of the branch and answers its shift.
export async function openTill(
  app: INestApplication<App>,
  shop: PosShop,
  cash = 0,
): Promise<number> {
  const call = (r: request.Test) =>
    r.set('Authorization', `Bearer ${shop.token}`);
  const tills = await call(
    request(app.getHttpServer()).get(`/pos/tills?outletId=${shop.outletId}`),
  ).expect(200);
  const opened = await call(request(app.getHttpServer()).post('/pos/shifts'))
    .send({
      key: newKey('open'),
      tillId: (tills.body as { id: number }[])[0].id,
      openingCash: cash,
    })
    .expect(200);
  return (opened.body as { shift: { id: number } }[])[0].shift.id;
}
