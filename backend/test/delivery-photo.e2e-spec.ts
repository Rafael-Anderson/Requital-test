import 'dotenv/config';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { bootDriverFixture, body } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';
import { MetaWhatsAppProvider } from '../src/whatsapp/providers/meta-whatsapp.provider';
import { WhatsAppSettingsService } from '../src/whatsapp/whatsapp-settings.service';
import { CustomerAccountService } from '../src/customer-account/customer-account.service';
import * as whatsapp from '../src/common/whatsapp';

jest.setTimeout(300000);

// NOV-8: the driver's delivery photo, on the order for staff and (only when the
// shop turns it on) for the buyer: tracking page, photo link, email, WhatsApp.
interface OrderPhoto {
  photo: {
    runId: number;
    stopId: number;
    takenAt: string | null;
    driverName: string | null;
    stopStatus: string;
    hidden: boolean;
    shopSends: boolean;
    customerSees: boolean;
  } | null;
}

describe('delivery photo to the buyer (e2e)', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let a: W5Shop;
  let b: W5Shop;
  let png: Buffer;
  let sendMessage: jest.SpyInstance;
  let stub: jest.SpyInstance;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    a = await fx.f.setupShop('dphoto-a');
    b = await fx.f.setupShop('dphoto-b');
    png = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    sendMessage = jest
      .spyOn(fx.app.get(MetaWhatsAppProvider), 'sendMessage')
      .mockResolvedValue(undefined as never);
    stub = jest.spyOn(whatsapp, 'sendWhatsAppStub').mockReturnValue(undefined);
    await patchShop(a, { notifyEmail: true });
  });
  afterEach(() => {
    sendMessage.mockClear();
    stub.mockClear();
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await fx.app.close();
  });

  const patchShop = (shop: W5Shop, dto: Record<string, unknown>) =>
    fx.r().patch('/shop').set(fx.h(shop.adminToken)).send(dto).expect(200);

  async function delivered(shop: W5Shop, opts: { photo?: boolean } = {}) {
    const run = await fx.dispatchedRun(shop, { proofRequirement: 'none' });
    const orderId = run.orders[0].id;
    const stopId = run.stops[0].id;
    await fx.db.execute(
      `UPDATE \`order\` SET receiverName = 'Noor Receiver', receiverPhone = '0507776655' WHERE id = ?`,
      [orderId],
    );
    if (opts.photo !== false) {
      await fx
        .r()
        .post(`/driver-app/stops/${stopId}/photo`)
        .set('X-Driver-Token', run.token)
        .attach('photo', png, 'p.png')
        .expect(201);
    }
    await fx
      .r()
      .post(`/driver-app/stops/${stopId}/deliver`)
      .set('X-Driver-Token', run.token)
      .send({})
      .expect(201);
    const [row] = await fx.row<{ trackingToken: string }>(
      `SELECT trackingToken FROM \`order\` WHERE id = ?`,
      [orderId],
    );
    // The messages are sent after the response: let them settle.
    await new Promise((r) => setTimeout(r, 400));
    return { orderId, stopId, runId: run.run.id, token: row.trackingToken };
  }

  const publicPhoto = (token: string, slug: string) =>
    fx.r().get('/public/orders/delivery-photo').query({ token, shop: slug });
  const lookup = async (token: string, slug: string) =>
    body<{ hasDeliveryPhoto: boolean }>(
      await fx
        .r()
        .get('/public/orders/lookup')
        .query({ token, shop: slug })
        .expect(200),
    );
  const staffPhoto = (orderId: number, bearer: string) =>
    fx.r().get(`/delivery-runs/by-order/${orderId}/photo`).set(fx.h(bearer));
  const visibility = (orderId: number, bearer: string, hidden: unknown) =>
    fx
      .r()
      .put(`/delivery-runs/by-order/${orderId}/photo-visibility`)
      .set(fx.h(bearer))
      .send({ hidden });
  const emailJobs = async (orderId: number) =>
    fx.row<{ payload: unknown; idempotencyKey: string }>(
      `SELECT payload, idempotencyKey FROM job WHERE idempotencyKey = ?`,
      [`order:${orderId}:delivery-photo-email`],
    );
  const mail = (row: { payload: unknown }) =>
    (typeof row.payload === 'string'
      ? JSON.parse(row.payload)
      : row.payload) as {
      to: string;
      html: string;
      bodyText: string;
      sensitive?: boolean;
    };
  const expect404 = (res: Response) => {
    expect(res.status).toBe(404);
    return body<{ message: string }>(res).message;
  };

  describe('setting off (the default)', () => {
    it('sends nothing and the photo cannot be opened, while staff still see it on the order', async () => {
      const [shop] = await fx.row<{ sendDeliveryPhotoToCustomer: number }>(
        `SELECT sendDeliveryPhotoToCustomer FROM shop WHERE id = ?`,
        [a.shopId],
      );
      expect(Boolean(shop.sendDeliveryPhotoToCustomer)).toBe(false);
      const d = await delivered(a);
      expect(await emailJobs(d.orderId)).toHaveLength(0);
      expect(sendMessage).not.toHaveBeenCalled();
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(false);
      expect404(await publicPhoto(d.token, a.slug));
      const staff = body<OrderPhoto>(
        await staffPhoto(d.orderId, a.adminToken).expect(200),
      ).photo!;
      expect(staff).toMatchObject({
        runId: d.runId,
        stopId: d.stopId,
        stopStatus: 'delivered',
        hidden: false,
        shopSends: false,
        customerSees: false,
      });
      expect(staff.driverName).toMatch(/^Driver /);
      expect(staff.takenAt).not.toBeNull();
      expect(JSON.stringify(staff)).not.toContain('delivery-proof/');
    });
  });

  describe('setting on', () => {
    beforeAll(async () => {
      await patchShop(a, { sendDeliveryPhotoToCustomer: true });
    });

    it('shows the photo through the secure link and emails the buyer, never the receiver', async () => {
      const d = await delivered(a);
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(true);
      const res = await publicPhoto(d.token, a.slug).expect(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect((res.body as Buffer).subarray(0, 2).toString('hex')).toBe('ffd8');

      const jobs = await emailJobs(d.orderId);
      expect(jobs).toHaveLength(1);
      const m = mail(jobs[0]);
      expect(m.to).toBe('layla@example.com');
      expect(m.sensitive).toBe(true);
      expect(m.html).toContain('/api/public/orders/delivery-photo?token=');
      expect(m.html).toContain(`/orders/${d.token}`);
      expect(m.html).not.toContain('delivery-proof/');
      expect(m.html).not.toContain('/uploads/');
      const toReceiver = await fx.row(
        `SELECT id FROM job WHERE shopId = ? AND type = 'send_email' AND payload LIKE '%0507776655%' AND idempotencyKey NOT LIKE 'order:%'`,
        [a.shopId],
      );
      expect(toReceiver).toHaveLength(0);
      // WhatsApp is off for this shop.
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('another shop, another customer, a guess and a short code all get one 404', async () => {
      const d = await delivered(a);
      const other = await delivered(a, { photo: false });
      const messages = [
        expect404(await publicPhoto(d.token, b.slug)),
        // another customer's own valid link opens nothing of this order
        expect404(await publicPhoto(other.token, a.slug)),
        expect404(await publicPhoto('A'.repeat(32), a.slug)),
        expect404(await publicPhoto(String(d.orderId), a.slug)),
        expect404(await publicPhoto(`${d.token} `, a.slug)),
        expect404(
          await fx
            .r()
            .get('/public/orders/delivery-photo')
            .query({ token: d.token }),
        ),
        expect404(await fx.r().get('/public/orders/delivery-photo')),
        expect404(
          await fx
            .r()
            .get(
              `/public/orders/delivery-photo?token=${d.token}&token=${d.token}&shop=${a.slug}`,
            ),
        ),
      ];
      expect(new Set(messages).size).toBe(1);

      // An old 10-character code still finds the order, never the photo.
      const short = d.token.slice(0, 10);
      await fx.db.execute(
        `UPDATE \`order\` SET trackingToken = ? WHERE id = ?`,
        [short, d.orderId],
      );
      expect((await lookup(short, a.slug)).hasDeliveryPhoto).toBe(false);
      expect404(await publicPhoto(short, a.slug));
    });

    it('a delivery without a photo sends no message and shows nothing', async () => {
      const d = await delivered(a, { photo: false });
      expect(await emailJobs(d.orderId)).toHaveLength(0);
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(false);
      expect(
        body<OrderPhoto>(await staffPhoto(d.orderId, a.adminToken).expect(200))
          .photo,
      ).toBeNull();
    });

    it('staff hide it from the buyer on one order, and can show it again', async () => {
      const d = await delivered(a);
      const kept = await delivered(a);
      const hidden = body<OrderPhoto>(
        await visibility(d.orderId, a.adminToken, true).expect(200),
      ).photo!;
      expect(hidden).toMatchObject({ hidden: true, customerSees: false });
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(false);
      // The address in the email already sent is dead too.
      expect404(await publicPhoto(d.token, a.slug));
      await publicPhoto(kept.token, a.slug).expect(200); // only that one order
      // Staff keep it.
      await fx
        .r()
        .get(`/delivery-runs/${d.runId}/stops/${d.stopId}/proof-photo`)
        .set(fx.h(a.adminToken))
        .expect(200);
      await visibility(d.orderId, a.adminToken, true).expect(200); // repeat
      const audit = await fx.row(
        `SELECT id FROM auditlog WHERE shopId = ? AND entityId = ? AND action = 'order.delivery_photo_hidden'`,
        [a.shopId, d.orderId],
      );
      expect(audit).toHaveLength(1);
      await visibility(d.orderId, a.adminToken, false).expect(200);
      await publicPhoto(d.token, a.slug).expect(200);
      await visibility(d.orderId, a.adminToken, 'yes').expect(400);
    });

    it('turning the setting off closes links already sent', async () => {
      const d = await delivered(a);
      await patchShop(a, { sendDeliveryPhotoToCustomer: false });
      expect404(await publicPhoto(d.token, a.slug));
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(false);
      await patchShop(a, { sendDeliveryPhotoToCustomer: true });
      await publicPhoto(d.token, a.slug).expect(200);
    });

    it('anonymising the customer removes it everywhere', async () => {
      const d = await delivered(a);
      const customer = await fx.db.execute(
        `INSERT INTO customer (shopId, name, phone) VALUES (?, 'Layla', ?)`,
        [a.shopId, `0509${Date.now() % 1000000}`],
      );
      await fx.db.execute(`UPDATE \`order\` SET customerId = ? WHERE id = ?`, [
        customer.insertId,
        d.orderId,
      ]);
      await fx.app
        .get<{
          anonymiseCustomer(shopId: number, customerId: number): Promise<void>;
        }>(CustomerAccountService)
        .anonymiseCustomer(a.shopId, customer.insertId);
      expect404(await publicPhoto(d.token, a.slug));
      expect((await lookup(d.token, a.slug)).hasDeliveryPhoto).toBe(false);
      expect(
        body<OrderPhoto>(await staffPhoto(d.orderId, a.adminToken).expect(200))
          .photo,
      ).toBeNull();
    });

    it('an order that is no longer delivered shows nothing', async () => {
      const d = await delivered(a);
      await fx.db.execute(
        `UPDATE \`order\` SET status = 'returned' WHERE id = ?`,
        [d.orderId],
      );
      expect404(await publicPhoto(d.token, a.slug));
    });

    it('WhatsApp: the tracking link, to the buyer, only with the shop own credentials and customer messages on', async () => {
      await patchShop(a, { notifyCustomersWhatsapp: true });
      const creds = jest.spyOn(
        fx.app.get(WhatsAppSettingsService),
        'resolveCredentials',
      );
      creds.mockResolvedValue(null);
      await delivered(a);
      // No credentials: not sent, and never printed by the logging stand-in.
      const printed = () =>
        (stub.mock.calls as [string, string][]).filter((c) =>
          c[1].includes('delivery photo'),
        );
      expect(sendMessage).not.toHaveBeenCalled();
      expect(printed()).toHaveLength(0);

      creds.mockResolvedValue({ phoneNumberId: '1', accessToken: 'x' });
      const d = await delivered(a);
      const all = (
        sendMessage.mock.calls as [{ to: string; body: string }][]
      ).map((c) => c[0]);
      const sent = all.filter((m) => m.body.includes('delivery photo'));
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toContain('501112233');
      expect(sent[0].body).toContain(`/orders/${d.token}`);
      expect(all.some((m) => m.to.includes('507776655'))).toBe(false);

      sendMessage.mockClear();
      await patchShop(a, { notifyCustomersWhatsapp: false });
      await delivered(a);
      expect(sendMessage).not.toHaveBeenCalled();
      creds.mockRestore();
    });
  });

  describe('staff access', () => {
    it('another shop, another outlet, a viewer and no login cannot read or change it', async () => {
      const d = await delivered(a);
      expect404(await staffPhoto(d.orderId, b.adminToken));
      expect404(await visibility(d.orderId, b.adminToken, true));
      expect404(await staffPhoto(999999999, a.adminToken));
      const second = await fx.secondOutlet(a);
      const away = await fx.createStaff(
        fx.app,
        a.adminToken,
        'dphoto-away',
        'branch',
        second,
      );
      expect404(await staffPhoto(d.orderId, away.token));
      expect404(await visibility(d.orderId, away.token, true));
      const viewer = await fx.createStaff(
        fx.app,
        a.adminToken,
        'dphoto-view',
        'viewer',
      );
      await staffPhoto(d.orderId, viewer.token).expect(403);
      await fx
        .r()
        .get(`/delivery-runs/by-order/${d.orderId}/photo`)
        .expect(401);

      const home = await fx.createStaff(
        fx.app,
        a.adminToken,
        'dphoto-home',
        'branch',
        a.outletId,
      );
      await staffPhoto(d.orderId, home.token).expect(200);
      const [row] = await fx.row<{ deliveryPhotoHiddenAt: Date | null }>(
        `SELECT deliveryPhotoHiddenAt FROM \`order\` WHERE id = ?`,
        [d.orderId],
      );
      expect(row.deliveryPhotoHiddenAt).toBeNull();
    });

    it('hiding needs the permission to manage deliveries', async () => {
      const d = await delivered(a);
      const staff = await fx.createStaff(
        fx.app,
        a.adminToken,
        'dphoto-ro',
        'branch',
        a.outletId,
      );
      const role = body<{ id: number }>(
        await fx
          .r()
          .post('/shop/branch-roles')
          .set(fx.h(a.adminToken))
          .send({
            name: `photo-view-${fx.f.uniq()}`,
            permissions: ['deliveries.view'],
          })
          .expect(201),
      );
      await fx
        .r()
        .post('/shop/branch-roles/assignments')
        .set(fx.h(a.adminToken))
        .send({
          userId: staff.userId,
          outletId: a.outletId,
          branchRoleId: role.id,
        })
        .expect(201);
      await staffPhoto(d.orderId, staff.token).expect(200);
      await visibility(d.orderId, staff.token, true).expect(403);
    });
  });
});
