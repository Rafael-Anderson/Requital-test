import 'dotenv/config';
import request from 'supertest';
import { bootDriverFixture } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';
import { enablePos } from './helpers/pos';
import { createStaffToken, enableRiders } from './helpers/staff-login';
import { allRoutes, type RouteInfo } from './helpers/routes';
import {
  CASHIER_ROUTES,
  MANAGER_REFUSED,
  OWN_ACCOUNT_ROUTES,
  RIDER_ROUTES,
  KITCHEN_ROUTES,
  WAITER_ROUTES,
} from './helpers/role-routes';

jest.setTimeout(300000);

describe('What each staff role can reach (every backend route)', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let shop: W5Shop;
  let routes: RouteInfo[];
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    fx = await bootDriverFixture();
    shop = await fx.f.setupShop('role-routes');
    await enableRiders(fx.db, shop.shopId);
    await enablePos(fx.db, shop.shopId);
    for (const role of ['manager', 'cashier', 'waiter', 'kitchen', 'rider'] as const) {
      tokens[role] = await createStaffToken(
        fx.app,
        shop.adminToken,
        'rr',
        role,
        role === 'manager' ? undefined : shop.outletId,
      );
    }
    routes = allRoutes(fx.app);
  });
  afterAll(async () => {
    await fx.app.close();
  });

  // Really calls the route: 1 for every parameter, an empty body.
  const call = (route: RouteInfo, token: string) =>
    request(fx.app.getHttpServer())
      [route.method](route.path.replace(/[:*][A-Za-z]+/g, '1'))
      .set('Authorization', `Bearer ${token}`)
      .send(route.method === 'get' ? undefined : {});

  async function openTo(role: string, list: RouteInfo[]) {
    const open: string[] = [];
    for (let i = 0; i < list.length; i += 10) {
      await Promise.all(
        list.slice(i, i + 10).map(async (route) => {
          const res = await call(route, tokens[role]);
          if (res.status !== 403) open.push(`${route.key} -> ${res.status}`);
        }),
      );
    }
    return open;
  }

  it('sees the whole API', () => {
    expect(routes.length).toBeGreaterThan(600);
    expect(routes.map((r) => r.key)).toEqual(
      expect.arrayContaining(['GET /orders/:id', 'POST /auth/login']),
    );
  });

  it('a rider is refused on every route that was not made for riders', async () => {
    const allowed = new Set([...OWN_ACCOUNT_ROUTES, ...RIDER_ROUTES]);
    const staff = routes.filter((r) => !r.isPublic);
    expect(
      await openTo(
        'rider',
        staff.filter((r) => !allowed.has(r.key)),
      ),
    ).toEqual([]);
    // The allowlist itself holds no stale entry and nothing extra.
    expect(
      staff
        .filter((r) => r.roles?.includes('rider') || r.riderRoute)
        .map((r) => r.key)
        .sort(),
    ).toEqual([...allowed].sort());
  });

  it('a staff login never opens a Requital platform route', async () => {
    const platform = routes.filter((r) => r.platform);
    expect(platform.length).toBeGreaterThan(20);
    for (const route of platform) {
      const res = await call(route, tokens.rider);
      // PlatformAdminGuard answers 404 to anyone who is not platform staff,
      // and a write is stopped by the platform CSRF check before that.
      expect([route.key, [401, 403, 404].includes(res.status)]).toEqual([
        route.key,
        true,
      ]);
    }
  });

  it.each([
    ['cashier', CASHIER_ROUTES],
    ['waiter', WAITER_ROUTES],
    ['kitchen', KITCHEN_ROUTES],
  ] as const)('a %s reaches exactly the pinned routes', async (role, list) => {
    const own = new Set(OWN_ACCOUNT_ROUTES);
    const staff = routes.filter((r) => !r.isPublic && !own.has(r.key));
    expect(
      staff
        .filter((r) => r.roles?.includes(role))
        .map((r) => r.key)
        .sort(),
    ).toEqual([...list].sort());
    const pinned = new Set(list);
    expect(
      await openTo(
        role,
        staff.filter((r) => !pinned.has(r.key)),
      ),
    ).toEqual([]);
  });

  it('a Store manager is refused exactly the pinned routes', async () => {
    const own = new Set(OWN_ACCOUNT_ROUTES);
    const refused = routes.filter(
      (r) => !r.isPublic && !own.has(r.key) && !r.roles?.includes('manager'),
    );
    // The rider's own routes are pinned by the rider test above.
    expect(
      refused
        .filter((r) => !r.riderRoute)
        .map((r) => r.key)
        .sort(),
    ).toEqual([...MANAGER_REFUSED].sort());
    expect(await openTo('manager', refused)).toEqual([]);
  });

  it('every signed-in route names its roles', () => {
    expect(
      routes.filter((r) => !r.isPublic && !r.roles?.length).map((r) => r.key),
    ).toEqual([]);
  });
});
