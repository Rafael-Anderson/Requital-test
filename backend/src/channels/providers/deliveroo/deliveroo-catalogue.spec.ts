import sharp from 'sharp';
import {
  catalogueCountry,
  itemDescription,
  itemName,
  taxRateFor,
  validBarcode,
} from './deliveroo-catalogue-format';
import {
  explainErrors,
  explainWarnings,
  parseValidationErrors,
  type SentItem,
} from './deliveroo-catalogue-problems';
import {
  coverJpeg,
  logoCoverJpeg,
  productJpeg,
} from './deliveroo-images.service';

// Word for word what the sandbox answered on 2026-12-22.
const REAL =
  'catalogue: (hero_image: (url: cannot be blank.); id: must only contain alphanumeric characters, spaces and underscores; items: (0: (tax_rate: cannot be blank.)))';

const sent: SentItem[] = [
  {
    id: 'rq-1',
    productId: 1,
    name: 'Red roses',
    image: 'https://api.x/1.jpg',
    barcode: '6291041500213',
  },
  {
    id: 'rq-2-7',
    productId: 2,
    name: 'Vase - Large',
    image: null,
    barcode: null,
  },
];

describe('Deliveroo catalogue format', () => {
  it('sends a rate exactly as Deliveroo lists it for the country, and never guesses one', () => {
    expect(taxRateFor('AE', '5.00')).toEqual({ ok: true, value: '5.0' });
    expect(taxRateFor('AE', '0.00')).toEqual({ ok: true, value: '0.0' });
    expect(taxRateFor('KW', 0)).toEqual({ ok: true, value: '0.0' });
    for (const bad of ['15.00', '5.04', '5.25', '4.99', '-5']) {
      const r = taxRateFor('AE', bad);
      expect(r.ok).toBe(false);
    }
    expect(taxRateFor('KW', '5.00')).toMatchObject({
      ok: false,
      reason: expect.stringContaining('only accepts 0% in Kuwait') as string,
    });
    expect(taxRateFor('AE', '15.00')).toMatchObject({
      reason: expect.stringContaining(
        'is 15%, but Deliveroo only accepts 0% or 5% in the UAE',
      ) as string,
    });
    for (const none of [null, undefined, 'x'])
      expect(taxRateFor('AE', none)).toMatchObject({
        reason: expect.stringContaining('no tax rate') as string,
      });
  });

  it('uses the shop country, else the one country of its currency', () => {
    expect(catalogueCountry('KW', 'AED')).toBe('KW');
    expect(catalogueCountry(null, 'AED')).toBe('AE');
    expect(catalogueCountry(null, 'EUR')).toBeNull();
  });

  it('keeps names within 2 to 120 characters without losing the option', () => {
    expect(itemName(' Red   roses ', null)).toBe('Red roses');
    expect(itemName('x', null)).toBeNull();
    const long = itemName('r'.repeat(300), 'Red / Large')!;
    expect([...long]).toHaveLength(120);
    expect(long.endsWith(' - Red / Large')).toBe(true);
    expect([...itemName('\u{1F339}'.repeat(200), null)!]).toHaveLength(120);
  });

  it('sends plain-text descriptions of at most 1500 characters', () => {
    expect(itemDescription('<p>Red &amp; <b>white</b></p>')).toBe(
      'Red & white',
    );
    expect(itemDescription('<p> </p>')).toBeNull();
    expect(itemDescription('a'.repeat(4000))).toHaveLength(1500);
  });

  it('sends only GS1 barcodes with a right check digit', () => {
    expect(validBarcode('6291041500213')).toBe('6291041500213');
    expect(validBarcode('629-1041 500213')).toBe('6291041500213');
    expect(validBarcode('96385074')).toBe('96385074');
    expect(validBarcode('036000291452')).toBe('036000291452');
    for (const bad of ['6291041500214', '123456789', 'abc', '', null])
      expect(validBarcode(bad)).toBeNull();
  });
});

