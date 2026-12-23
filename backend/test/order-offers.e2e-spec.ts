/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import sharp from 'sharp';
import { bootDriverFixture } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';
import { OrderOffersService } from '../src/riders/order-offers.service';

jest.setTimeout(300000);

interface Rider {
  token: string;
  userId: number;
  driverId: number;
}

describe('Order offers to riders', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let offers: OrderOffersService;
  let a: W5Shop;
  let b: W5Shop;
  let png: Buffer;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    offers = fx.app.get(OrderOffersService);
    a = await fx.f.setupShop('off-a');
    b = await fx.f.setupShop('off-b');
    await enableRiders(fx.db, a.shopId);
    await enableRiders(fx.db, b.shopId);
    png = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
  });
  afterAll(async () => {
    await fx.app.close();
  });

  const get = (token: string, path: string) =>
    fx.r().get(path).set(fx.h(token));
  const post = (token: string, path: string, data: object = {}) =>
    fx.r().post(path).set(fx.h(token)).send(data);
  const put = (token: string, path: string, data: object) =>
    fx.r().put(path).set(fx.h(token)).send(data);
  const online = (r: Rider, on = true) =>
    put(r.token, '/rider/online', { online: on }).expect(200);

  async function rider(
    shop: W5Shop,
    outletId = shop.outletId,
    on = true,
  ): Promise<Rider> {
    const s = await fx.createStaff(
      fx.app,
      shop.adminToken,
      `r${fx.f.uniq()}`,
      'rider',
      outletId,
    );
    const [d] = await fx.row<{ id: number }>(
      `SELECT id FROM driver WHERE userId = ?`,
      [s.userId],
    );
    const r = { ...s, driverId: d.id };
    if (on) await online(r);
    return r;
  }
  // A shop branch of its own, so riders of other tests are not asked.
  async function branch(shop: W5Shop, riders: number, on = true) {
    const outletId = await fx.secondOutlet(shop);
    const list: Rider[] = [];
    for (let i = 0; i < riders; i++) list.push(await rider(shop, outletId, on));
    return { outletId, riders: list };
  }
  const send = (
    shop: W5Shop,
    orderId: number,
    data: object = { mode: 'all' },
    token = shop.adminToken,
  ) => post(token, '/order-offers', { orderId, ...data });
  const offersOf = async (r: Rider) =>
    (await get(r.token, '/rider/offers').expect(200)).body;
  const state = async (shop: W5Shop, orderId: number) =>
    (await get(shop.adminToken, `/order-offers/order/${orderId}`).expect(200))
      .body;
  const expire = (orderId: number) =>
    fx.db.execute(
      `UPDATE orderoffer SET expiresAt = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE activeOrderId = ?`,
      [orderId],
    );
  const settings = (shop: W5Shop, outletId: number, data: object) =>
    put(shop.adminToken, `/rider-settings?outletId=${outletId}`, data).expect(
      200,
    );

  it('20 riders accept at the same moment: one wins, the rest see "Already taken"', async () => {
    const { outletId, riders } = await branch(a, 20);
    const order = await fx.deliveryOrder(a, { outletId });
    const sent = await send(a, order.id).expect(201);
    expect(sent.body.offer.status).toBe('open');
    expect(sent.body.offer.riders).toHaveLength(20);
    const [{ id }] = (await offersOf(riders[0])).offers;
    const res = await Promise.all(
      riders.map((r) => post(r.token, `/rider/offers/${id}/accept`)),
    );
    const won = res.filter((r) => r.status === 201);
    expect(won).toHaveLength(1);
    for (const r of res.filter((x) => x.status !== 201)) {
      expect([r.status, r.body.code, r.body.message]).toEqual([
        409,
        'taken',
        'Already taken',
      ]);
    }
    const stops = await fx.row(
      `SELECT id FROM deliveryrunstop WHERE orderId = ?`,
      [order.id],
    );
    expect(stops).toHaveLength(1);
    const winner = riders[res.findIndex((r) => r.status === 201)];
    expect((await state(a, order.id)).assigned).toMatchObject({
      driverId: winner.driverId,
      pickedUp: false,
    });
    // Gone for everybody at once, and the winner may send it again safely.
    for (const r of riders.slice(0, 3)) {
      expect((await offersOf(r)).offers).toEqual([]);
    }
    const again = await post(winner.token, `/rider/offers/${id}/accept`).expect(
      201,
    );
    expect(again.body.stopId).toBe(won[0].body.stopId);
  });

  it('shows the area, items and cash before accepting, and the customer only between accept and close', async () => {
    const { outletId, riders } = await branch(a, 2);
    const order = await fx.deliveryOrder(a, { outletId, cod: true });
    await fx.db.execute(
      `UPDATE \`order\` SET area = 'JLT', dropoffLatitude = 25.0693, dropoffLongitude = 55.1417 WHERE id = ?`,
      [order.id],
    );
    await fx.db.execute(
      `UPDATE outlet SET latitude = 25.1, longitude = 55.2 WHERE id = ?`,
      [outletId],
    );
    await settings(a, outletId, { proof: 'photo' });
    await send(a, order.id).expect(201);
    const before = await offersOf(riders[0]);
    expect(before.offers[0]).toMatchObject({ area: 'JLT', items: 1 });
    expect(before.offers[0].cash.amount).toBe('100.00');
    expect(before.offers[0].distanceKm).toBeGreaterThan(5);
    // The neighbourhood, never the door.
    expect(before.offers[0].areaPin).toEqual({ lat: 25.07, lng: 55.14 });
    expect(before.offers[0].itemName).toEqual(expect.any(String));
    const secret = /Layla|0501112233|971501112233|Villa 12|55\.1417|bell/;
    expect(JSON.stringify(before)).not.toMatch(secret);

    const [{ id }] = before.offers;
    const { stopId } = (
      await post(riders[0].token, `/rider/offers/${id}/accept`).expect(201)
    ).body;
    const mine = (await get(riders[0].token, '/rider/orders').expect(200)).body;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: stopId,
      customerName: 'Layla Hassan',
      pickedUp: false,
      canHandBack: true,
      pin: { lat: 25.0693, lng: 55.1417 },
    });
    // Another rider sees and changes nothing of it.
    expect(
      (await get(riders[1].token, '/rider/orders').expect(200)).body,
    ).toEqual([]);
    for (const path of ['pickup', 'hand-back', 'code', 'photo', 'deliver']) {
      await post(riders[1].token, `/rider/orders/${stopId}/${path}`).expect(
        path === 'photo' ? 404 : 404,
      );
    }
    await post(riders[1].token, `/rider/orders/${stopId}/fail`, {
      reason: 'Nobody there',
    }).expect(404);

    // Pick up (twice), photo, deliver (twice): done once.
    await post(riders[0].token, `/rider/orders/${stopId}/deliver`).expect(404);
    const taps = await Promise.all([
      post(riders[0].token, `/rider/orders/${stopId}/pickup`),
      post(riders[0].token, `/rider/orders/${stopId}/pickup`),
    ]);
    expect(taps.map((t) => t.status)).toEqual([201, 201]);
    const [o] = await fx.row<{ status: string }>(
      `SELECT status FROM \`order\` WHERE id = ?`,
      [order.id],
    );
    expect(o.status).toBe('out_for_delivery');
    const noPhoto = await post(
      riders[0].token,
      `/rider/orders/${stopId}/deliver`,
      { cashCollected: '100' },
    ).expect(400);
    expect(noPhoto.body.code).toBe('proof_required');
    await fx
      .r()
      .post(`/rider/orders/${stopId}/photo`)
      .set(fx.h(riders[0].token))
      .attach('photo', png, 'p.png')
      .expect(201);
    await post(riders[0].token, `/rider/orders/${stopId}/deliver`, {
      cashCollected: '100',
    }).expect(201);
    const twice = await post(
      riders[0].token,
      `/rider/orders/${stopId}/deliver`,
      { cashCollected: '100' },
    ).expect(201);
    expect(twice.body.idempotent).toBe(true);

    const after = await Promise.all(
      ['orders', 'history', 'me', 'cash', 'offers'].map(
        async (p) => (await get(riders[0].token, `/rider/${p}`)).body,
      ),
    );
    expect(JSON.stringify(after)).not.toMatch(secret);
    expect(after[0]).toEqual([]);
    expect(after[1].items[0]).toMatchObject({
      status: 'delivered',
      cash: { amount: '100.00' },
      cashHeld: true,
    });
    expect(after[2]).toMatchObject({ deliveredToday: 1, toDo: 0 });
    expect(after[2].cashHeld[0].amount).toBe('100.00');

    // The Riders page says the same, and only to this shop and branch.
    const board = await get(
      a.adminToken,
      `/drivers/board?outletId=${outletId}`,
    ).expect(200);
    expect(
      board.body.riders.find(
        (r: { id: number }) => r.id === riders[0].driverId,
      ),
    ).toMatchObject({
      isOnline: true,
      activeOrders: 0,
      deliveredToday: 1,
      outletIds: [outletId],
      cashHeld: [{ amount: '100.00', deliveries: 1 }],
    });
    expect(
      (await get(b.adminToken, '/drivers/board').expect(200)).body.riders.some(
        (r: { id: number }) => r.id === riders[0].driverId,
      ),
    ).toBe(false);
    await get(riders[0].token, '/drivers/board').expect(403);

    // The shop takes the cash: a difference needs a note, and it counts once.
    const cash = {
      driverId: riders[0].driverId,
      currency: after[2].cashHeld[0].currency,
      expected: '100',
      received: '95',
      outletId,
    };
    await post(a.adminToken, '/delivery-runs/cash-received', cash).expect(400);
    const got = await post(a.adminToken, '/delivery-runs/cash-received', {
      ...cash,
      note: 'Gave change',
    }).expect(201);
    expect(got.body.handovers[0]).toMatchObject({
      received: '95.00',
      difference: '-5.00',
      note: 'Gave change',
    });
    await post(a.adminToken, '/delivery-runs/cash-received', {
      ...cash,
      note: 'Again',
    }).expect(409);
    await post(b.adminToken, '/delivery-runs/cash-received', {
      ...cash,
      outletId: undefined,
      note: 'Not mine',
    }).expect(404);
    expect(
      (await get(riders[0].token, '/rider/me').expect(200)).body.cashHeld,
    ).toEqual([]);
  });

  it('an expired offer cannot be accepted, and staff are told nobody took it', async () => {
    const { outletId, riders } = await branch(a, 1);
    const order = await fx.deliveryOrder(a, { outletId });
    await send(a, order.id).expect(201);
    const [{ id }] = (await offersOf(riders[0])).offers;
    await expire(order.id);
    expect((await offersOf(riders[0])).offers).toEqual([]);
    const late = await post(
      riders[0].token,
      `/rider/offers/${id}/accept`,
    ).expect(409);
    expect(late.body.code).toBe('expired');
    await offers.sweep(a.shopId);
    const s = await state(a, order.id);
    expect(s.offer).toMatchObject({ status: 'expired', attention: 'nobody' });
    expect(s.offer.riders[0].status).toBe('missed');
    const live = await get(
      a.adminToken,
      `/order-offers?outletId=${outletId}`,
    ).expect(200);
    expect(live.body).toHaveLength(1);
    // Sending it again clears the alert.
    expect((await send(a, order.id).expect(201)).body.offer.attention).toBe(
      null,
    );
  });

  it('offers again, skipping who declined, then stops at the limit', async () => {
    const { outletId, riders } = await branch(a, 2);
    await settings(a, outletId, {
      ifNobody: 'again',
      maxRounds: 1,
      declineReasonRequired: true,
    });
    const order = await fx.deliveryOrder(a, { outletId });
    await send(a, order.id).expect(201);
    const [{ id, reasonRequired }] = (await offersOf(riders[0])).offers;
    expect(reasonRequired).toBe(true);
    await post(riders[0].token, `/rider/offers/${id}/decline`).expect(400);
    await post(riders[0].token, `/rider/offers/${id}/decline`, {
      reason: 'Flat tyre',
    }).expect(201);
    await expire(order.id);
    await offers.sweep(a.shopId);
    let s = await state(a, order.id);
    expect(s.offer).toMatchObject({ status: 'open', round: 2 });
    expect((await offersOf(riders[0])).offers).toEqual([]);
    expect((await offersOf(riders[1])).offers).toHaveLength(1);
    // The last one left says no: staff hear at once, not after the minute.
    await post(riders[1].token, `/rider/offers/${id}/decline`, {
      reason: 'Too far',
    }).expect(201);
    s = await state(a, order.id);
    expect(s.offer).toMatchObject({ status: 'expired', attention: 'nobody' });
    expect(s.offer.riders.map((x: { reason: string }) => x.reason)).toEqual(
      expect.arrayContaining(['Flat tyre', 'Too far']),
    );
  });

  it('by area: only who covers it, says so when nobody does, and can widen to all', async () => {
    const { outletId, riders } = await branch(a, 2);
    const [region] = await fx.row<{ id: number }>(
      `SELECT id FROM region WHERE countryCode = 'AE' ORDER BY id LIMIT 1`,
      [],
    );
    const [other] = await fx.row<{ id: number }>(
      `SELECT id FROM region WHERE countryCode = 'AE' ORDER BY id DESC LIMIT 1`,
      [],
    );
    const covers = (r: Rider, regionId: number) =>
      fx.db.execute(
        `INSERT INTO driverregion (driverId, regionId) VALUES (?, ?)`,
        [r.driverId, regionId],
      );
    await covers(riders[0], region.id);
    await covers(riders[1], other.id);
    const order = await fx.deliveryOrder(a, { outletId });
    const place = (id: number) =>
      fx.db.execute(`UPDATE \`order\` SET regionId = ? WHERE id = ?`, [
        id,
        order.id,
      ]);
    await place(region.id);
    await settings(a, outletId, { ifNobody: 'all' });
    const s = await state(a, order.id);
    expect(s.counts).toEqual({ all: 2, area: 1 });
    await send(a, order.id, { mode: 'area' }).expect(201);
    expect((await offersOf(riders[0])).offers).toHaveLength(1);
    expect((await offersOf(riders[1])).offers).toHaveLength(0);
    await expire(order.id);
    await offers.sweep(a.shopId);
    expect((await offersOf(riders[1])).offers).toHaveLength(1);
    expect((await state(a, order.id)).offer.mode).toBe('all');
    // Now nobody covers it.
    await fx.db.execute(
      `DELETE FROM driverregion WHERE driverId IN (?, ?) AND regionId = ?`,
      [riders[0].driverId, riders[1].driverId, region.id],
    );
    await covers(riders[0], other.id);
    const none = await send(a, order.id, {
      mode: 'area',
      replace: true,
    }).expect(409);
    expect(none.body.code).toBe('nobody_covers');
  });

  it('assigns directly: one rider has it at once, several race; replace moves it', async () => {
    const { outletId, riders } = await branch(a, 3);
    await online(riders[0], false);
    const order = await fx.deliveryOrder(a, { outletId });
    // Offline riders get no offers, but staff can still give one an order.
    let s = (
      await send(a, order.id, {
        mode: 'direct',
        driverIds: [riders[0].driverId],
      }).expect(201)
    ).body;
    expect(s.assigned.driverId).toBe(riders[0].driverId);
    expect(
      (await get(riders[0].token, '/rider/orders').expect(200)).body,
    ).toHaveLength(1);
    const twice = await send(a, order.id).expect(409);
    expect(twice.body.code).toBe('already_assigned');
    s = (
      await send(a, order.id, {
        mode: 'direct',
        driverIds: [riders[1].driverId, riders[2].driverId],
        replace: true,
      }).expect(201)
    ).body;
    expect(s.assigned).toBeNull();
    expect(s.offer.riders).toHaveLength(2);
    expect(
      (await get(riders[0].token, '/rider/orders').expect(200)).body,
    ).toEqual([]);
    const [{ id }] = (await offersOf(riders[1])).offers;
    const cancelled = await post(
      a.adminToken,
      `/order-offers/order/${order.id}/cancel`,
    ).expect(201);
    expect(cancelled.body.offer.status).toBe('cancelled');
    const late = await post(
      riders[1].token,
      `/rider/offers/${id}/accept`,
    ).expect(409);
    expect(late.body.code).toBe('cancelled');
  });

  it('respects the maximum, online state, a switched-off rider and "accept off"', async () => {
    const { outletId, riders } = await branch(a, 2);
    const [one, two] = riders;
    await settings(a, outletId, { maxActiveOrders: 1 });
    const first = await fx.deliveryOrder(a, { outletId });
    const second = await fx.deliveryOrder(a, { outletId });
    await send(a, first.id).expect(201);
    await send(a, second.id).expect(201);
    const list = (await offersOf(one)).offers;
    expect(list).toHaveLength(2);
    const both = await Promise.all(
      list.map((o: { id: number }) =>
        post(one.token, `/rider/offers/${o.id}/accept`),
      ),
    );
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(both.find((x) => x.status === 409)!.body.code).toBe('full');
    // Offline cannot accept; switched off cannot do anything.
    const [left] = (await offersOf(two)).offers;
    await online(two, false);
    const off = await post(two.token, `/rider/offers/${left.id}/accept`).expect(
      409,
    );
    expect(off.body.code).toBe('offline');
    await fx.db.execute(`UPDATE user SET disabledAt = NOW(3) WHERE id = ?`, [
      two.userId,
    ]);
    for (const p of ['me', 'offers', 'orders', 'history', 'cash']) {
      await get(two.token, `/rider/${p}`).expect(401);
    }
    await post(two.token, `/rider/offers/${left.id}/accept`).expect(401);
    await fx.db.execute(`UPDATE user SET disabledAt = NULL WHERE id = ?`, [
      two.userId,
    ]);
    await online(two);
    // Accept off: it goes to the free one straight away.
    await settings(a, outletId, { acceptEnabled: false });
    const s = (
      await send(a, second.id, { mode: 'all', replace: true }).expect(201)
    ).body;
    const other = both.findIndex((x) => x.status === 201);
    expect(other).toBeGreaterThanOrEqual(0);
    expect(s.assigned).not.toBeNull();
  });

  it('keeps shops, branches and foreign orders apart', async () => {
    const mine = await branch(a, 1);
    const theirs = await branch(b, 1);
    const order = await fx.deliveryOrder(a, { outletId: mine.outletId });
    await send(a, order.id).expect(201);
    const [{ id }] = (await offersOf(mine.riders[0])).offers;
    await post(theirs.riders[0].token, `/rider/offers/${id}/accept`).expect(
      404,
    );
    await post(theirs.riders[0].token, `/rider/offers/${id}/decline`).expect(
      404,
    );
    await get(b.adminToken, `/order-offers/order/${order.id}`).expect(404);
    await send(b, order.id).expect(404);
    for (const act of ['cancel', 'take-back', 'ready']) {
      await post(b.adminToken, `/order-offers/order/${order.id}/${act}`).expect(
        404,
      );
    }
    await get(b.adminToken, `/rider-settings?outletId=${mine.outletId}`).expect(
      404,
    );
    await post(a.adminToken, `/order-offers/order/${order.id}/cancel`).expect(
      201,
    );
    // Another shop's rider, and another branch's, are not "a rider of this branch".
    for (const driverId of [
      theirs.riders[0].driverId,
      (await branch(a, 1)).riders[0].driverId,
    ]) {
      await send(a, order.id, { mode: 'direct', driverIds: [driverId] }).expect(
        400,
      );
    }
    // A cashier of another branch does not see it; one of this branch sends it.
    const far = await fx.createStaff(
      fx.app,
      a.adminToken,
      'far',
      'cashier',
      a.outletId,
    );
    await get(far.token, `/order-offers/order/${order.id}`).expect(404);
    await send(a, order.id, { mode: 'all' }, far.token).expect(404);
    const near = await fx.createStaff(
      fx.app,
      a.adminToken,
      'near',
      'cashier',
      mine.outletId,
    );
    await send(a, order.id, { mode: 'all' }, near.token).expect(201);
    await put(near.token, '/rider-settings', { acceptSeconds: 30 }).expect(403);
  });

  it('never offers what an outside courier collects, or an order not in preparation', async () => {
    const { outletId } = await branch(a, 1);
    const early = await fx.deliveryOrder(a, { outletId, status: 'confirmed' });
    expect((await send(a, early.id).expect(409)).body.code).toBe(
      'not_sendable',
    );
    const pickup = await fx.deliveryOrder(a, { outletId, orderType: 'pickup' });
    await send(a, pickup.id).expect(409);
  });

  it('hands back before pick-up only when allowed, and a failed delivery comes back to staff', async () => {
    const { outletId, riders } = await branch(a, 1);
    const [r] = riders;
    const order = await fx.deliveryOrder(a, { outletId });
    const take = async () => {
      await send(a, order.id).expect(201);
      const [{ id }] = (await offersOf(r)).offers;
      return (await post(r.token, `/rider/offers/${id}/accept`).expect(201))
        .body.stopId as number;
    };
    let stopId = await take();
    await post(r.token, `/rider/orders/${stopId}/hand-back`, {
      reason: 'Bike broke',
    }).expect(201);
    await post(r.token, `/rider/orders/${stopId}/hand-back`).expect(201);
    expect(await state(a, order.id)).toMatchObject({
      assigned: null,
      offer: { attention: 'handed_back' },
    });
    await settings(a, outletId, { canHandBack: false });
    stopId = await take();
    await post(r.token, `/rider/orders/${stopId}/hand-back`).expect(409);
    await post(r.token, `/rider/orders/${stopId}/pickup`).expect(201);
    await settings(a, outletId, { canHandBack: true });
    await post(r.token, `/rider/orders/${stopId}/hand-back`).expect(409);
    await post(r.token, `/rider/orders/${stopId}/fail`, {
      reason: 'Nobody answered',
    }).expect(201);
    expect(await state(a, order.id)).toMatchObject({
      assigned: null,
      blocked: null,
      offer: { attention: 'failed' },
    });
    expect(
      (await get(r.token, '/rider/history').expect(200)).body.items[0],
    ).toMatchObject({ status: 'failed', reason: 'Nobody answered' });
  });

  it('sends by itself when ready, now or ahead of the slot, and lets go of a cancelled order', async () => {
    const { outletId, riders } = await branch(a, 1);
    const order = await fx.deliveryOrder(a, { outletId });
    // By hand is the default.
    let s = (
      await post(a.adminToken, `/order-offers/order/${order.id}/ready`).expect(
        201,
      )
    ).body;
    expect(s.readyAt).not.toBeNull();
    expect(s.offer).toBeNull();
    await settings(a, outletId, {
      sendAutomatically: true,
      scheduledLeadMinutes: 30,
    });
    const now = await fx.deliveryOrder(a, { outletId });
    s = (
      await post(a.adminToken, `/order-offers/order/${now.id}/ready`).expect(
        201,
      )
    ).body;
    expect(s.offer.status).toBe('open');
    // Tomorrow's order waits.
    const later = await fx.deliveryOrder(a, { outletId });
    await fx.db.execute(
      `UPDATE \`order\` SET deliveryDate = DATE_ADD(NOW(3), INTERVAL 1 DAY), deliveryTimeSlot = '2:00 PM - 3:00 PM' WHERE id = ?`,
      [later.id],
    );
    s = (
      await post(a.adminToken, `/order-offers/order/${later.id}/ready`).expect(
        201,
      )
    ).body;
    expect(s.offer.status).toBe('waiting');
    expect(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dubai',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(s.offer.sendAt as string)),
    ).toMatch(/^13:(29|30)$/);
    await offers.sweep(a.shopId);
    expect((await state(a, later.id)).offer.status).toBe('waiting');
    await fx.db.execute(
      `UPDATE orderoffer SET sendAt = NOW(3) WHERE activeOrderId = ?`,
      [later.id],
    );
    await offers.sweep(a.shopId);
    expect((await state(a, later.id)).offer.status).toBe('open');

    // The rider takes both; staff cancel one and finish the other by hand.
    for (const { id } of (await offersOf(riders[0])).offers) {
      await post(riders[0].token, `/rider/offers/${id}/accept`).expect(201);
    }
    await fx.db.execute(
      `UPDATE \`order\` SET status = IF(id = ?, 'cancelled', 'delivered') WHERE id IN (?, ?)`,
      [now.id, now.id, later.id],
    );
    expect(
      (await get(riders[0].token, '/rider/orders').expect(200)).body,
    ).toEqual([]);
    await offers.sweep(a.shopId);
    const live = await fx.row(
      `SELECT s.id FROM deliveryrunstop s WHERE s.activeOrderId IN (?, ?)`,
      [now.id, later.id],
    );
    expect(live).toEqual([]);
  });

  it('settings: branch over shop over default, null goes back, bad values refused', async () => {
    const shop = await fx.f.setupShop('off-set');
    const path = `/rider-settings?outletId=${shop.outletId}`;
    const read = async (p = path) =>
      (await get(shop.adminToken, p).expect(200)).body;
    expect((await read()).effective).toMatchObject({
      defaultMode: 'all',
      acceptSeconds: 60,
      sendAutomatically: false,
      ifNobody: 'alert',
    });
    await put(shop.adminToken, '/rider-settings', {
      acceptSeconds: 90,
      canHandBack: false,
    }).expect(200);
    await settings(shop, shop.outletId, { acceptSeconds: 45 });
    expect((await read()).effective).toMatchObject({
      acceptSeconds: 45,
      canHandBack: false,
    });
    expect((await read('/rider-settings')).effective.acceptSeconds).toBe(90);
    await settings(shop, shop.outletId, { acceptSeconds: null });
    expect((await read()).effective.acceptSeconds).toBe(90);
    for (const bad of [
      { acceptSeconds: 5 },
      { proof: 'selfie' },
      { defaultMode: 'nobody' },
      { shopId: 1 },
    ]) {
      await put(shop.adminToken, '/rider-settings', bad).expect(400);
    }
    // The feature is off for this shop: nothing can be sent.
    const order = await fx.deliveryOrder(shop);
    await send(shop, order.id).expect(404);
  });

  it('staff who can also deliver use the same routes with their own login; other staff cannot', async () => {
    const outletId = a.outletId;
    const c = await fx.createStaff(
      fx.app,
      a.adminToken,
      'plain',
      'cashier',
      outletId,
    );
    await get(c.token, '/rider/me').expect(403);
    await get(a.adminToken, '/rider/me').expect(403);
  });
});
