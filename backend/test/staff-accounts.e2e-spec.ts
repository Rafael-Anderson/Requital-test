import 'dotenv/config';
import { bootDriverFixture, body } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';

jest.setTimeout(300000);

interface Member {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  isOwner: boolean;
  switchedOff: boolean;
  invitePending: boolean;
  lastActiveAt: string | null;
  canManage: boolean;
  rider: {
    driverId: number;
    outletIds: number[];
    regionIds: number[];
    zoneIds: number[];
  } | null;
}
interface Session {
  accessToken: string;
  user: { id: number; role: string; shopId: number };
}

describe('Staff accounts: Owner, roles, riders, phone login, invites', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let a: W5Shop;
  let b: W5Shop;
  const run = Date.now();
  let n = 0;
  const mail = () => `sa-${run}-${++n}@test.com`;
  // A different valid UAE mobile every time.
  const phone = () =>
    `05${String((run + ++n * 7919) % 100000000).padStart(8, '0')}`;
  const PW = 'orchid-lane-4471';

  beforeAll(async () => {
    fx = await bootDriverFixture();
    a = await fx.f.setupShop('acc-a');
    b = await fx.f.setupShop('acc-b');
    await enableRiders(fx.db, a.shopId);
    await enableRiders(fx.db, b.shopId);
  });
  afterAll(async () => {
    await fx.app.close();
  });

  const post = (token: string, url: string, dto: object = {}) =>
    fx.r().post(url).set(fx.h(token)).send(dto);
  const patch = (token: string, url: string, dto: object) =>
    fx.r().patch(url).set(fx.h(token)).send(dto);
  const get = (token: string, url: string) => fx.r().get(url).set(fx.h(token));
  const login = (identifier: string, password = PW, shopId?: number) =>
    fx.r().post('/auth/login').send({ identifier, password, shopId });
  const team = async (token: string) =>
    body<Member[]>(await get(token, '/auth/users').expect(200));
  const member = async (token: string, id: number) =>
    (await team(token)).find((m) => m.id === id)!;

  async function add(shop: W5Shop, dto: Record<string, unknown>) {
    const res = await post(shop.adminToken, '/auth/branch-users', {
      name: 'Person',
      ...(dto.role === 'rider' ? { outletIds: [shop.outletId] } : {}),
      ...dto,
    });
    expect([res.status, res.body as unknown]).toEqual([201, expect.anything()]);
    return body<{ id: number; inviteLink?: string }>(res);
  }
  async function loggedIn(shop: W5Shop, dto: Record<string, unknown>) {
    const who = (dto.email ?? dto.phone) as string;
    const { id } = await add(shop, { password: PW, ...dto });
    await fx.db.execute(`UPDATE user SET emailVerified = 1 WHERE id = ?`, [id]);
    const s = body<Session>(await login(who).expect(201));
    return { id, token: s.accessToken };
  }
  const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
  const accept = (token: string, password = PW) =>
    fx.r().post('/auth/accept-invite').send({ token, password });

  describe('Owner', () => {
    it('the first admin is the Owner; another admin cannot touch them', async () => {
      const owner = (await team(a.adminToken)).find((m) => m.isOwner)!;
      expect(owner.role).toBe('admin');
      const second = await loggedIn(a, { email: mail(), role: 'admin' });
      await patch(second.token, `/auth/users/${owner.id}`, {
        role: 'viewer',
      }).expect(403);
      for (const act of ['switch-off', 'sign-out']) {
        await post(second.token, `/auth/users/${owner.id}/${act}`).expect(403);
      }
      await post(second.token, `/auth/users/${owner.id}/reset-password`, {
        delivery: 'email',
      }).expect(403);
      await fx
        .r()
        .delete(`/auth/users/${owner.id}`)
        .set(fx.h(second.token))
        .expect(403);
      await post(second.token, `/auth/2fa/users/${owner.id}/reset`).expect(403);
      await post(second.token, '/auth/ownership', {
        userId: second.id,
        currentPassword: PW,
      }).expect(403);
      expect((await member(a.adminToken, owner.id)).switchedOff).toBe(false);
    });

    it('hands over once, with the password, only to a joined admin', async () => {
      const shop = await fx.f.setupShop('acc-own');
      const owner = (await team(shop.adminToken))[0];
      const next = await loggedIn(shop, { email: mail(), role: 'admin' });
      const viewer = await loggedIn(shop, { email: mail(), role: 'viewer' });
      const give = (userId: number, currentPassword: string) =>
        post(shop.adminToken, '/auth/ownership', { userId, currentPassword });
      await give(next.id, 'wrong').expect(400);
      await give(viewer.id, 'password123').expect(400);
      const stranger = (await team(b.adminToken))[0];
      await give(stranger.id, 'password123').expect(404);
      await give(next.id, 'password123').expect(200);
      const list = await team(next.token);
      expect(list.filter((m) => m.isOwner).map((m) => m.id)).toEqual([next.id]);
      expect(list.find((m) => m.id === owner.id)!.role).toBe('admin');
      await give(next.id, 'password123').expect(403);
      // The old Owner is now an ordinary admin.
      await patch(next.token, `/auth/users/${owner.id}`, {
        role: 'viewer',
      }).expect(200);
    });
  });

  describe('Store manager', () => {
    it('runs the team below them, never admins or managers', async () => {
      const m = await loggedIn(a, { email: mail(), role: 'manager' });
      await post(m.token, '/auth/branch-users', {
        name: 'Till',
        email: mail(),
        role: 'cashier',
        outletId: a.outletId,
      }).expect(201);
      for (const role of ['admin', 'manager']) {
        await post(m.token, '/auth/branch-users', {
          name: 'Up',
          email: mail(),
          role,
        }).expect(403);
      }
      const viewer = await add(a, {
        email: mail(),
        role: 'viewer',
        password: PW,
      });
      await patch(m.token, `/auth/users/${viewer.id}`, {
        role: 'admin',
      }).expect(403);
      const admin = await add(a, {
        email: mail(),
        role: 'admin',
        password: PW,
      });
      await post(m.token, `/auth/users/${admin.id}/switch-off`).expect(403);
      await patch(m.token, `/auth/users/${m.id}`, { role: 'admin' }).expect(
        400,
      );
    });

    it('changes day-to-day shop settings, not money or design ones', async () => {
      const m = await loggedIn(a, { email: mail(), role: 'manager' });
      for (const dto of [
        { currency: 'KWD' },
        { taxRate: 1 },
        { name: 'Renamed' },
      ]) {
        const res = await patch(m.token, '/shop', dto);
        expect([dto, res.status]).toEqual([dto, 403]);
      }
    });
  });

  describe('Cashier', () => {
    it('one branch only, no changed prices, no costs, no cancel of a paid order', async () => {
      const shop = await fx.f.setupShop('acc-till');
      const other = await fx.secondOutlet(shop);
      const c = await loggedIn(shop, {
        email: mail(),
        role: 'cashier',
        outletId: shop.outletId,
      });
      const product = await fx.f.createProduct(shop, {
        price: 100,
        costPrice: 40,
        trackInventory: false,
      });
      const mine = await fx.deliveryOrder(shop, { cod: true });
      const theirs = await fx.deliveryOrder(shop, { outletId: other });
      const list = body<{ data: { id: number }[] }>(
        await get(c.token, '/orders').expect(200),
      );
      expect(list.data.map((o) => o.id)).toContain(mine.id);
      expect(list.data.map((o) => o.id)).not.toContain(theirs.id);
      await get(c.token, `/orders/${theirs.id}`).expect(404);

      const seen = await get(c.token, `/products/${product.id}`).expect(200);
      expect(JSON.stringify(seen.body)).not.toContain('costPrice');
      expect(
        JSON.stringify((await get(c.token, '/products').expect(200)).body),
      ).not.toContain('costPrice');
      expect(
        JSON.stringify((await get(c.token, `/orders/${mine.id}`)).body),
      ).not.toMatch(/"unitCost"|costPrice/);
      // Everyone else still sees them.
      expect(
        JSON.stringify(
          (await get(shop.adminToken, `/products/${product.id}`)).body,
        ),
      ).toContain('costPrice');

      const draft = (items: object[], extra: object = {}, outletId?: number) =>
        post(c.token, '/shop/draft-orders', {
          outletId: outletId ?? shop.outletId,
          customerName: 'Walk In',
          customerPhone: '0501112233',
          orderType: 'pickup',
          items,
          ...extra,
        });
      const line = { productId: product.id, quantity: 1 };
      const ok = body<{ id: number }>(await draft([line]).expect(201));
      await draft([{ ...line, price: 1, priceReason: 'friend' }]).expect(403);
      await draft([{ customName: 'Vase', price: 5, quantity: 1 }]).expect(403);
      await draft([line], {
        orderDiscountType: 'percent',
        orderDiscountValue: 50,
      }).expect(403);
      await draft([line], { deliveryFeeOverride: 0 }).expect(403);
      await draft([line], {}, other).expect(400);
      await patch(c.token, `/shop/draft-orders/${ok.id}`, {
        orderDiscountType: 'fixed',
        orderDiscountValue: 5,
      }).expect(403);
      // Another branch's draft is a 404.
      const far = body<{ id: number }>(
        await post(shop.adminToken, '/shop/draft-orders', {
          outletId: other,
          customerName: 'Far',
          customerPhone: '0501112233',
          orderType: 'pickup',
          items: [line],
        }).expect(201),
      );
      await get(c.token, `/shop/draft-orders/${far.id}`).expect(404);
      await patch(c.token, `/shop/draft-orders/${far.id}/cancel`, {}).expect(
        404,
      );
      const drafts = JSON.stringify(
        (await get(c.token, '/shop/draft-orders').expect(200)).body,
      );
      expect(drafts).toContain(`"id":${ok.id}`);
      expect(drafts).not.toContain(`"id":${far.id}`);

      await fx.db.execute(
        `UPDATE \`order\` SET paymentStatus = 'paid' WHERE id = ?`,
        [mine.id],
      );
      await post(c.token, `/orders/${mine.id}/cancel`, {}).expect(403);
    });
  });

  describe('Riders', () => {
    it('needs the feature, a phone and a branch of this shop', async () => {
      const off = await fx.f.setupShop('acc-noflag');
      const dto = { name: 'R', role: 'rider', phone: phone() };
      await post(off.adminToken, '/auth/branch-users', dto).expect(403);
      await post(a.adminToken, '/auth/branch-users', {
        name: 'R',
        role: 'rider',
        email: mail(),
        outletIds: [a.outletId],
      }).expect(400);
      await post(a.adminToken, '/auth/branch-users', {
        ...dto,
        outletIds: [b.outletId],
      }).expect(400);
      // Nothing half-made is left behind.
      expect((await team(a.adminToken)).some((m) => m.name === 'R')).toBe(
        false,
      );
    });

    it('an existing driver keeps the same record, runs and open link', async () => {
      const no = phone();
      const run1 = await fx.dispatchedRun(a, {
        driverId: (await fx.createDriver(a, { phone: no })).id,
      });
      const r = await add(a, { role: 'rider', phone: no, name: 'Omar' });
      const m = await member(a.adminToken, r.id);
      expect(m.rider!.driverId).toBe(run1.driver.id);
      expect(m.rider!.outletIds).toEqual([a.outletId]);
      await fx
        .r()
        .get('/driver-app/run')
        .set('X-Driver-Token', run1.token)
        .expect(200);
      // The driver is now edited on the Team page only.
      await patch(a.adminToken, `/drivers/${run1.driver.id}`, {
        name: 'X',
      }).expect(409);
      // Switching the account off kills the open link and the driver.
      await post(a.adminToken, `/auth/users/${r.id}/switch-off`).expect(200);
      const gone = await fx
        .r()
        .get('/driver-app/run')
        .set('X-Driver-Token', run1.token);
      expect(gone.status).toBeGreaterThanOrEqual(400);
    });

    it('works at several branches; areas must be real; a run can use any of them', async () => {
      // Set here only: a shop with a country asks for a region on every order.
      await fx.db.execute(`UPDATE shop SET countryCode = 'AE' WHERE id = ?`, [
        a.shopId,
      ]);
      const second = await fx.secondOutlet(a);
      const r = await add(a, {
        role: 'rider',
        phone: phone(),
        outletIds: [a.outletId, second],
      });
      const m = await member(a.adminToken, r.id);
      expect(m.rider!.outletIds).toEqual([a.outletId, second].sort());
      await patch(a.adminToken, `/auth/users/${r.id}`, {
        regionIds: [99999999],
      }).expect(400);
      const [region] = await fx.row<{ id: number }>(
        `SELECT id FROM region WHERE countryCode = 'AE' LIMIT ?`,
        [1],
      );
      await patch(a.adminToken, `/auth/users/${r.id}`, {
        regionIds: [region.id],
      }).expect(200);
      expect((await member(a.adminToken, r.id)).rider!.regionIds).toEqual([
        region.id,
      ]);
      await post(a.adminToken, '/delivery-runs', {
        driverId: m.rider!.driverId,
        outletId: second,
        orderIds: [],
      }).expect(201);
      const third = await fx.secondOutlet(a);
      await post(a.adminToken, '/delivery-runs', {
        driverId: m.rider!.driverId,
        outletId: third,
        orderIds: [],
      }).expect(400);
    });

    it('"can also deliver" adds a driver record and turning it off retires it', async () => {
      const p = await loggedIn(a, { email: mail(), role: 'order_manager' });
      await patch(a.adminToken, `/auth/users/${p.id}`, {
        canDeliver: true,
        outletIds: [a.outletId],
      }).expect(400); // no phone yet
      await patch(a.adminToken, `/auth/users/${p.id}`, {
        phone: phone(),
        canDeliver: true,
        outletIds: [a.outletId],
      }).expect(200);
      const driverId = (await member(a.adminToken, p.id)).rider!.driverId;
      await get(p.token, '/orders').expect(200); // keeps the normal job
      await patch(a.adminToken, `/auth/users/${p.id}`, {
        canDeliver: false,
      }).expect(200);
      const [d] = await fx.row<{ active: number }>(
        `SELECT active FROM driver WHERE id = ?`,
        [driverId],
      );
      expect(Boolean(d.active)).toBe(false);
    });
  });

  describe('Phone login', () => {
    it('one phone at two shops: password first, then which shop', async () => {
      const no = phone();
      const intl = `+971${no.slice(1)}`;
      const ra = await add(a, { role: 'rider', phone: no, password: PW });
      const rb = await add(b, { role: 'rider', phone: no, password: PW });
      const wrong = await login(no, 'not-the-password').expect(401);
      const unknown = await login('0509999991', 'not-the-password').expect(401);
      const badMail = await login(`nobody-${run}@test.com`).expect(401);
      const text = (r: { body: unknown }) =>
        (r.body as { message: string }).message;
      expect(text(wrong)).toBe(text(unknown));
      expect(text(wrong)).toBe(text(badMail));

      const ask = await login(intl).expect(201);
      expect(ask.headers['set-cookie']).toBeUndefined();
      const shops = body<{ chooseShop: boolean; shops: { shopId: number }[] }>(
        ask,
      );
      expect(shops.chooseShop).toBe(true);
      expect(shops.shops.map((s) => s.shopId).sort()).toEqual(
        [a.shopId, b.shopId].sort(),
      );
      const sa = body<Session>(await login(no, PW, a.shopId).expect(201));
      expect(sa.user).toMatchObject({ id: ra.id, shopId: a.shopId });
      const sb = body<Session>(await login(no, PW, b.shopId).expect(201));
      expect(sb.user).toMatchObject({ id: rb.id, shopId: b.shopId });
      // A shop the phone is not in answers like a wrong password.
      const c = await fx.f.setupShop('acc-c');
      expect(text(await login(no, PW, c.shopId).expect(401))).toBe(text(wrong));
      // The same phone twice in one shop is refused.
      await post(a.adminToken, '/auth/branch-users', {
        name: 'Twin',
        role: 'rider',
        phone: intl,
        outletIds: [a.outletId],
      }).expect(409);
    });

    it('forgot password answers the same for a phone or email nobody has', async () => {
      const ask = (identifier: string) =>
        fx.r().post('/auth/forgot-password').send({ identifier });
      const no = phone();
      await add(a, { role: 'rider', phone: no, password: PW });
      const known = await ask(no).expect(201);
      const unknown = await ask('0509999992').expect(201);
      expect(known.body).toEqual(unknown.body);
    });
  });

  describe('Invites, reset, sign out, switch off', () => {
    it('an invite link works once, a guess never', async () => {
      const no = phone();
      const r = await add(a, { role: 'rider', phone: no, name: 'Invited' });
      expect(r.inviteLink).toBeTruthy();
      expect((await member(a.adminToken, r.id)).invitePending).toBe(true);
      await accept('00000000-0000-4000-8000-000000000000').expect(400);
      await accept('x').expect(400);
      // Sending it again kills the first link.
      const again = body<{ inviteLink: string }>(
        await post(a.adminToken, `/auth/users/${r.id}/invite`, {
          delivery: 'link',
        }).expect(200),
      );
      await accept(tokenOf(r.inviteLink!)).expect(400);
      const burst = await Promise.all(
        [1, 2, 3, 4].map(() => accept(tokenOf(again.inviteLink))),
      );
      expect(burst.filter((x) => x.status === 201)).toHaveLength(1);
      await login(no).expect(201);
      expect((await member(a.adminToken, r.id)).invitePending).toBe(false);
      // Joined: no more invites, only a password reset.
      await post(a.adminToken, `/auth/users/${r.id}/invite`, {
        delivery: 'link',
      }).expect(400);
    });

    it('a handed-over reset link: never for an admin, ends old sessions when used', async () => {
      const no = phone();
      const r = await loggedIn(a, { role: 'rider', phone: no });
      const link = body<{ link: string }>(
        await post(a.adminToken, `/auth/users/${r.id}/reset-password`, {
          delivery: 'link',
        }).expect(200),
      ).link;
      await fx
        .r()
        .post('/auth/reset-password')
        .send({ token: tokenOf(link), newPassword: 'tulip-harbour-88' })
        .expect(201);
      await login(no).expect(401);
      await login(no, 'tulip-harbour-88').expect(201);
      const admin = await add(a, {
        email: mail(),
        role: 'admin',
        password: PW,
      });
      await post(a.adminToken, `/auth/users/${admin.id}/reset-password`, {
        delivery: 'link',
      }).expect(403);
    });

    it('switch off ends the session on the next request and blocks login', async () => {
      const no = phone();
      const r = await loggedIn(a, { role: 'rider', phone: no });
      await get(r.token, '/auth/me').expect(200);
      expect((await member(a.adminToken, r.id)).lastActiveAt).toBeTruthy();
      await post(a.adminToken, `/auth/users/${r.id}/switch-off`).expect(200);
      await get(r.token, '/auth/me').expect(401);
      await get(r.token, '/shop/basics').expect(401);
      await login(no).expect(403); // only after the right password
      await login(no, 'wrong-password').expect(401);
      await post(a.adminToken, `/auth/users/${r.id}/switch-on`).expect(200);
      await login(no).expect(201);
      expect((await member(a.adminToken, r.id)).switchedOff).toBe(false);
    });

    it("another shop's account is a 404 for every action", async () => {
      const r = await add(b, { role: 'rider', phone: phone() });
      const t = a.adminToken;
      await patch(t, `/auth/users/${r.id}`, { name: 'X' }).expect(404);
      for (const act of ['switch-off', 'switch-on', 'sign-out']) {
        await post(t, `/auth/users/${r.id}/${act}`).expect(404);
      }
      for (const act of ['invite', 'reset-password']) {
        await post(t, `/auth/users/${r.id}/${act}`, {
          delivery: 'link',
        }).expect(404);
      }
      expect((await team(t)).some((m) => m.id === r.id)).toBe(false);
    });
  });
});