describe('Deliveroo answers in plain language', () => {
  it('reads the real sandbox rejection', () => {
    expect(parseValidationErrors(REAL)).toEqual([
      { path: ['catalogue', 'hero_image', 'url'], message: 'cannot be blank' },
      {
        path: ['catalogue', 'id'],
        message:
          'must only contain alphanumeric characters, spaces and underscores',
      },
      {
        path: ['catalogue', 'items', '0', 'tax_rate'],
        message: 'cannot be blank',
      },
    ]);
    const p = explainErrors([REAL], sent);
    expect(p).toHaveLength(3);
    expect(p[0].message).toContain('The cover image is missing.');
    expect(p[2]).toEqual({
      productId: 1,
      name: 'Red roses',
      message:
        "The tax rate is missing. Check the product's tax class, then sync again.",
    });
  });

  it('names products from their position or id, and survives odd or cut-off text', () => {
    expect(
      explainErrors(
        [
          'catalogue: (items: (1: (name: the length must be between 2 and 120; price_info: (price: must be no less than 0.).).).)',
        ],
        sent,
      ).map((x) => [x.name, x.message]),
    ).toEqual([
      [
        'Vase - Large',
        'The name was not accepted: the length must be between 2 and 120. Edit the product name, then sync again.',
      ],
      [
        'Vase - Large',
        'The price was not accepted: must be no less than 0. Check the price, then sync again.',
      ],
    ]);
    expect(explainErrors(['could not find item_ids: rq-2-7'], sent)[0]).toEqual(
      {
        productId: 2,
        name: 'Vase - Large',
        message: 'Deliveroo said: could not find item_ids: Vase - Large.',
      },
    );
    expect(
      explainErrors(['invalid catalogue (code 7); try again'], sent),
    ).toEqual([
      {
        productId: null,
        name: null,
        message: 'Deliveroo said: invalid catalogue (code 7); try again.',
      },
    ]);
    for (let i = 0; i < REAL.length; i++)
      explainErrors([REAL.slice(0, i)], sent);
    for (const odd of ['', '(((', ')))', ';;', 'a:', 'a: (b', '('.repeat(5000)])
      expect(() => explainErrors([odd], sent)).not.toThrow();
  });

  it('names the product of a photo or barcode warning, in both documented spellings', () => {
    for (const type of ['url', 'image_download_warning'])
      expect(
        explainWarnings(
          [{ type, value: 'https://api.x/1.jpg', message: 'failed' }],
          sent,
          null,
        )[0].name,
      ).toBe('Red roses');
    expect(
      explainWarnings(
        [{ type: 'barcode_warning', value: '6291041500213', message: null }],
        sent,
        null,
      )[0],
    ).toMatchObject({ name: 'Red roses' });
    expect(
      explainWarnings(
        [{ type: 'url', value: 'https://api.x/c.jpg', message: null }],
        sent,
        'https://api.x/c.jpg',
      )[0].message,
    ).toContain('cover image');
  });
});

describe('Deliveroo images', () => {
  const img = (w: number, h: number, background: string) =>
    sharp({ create: { width: w, height: h, channels: 4, background } });
  const pixel = async (b: Buffer, left: number, top: number) => [
    ...(await sharp(b)
      .extract({ left, top, width: 1, height: 1 })
      .raw()
      .toBuffer()),
  ];

  it('turns a square WebP into a 1920x1080 JPEG with the whole photo on white', async () => {
    const out = await productJpeg(
      await img(600, 600, '#c00000').webp().toBuffer(),
    );
    expect(await sharp(out).metadata()).toMatchObject({
      format: 'jpeg',
      width: 1920,
      height: 1080,
    });
    expect((await pixel(out, 5, 540)).every((c) => c > 250)).toBe(true);
    const [r, g] = await pixel(out, 960, 5);
    expect(r).toBeGreaterThan(170);
    expect(g).toBeLessThan(30);
  });

  it('crops a cover to 16:9', async () => {
    const out = await coverJpeg(
      await img(2400, 2400, '#c00000').png().toBuffer(),
    );
    expect(await sharp(out).metadata()).toMatchObject({
      format: 'jpeg',
      width: 1920,
      height: 1080,
    });
    expect((await pixel(out, 2, 2))[1]).toBeLessThan(30);
  });

  it('puts a logo on a background it stands out on', async () => {
    const logo = async (color: string) =>
      img(400, 200, '#00000000')
        .composite([
          {
            input: await img(200, 100, color).png().toBuffer(),
            gravity: 'centre',
          },
        ])
        .png()
        .toBuffer();
    expect(
      await pixel(await logoCoverJpeg(await logo('#222222'), '#004400'), 2, 2),
    ).toEqual([255, 255, 255]);
    const onBrand = await pixel(
      await logoCoverJpeg(await logo('#ffffff'), '#004400'),
      2,
      2,
    );
    expect(onBrand[0]).toBeLessThan(10);
    expect(onBrand[1]).toBeGreaterThan(50);
    // A light logo on a light brand colour falls back to dark grey.
    expect(
      (
        await pixel(await logoCoverJpeg(await logo('#ffffff'), '#ffeeee'), 2, 2)
      )[0],
    ).toBeLessThan(60);
  });
});
