import type { DatabaseService } from '../../src/database/database.service';
import type { INestApplication } from '@nestjs/common';
import type { UserRole } from '../../src/common/tenant-context';
import request from 'supertest';
import type { App } from 'supertest/types';

// Creates a staff login of any role through the real admin endpoint and
// returns its bearer token (the NODE_ENV=test fallback AuthGuard accepts).
// A rider also needs the shop's 'rider_accounts' flag on (enableRiders).
export async function createStaffToken(
  app: INestApplication<App>,
  adminToken: string,
  label: string,
  role: Exclude<UserRole, 'admin'>,
  outletId?: number,
): Promise<string> {
  const email = `${label}-${role}-${Date.now()}${Math.floor(Math.random() * 1000)}@test.com`;
  await request(app.getHttpServer())
    .post('/auth/branch-users')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: `${label} ${role}`,
      email,
      password: 'password123',
      role,
      ...(outletId !== undefined
        ? role === 'rider'
          ? { outletIds: [outletId] }
          : { outletId }
        : {}),
      ...(role === 'rider'
        ? { phone: `+97150${Math.floor(1000000 + Math.random() * 8999999)}` }
        : {}),
    })
    .expect(201);
  const login = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password: 'password123' })
    .expect(201);
  return (login.body as { accessToken: string }).accessToken;
}

// Same as createStaffToken, plus the new user's id (needed to assign a
// per-outlet branch role to them).
export async function createStaff(
  app: INestApplication<App>,
  adminToken: string,
  label: string,
  role: Exclude<UserRole, 'admin'>,
  outletId?: number,
): Promise<{ token: string; userId: number }> {
  const token = await createStaffToken(app, adminToken, label, role, outletId);
  const me = await request(app.getHttpServer())
    .get('/auth/me')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return { token, userId: (me.body as { id: number }).id };
}

export async function enableRiders(db: DatabaseService, shopId: number) {
  await db.query(
    `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'rider_accounts', 1)
       ON DUPLICATE KEY UPDATE enabled = 1`,
    [shopId],
  );
}
