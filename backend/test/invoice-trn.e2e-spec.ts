import 'dotenv/config';
import { bootDriverFixture } from './helpers/driver-fixture';

jest.setTimeout(120000);

describe('The tax registration number', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  beforeAll(async () => {
    fx = await bootDriverFixture();
  });
  afterAll(async () => {
    await fx.app.close();
  });

  it('is saved as digits, printed on new invoices only, and never on a packing slip', async () => {
    const shop = await fx.f.setupShop('trn');
    const auth = fx.h(shop.adminToken);
    const print = async (type: string, orderId: number) => {
      const made = await fx
        .r()
        .post('/invoices')
        .set(auth)
        .send({ orderId, type })
        .expect(201);
      return (id = (made.body as { id: number }).id) =>
        fx
          .r()
          .get(`/invoices/${id}/pdf`)
          .set(auth)
          .expect(200)
          .then((r) => r.text);
    };
    const before = await print('INVOICE', (await fx.deliveryOrder(shop)).id);
    expect(await before()).not.toContain('TRN');
    expect(await before()).toContain('<p class="doc-title">Invoice</p>');

    await fx
      .r()
      .patch('/shop')
      .set(auth)
      .send({ trn: '100-2345-6789-0003' })
      .expect(200);
    const saved = await fx.r().get('/shop').set(auth).expect(200);
    expect((saved.body as { trn: string }).trn).toBe('100234567890003');

    const next = (await fx.deliveryOrder(shop)).id;
    const invoice = await print('INVOICE', next);
    expect(await invoice()).toContain('TRN: 100234567890003');
    expect(await invoice()).toContain('<p class="doc-title">Tax Invoice</p>');
    expect(await (await print('PACKING_SLIP', next))()).not.toContain('TRN');
    // A document already given to a customer keeps what it said.
    expect(await before()).not.toContain('TRN');
    expect(await before()).not.toContain('Tax Invoice');

    await fx.r().patch('/shop').set(auth).send({ trn: '' }).expect(200);
    expect(await invoice()).toContain('TRN: 100234567890003');
    expect(await invoice()).toContain('Tax Invoice');
    // One issued with a TRN before the title existed keeps its old title.
    await fx.db.execute(
      `UPDATE invoice SET snapshotJson = JSON_REMOVE(snapshotJson, '$.taxInvoice')
        WHERE shopId = ? AND orderId = ? AND type = 'INVOICE'`,
      [shop.shopId, next],
    );
    expect(await invoice()).toContain('TRN: 100234567890003');
    expect(await invoice()).toContain('<p class="doc-title">Invoice</p>');
    const cleared = await fx.r().get('/shop').set(auth).expect(200);
    expect((cleared.body as { trn: string | null }).trn).toBeNull();
  });
});
