import { join } from 'path';
import { readFileSync } from 'fs';
import type { BrowserContextOptions } from '@playwright/test';
import { API_URL } from './urls';
import { api, seedShop, sessionFromResponse, type AdminSession, type SeedState } from './seed';
import { retryOn429 } from './retry-429';
import { seedBuying } from './buying-seed';
import { seedBooks } from './books-seed';
import { seedCompanies } from './company-seed';
import { FEATURE_KEY_LIST } from '../backend/src/features/feature-keys';

// A shop that is hard to fit on a phone: long names, six-figure amounts, a dozen orders
// in every state, one record behind every dynamic route and one login per role. Used by
// tests/phone-pages.spec.ts and by the screenshot review (PHONE_SHOTS).
//
// The staff roles, a rider and a platform admin need rows no public endpoint creates, so
// this writes to the test database directly. It refuses any host but the local one.
export type Role = 'admin' | 'manager' | 'branch' | 'order_manager' | 'viewer' | 'cashier' | 'rider';
export const ROLES: Role[] = ['admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier', 'rider'];
export type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>;

export interface PhoneSeed extends SeedState {
  shopId: number;
  logins: Record<Role | 'platform', StorageState>;
  ids: Record<string, string>;
}

const STAFF_PASSWORD = 'phone-check-lantern-77';
export const SHOPPER = { phone: '0501234515', password: STAFF_PASSWORD };
const LONG = 'Everlasting garden roses with eucalyptus in a hand painted ceramic vase, extra large';
const PEOPLE = ['Sheikha Fatima Al Mansoori Al Maktoum', 'Layla Hassan', 'Mohammed Abdulrahman Al Suwaidi', 'Omar Rashid', 'Alexandrina Featherstonehaugh', 'Noura S.'];
const PRODUCTS: [string, number][] = [
  [LONG, 125_499.5],
  ['Lotus in white vase', 205],
  ['Pink rose bouquet', 199],
  ['Gerbera with teddy bear', 199],
  ['Sunflower basket', 1_249.75],
];

// Every product photo in the seed is an address on our own API that does not exist (the admin
// only loads images from there); the tests answer it with this drawing.
export function flowerSvg(url: string): string {
  const petal = ['#F08FB0', '#E2574C', '#8E7CC3', '#F6B26B'][Number(/flower-(\d+)/.exec(url)?.[1] ?? 0) % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 80 80"><rect width="80" height="80" fill="#E6F2F2"/><path d="M40 42v30" stroke="#3E7C4F" stroke-width="4"/><g fill="${petal}"><circle cx="40" cy="22" r="11"/><circle cx="55" cy="33" r="11"/><circle cx="49" cy="49" r="11"/><circle cx="31" cy="49" r="11"/><circle cx="25" cy="33" r="11"/></g><circle cx="40" cy="37" r="8" fill="#F2C14E"/></svg>`;
}

function backendModule<T>(name: string): T {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(join(__dirname, '..', 'backend', 'node_modules', name)) as T;
}

export interface Db {
  query(sql: string, params?: unknown[]): Promise<[Record<string, unknown>[], unknown]>;
  end(): Promise<void>;
}

export async function localDb(): Promise<Db> {
  const env = readFileSync(join(__dirname, '..', 'backend', '.env'), 'utf8');
  const url = process.env.DATABASE_URL ?? /^DATABASE_URL="?([^"\n]+)/m.exec(env)?.[1] ?? '';
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('phone-seed only writes to a local database');
  return backendModule<{ createConnection(u: string): Promise<Db> }>('mysql2/promise').createConnection(url);
}

function stateOf(session: AdminSession): StorageState {
  return {
    cookies: session.cookie.split('; ').map((pair) => {
      const at = pair.indexOf('=');
      return { name: pair.slice(0, at), value: pair.slice(at + 1), domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' as const };
    }),
    origins: [],
  };
}

async function sessionFrom(path: string, body: unknown): Promise<AdminSession> {
  const res = await retryOn429(() => fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  if (!res.ok) throw new Error(`phone seed: ${path} -> ${res.status}: ${await res.text()}`);
  return sessionFromResponse(res);
}

export async function seedPhoneShop(): Promise<PhoneSeed> {
  const seed = await seedShop();
  const session = seed.session!;
  const call = <T = { id: number }>(path: string, method = 'GET', body?: unknown) =>
    api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, session);
  const db = await localDb();
  try {
    const [[row]] = await db.query('SELECT shopId FROM outlet WHERE id = ?', [seed.outletId]);
    const shopId = Number(row.shopId);
    for (const key of FEATURE_KEY_LIST)
      await db.query('INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE enabled = 1', [shopId, key]);

    // The branch bar, transfers and riders only show their full width with several outlets.
    await call(`/outlets/${seed.outletId}`, 'PATCH', { name: 'Jumeirah Beach Residence flagship', deliveryEnabled: true, latitude: 25.0772, longitude: 55.1393, deliveryRadiusKm: 60 });
    const second = await call('/outlets', 'POST', { name: 'Abu Dhabi Corniche pickup counter', active: true, pickupEnabled: true });
    await call(`/outlets/${seed.outletId}/delivery-zones`, 'POST', { name: 'Dubai Marina, JBR and Bluewaters Island', fee: 35.5, lat: 25.0772, lng: 55.1393, radiusKm: 12 });

    const products: number[] = [seed.simpleProduct.id, seed.variantProduct.id];
    for (const [i, [name, price]] of PRODUCTS.entries()) {
      const p = await call('/products', 'POST', {
        name, price, sku: `PHONE-LONG-REFERENCE-${seed.runId}-${i}`, status: 'Available', thumbnail: `${API_URL}/uploads/phone-flower-${i}.svg`,
        collectionIds: [seed.collectionId], trackInventory: true,
        description: '<p>Hand tied on the morning of delivery and sent in water. Recut the stems every second day and keep them out of direct sun.</p><ul><li>About 45 cm tall</li><li>Vase included</li></ul>',
      });
      products.push(p.id);
    }
    await call('/products/stock/bulk-adjust', 'PATCH', {
      outletId: seed.outletId,
      adjustments: products.slice(2).map((productId, i) => ({ productId, delta: [12_500, 6, 0, 40, 3][i] || 1 })),
    });

    // Orders in every state, the first ones still waiting.
    const flow = ['confirmed', 'preparing', 'out_for_delivery', 'delivered'];
    const orders: number[] = [];
    for (let i = 0; i < 12; i++) {
      const order = await call('/orders', 'POST', {
        outletId: seed.outletId, orderType: i % 3 ? 'delivery' : 'pickup',
        customerName: PEOPLE[i % PEOPLE.length], customerPhone: `05012345${10 + i}`, customerEmail: `a.rather.long.address.${i}@example-customer.com`,
        customerAddress: 'Villa 12, Street 4B, Al Wasl Road, near the community centre, Jumeirah 1',
        receiverMessage: i % 2 ? 'Happy birthday Mum. We are so proud of you and wish we could be there today. Love, all of us.' : undefined,
        deliveryNotes: i % 4 === 1 ? 'Please call before arriving, the gate code changes daily.' : undefined,
        // orders[2] and orders[5] are the ones the shopper opens: a slot reads wrong first in Arabic.
        ...(i === 2 || i === 5 ? { deliveryTimeSlot: '5:00 PM - 7:00 PM' } : {}),
        deliveryDate: i % 5 === 4 || i === 2 || i === 5 ? new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) : undefined,
        deliveryFee: 35.5,
        items: [{ productId: products[(i % 5) + 2], quantity: 1 }, ...(i % 2 ? [{ productId: products[0], quantity: 3 }] : [])],
      });
      orders.push(order.id);
      for (const status of flow.slice(0, i % 5)) await call(`/orders/${order.id}/status`, 'PATCH', { status });
    }

    // Order limits and a busy date, so the pages about them have something to fit.
    const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const none = { maxPerSlot: null, maxPerDay: null, leadMinutes: null, minOrderAmount: null };
    await call('/shop/fulfilment-limits', 'PUT', { delivery: { maxPerSlot: 5, maxPerDay: 8, leadMinutes: 180, minOrderAmount: 149.5 }, pickup: { ...none, maxPerSlot: 1200 } });
    await call('/shop/fulfilment-limits/days', 'PUT', {
      day: inDays(5), name: 'Valentine’s Day and the weekend after it',
      delivery: { openTime: '08:00', closeTime: '23:00', slotMinutes: 60, maxPerSlot: 1, maxPerDay: 12, orderBy: `${inDays(4)}T18:00`, minOrderAmount: 299, feeMode: 'extra', feeAmount: 25.5 },
      pickup: { closed: true },
    });
    await call('/shop/fulfilment-limits/days', 'PUT', { day: inDays(8), lastDay: inDays(10), name: 'Eid Al Fitr', delivery: { closed: true }, pickup: { closed: true } });
    await db.query("UPDATE `order` SET overLimit = 'paid_late' WHERE id IN (?, ?)", [orders[5], orders[1]]);

    for (const name of ['Anniversary and wedding flowers', 'Get well soon', 'Same day delivery bouquets under 200']) await call('/collections', 'POST', { name });
    await call('/shop/policy-pages/REFUND', 'PATCH', { content: '<h2>Refunds</h2><p>Tell us within 24 hours of delivery and send a photo. We replace the flowers or pay you back.</p>' });

    const supplier = await call('/suppliers', 'POST', { name: 'Royal Flora Holland Middle East Trading and Cold Storage LLC', paymentTerms: 'Net 30 days from invoice', leadTimeDays: 14, currency: 'AED' });
    const ingredient = await call('/shop/ingredients', 'POST', { name: 'Long stem Ecuadorian premium red roses 70 cm', unit: 'stem', costPerUnit: 4.255, trackInventory: true });
    const ribbon = await call('/shop/ingredients', 'POST', { name: 'Satin ribbon', unit: 'metre', costPerUnit: 1.1, trackInventory: true });
    const po = await call('/purchase-orders', 'POST', { supplierId: supplier.id, outletId: seed.outletId, notes: 'Deliver before 7 am to the cold room entrance.', lines: [{ ingredientId: ingredient.id, quantity: 25_000, unitCost: 4.255 }] });
    const bought = await seedBuying(call, { outletId: seed.outletId, supplierId: supplier.id, roseId: ingredient.id, ribbonId: ribbon.id });
    const draft = await call('/shop/draft-orders', 'POST', { outletId: seed.outletId, customerName: PEOPLE[0], customerPhone: '0501112233', items: [{ productId: products[2], quantity: 2 }, { customName: 'Hand written calligraphy card with gold leaf', price: 85, quantity: 1 }] });
    const payToken = await payLink(seed, session);
    const campaign = await call('/campaigns', 'POST', { name: 'Eid Al Adha preview for returning customers', subject: 'Something special for the ones who came back this year', bodyHtml: '<p>Hello</p>' });
    await call('/customer-segments', 'POST', { name: 'Ordered at least once in the last ninety days', rules: { field: 'orderCount', cmp: 'gte', value: 1 } });
    await call('/shop/discounts', 'POST', { code: `RAMADAN-KAREEM-${seed.runId.slice(-6)}`, type: 'PERCENTAGE', value: 15 });
    await call('/gift-cards', 'POST', { initialValue: 10_000 });
    const brand = await call('/brands', 'POST', { name: 'Maison des Fleurs de Provence et Fils' });
    await call(`/products/${products[2]}`, 'PATCH', { brandId: brand.id });
    const template = await call('/templates', 'POST', { title: 'Mother’s Day pre order page with two delivery dates', type: 'MANUAL' });
    const affiliate = await call('/affiliates', 'POST', { name: 'Desert Bloom Lifestyle Photography', mobile: '+971501112233' });
    await call('/affiliates/codes', 'POST', { affiliateId: affiliate.id, code: 'DESERTBLOOM-LIFESTYLE', commissionType: 'percentage', commissionValue: 12.5 });
    const driver = await call('/drivers', 'POST', { name: 'Abdul Rahman Muhammad Iqbal Siddiqui', phone: '0509998877', outletId: seed.outletId });
    const run = await call('/delivery-runs', 'POST', { outletId: seed.outletId, driverId: driver.id, orderIds: orders.filter((_, i) => i % 5 === 2 && i % 3).slice(0, 2) });
    const theme = await call('/themes', 'POST', { name: 'Summer collection preview theme', fromTemplate: 'atelier' });
    await api(`/public/${seed.subdomain}/abandoned-carts`, {
      method: 'POST',
      body: JSON.stringify({ outletId: seed.outletId, customerName: PEOPLE[2], customerPhone: '0505556677', cartItems: [{ productId: products[2], name: LONG, price: 125_499.5, quantity: 2, thumbnail: `${API_URL}/uploads/phone-flower-1.svg` }] }),
    });
    // The delivered order already has its unanswered survey.
    await db.query('UPDATE surveyresponse SET rating = 4, comment = ?, respondedAt = NOW(3) WHERE orderId = ? AND shopId = ?', ['Lovely flowers, though the vase had a small chip on the rim. The driver was very polite and called ahead.', orders[4], shopId]);
    await db.query('INSERT INTO newslettersubscriber (shopId, email, source, createdAt, confirmedAt) VALUES (?, ?, ?, NOW(3), NOW(3))', [shopId, 'a.very.long.newsletter.address@example-customer.com', 'footer']);
    const [[customer]] = await db.query('SELECT id FROM customer WHERE shopId = ? ORDER BY id LIMIT 1', [shopId]);

    const [[tracked]] = await db.query('SELECT trackingToken FROM `order` WHERE id = ?', [orders[2]]);
    const [[survey]] = await db.query('SELECT token FROM surveyresponse WHERE shopId = ? AND respondedAt IS NULL LIMIT 1', [shopId]);
    const [[longProduct]] = await db.query('SELECT slug FROM product WHERE id = ?', [products[2]]);
    const [[collection]] = await db.query('SELECT slug FROM collection WHERE id = ?', [seed.collectionId]);

    // A restaurant: tables with codes, a kiosk, a table that is booked and one that asks for the bill.
    const days = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, { open: '08:00', close: '23:00', closed: false }]));
    await db.query('UPDATE outlet SET businessHours = ? WHERE id = ?', [JSON.stringify(days), seed.outletId]);
    await call('/pos/settings', 'PUT', { mode: 'restaurant', serviceChargePercent: 10, guestOrders: 'ask', kioskOn: true, bookingOn: true });
    await call('/pos/plan', 'PUT', {
      outletId: seed.outletId,
      floors: [{ name: 'Terrace with the sea view', tables: [{ name: '1', seats: 4, shape: 'square', x: 0, y: 0, w: 3, h: 2 }, { name: 'Window 12', seats: 2, shape: 'round', x: 4, y: 0, w: 2, h: 2 }] }],
    });
    const codes = await call<{ tables: { url: string }[]; kiosk: string }>('/pos/codes', 'POST', { outletId: seed.outletId });
    const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;
    const guest = <T>(path: string, body?: unknown) => call<T>(`/public/${seed.subdomain}${path}`, body ? 'POST' : 'GET', body);
    await guest(`/table/call?token=${tokenOf(codes.tables[0].url)}`, { key: `phone-check-${seed.runId}`, kind: 'bill' });
    const booking = await guest<{ today: string }>('/booking');
    const tomorrow = new Date(Date.parse(booking.today) + 864e5).toISOString().slice(0, 10);
    const { times } = await guest<{ times: string[] }>(`/booking/times?outletId=${seed.outletId}&day=${tomorrow}&guests=2`);
    const booked = await guest<{ token: string }>('/booking', {
      key: `phone-check-${seed.runId}`, outletId: seed.outletId, startsAt: times[4], guests: 2, name: PEOPLE[0], phone: SHOPPER.phone, note: 'A birthday, a quiet table by the window if there is one, and a baby chair.',
    });

    // One login per role, taken from the invitation so no password login is spent.
    const logins = { admin: stateOf(session) } as Record<Role | 'platform', StorageState>;
    const tail = seed.runId.slice(-6);
    for (const [i, role] of ROLES.entries()) {
      if (role === 'admin') continue;
      const oneOutlet = role === 'branch' || role === 'cashier';
      const invited = await call<{ inviteLink: string }>('/auth/branch-users', 'POST', {
        name: PEOPLE[i % PEOPLE.length], role, phone: `05${10 + i}${tail}`,
        ...(role === 'rider' ? { outletIds: [seed.outletId] } : role === 'cashier' ? {} : { email: `${role}-${seed.runId}@example.com` }),
        ...(oneOutlet ? { outletId: seed.outletId } : {}),
        // Accepting an invitation is limited to five a minute, so one role signs in instead.
        ...(role === 'viewer' ? { password: STAFF_PASSWORD } : { delivery: 'link' }),
      });
      if (role === 'viewer') {
        logins.viewer = stateOf(await sessionFrom('/auth/login', { email: `${role}-${seed.runId}@example.com`, password: STAFF_PASSWORD }));
        continue;
      }
      const token = new URL(invited.inviteLink).searchParams.get('token');
      logins[role] = stateOf(await sessionFrom('/auth/accept-invite', { token, password: STAFF_PASSWORD }));
    }
    const bcrypt = backendModule<{ hash(p: string, r: number): Promise<string> }>('bcryptjs');
    // Registering would need a phone code (every feature is on), so the shopper who placed ids.order gets a password here.
    await db.query('UPDATE customer SET passwordHash = ?, registeredAt = NOW(3) WHERE shopId = ? AND phone = ?', [await bcrypt.hash(STAFF_PASSWORD, 4), shopId, SHOPPER.phone]);
    // A shop with gift options, a shopper with somebody saved, and two orders that are surprise gifts.
    await db.query('UPDATE shop SET giftOptionsEnabled = 1, occasionRemindersEnabled = 1 WHERE id = ?', [shopId]);
    await db.query(
      'UPDATE `order` SET isGift = 1, giftHidePrices = 1, giftHideSender = 1, receiverName = ?, receiverPhone = ? WHERE id IN (?, ?)',
      [PEOPLE[1], '+971 50 123 4567', orders[2], orders[5]],
    );
    const [saved] = await db.query(
      `INSERT INTO giftrecipient (customerId, shopId, name, phone, address, area, lastOrderId, createdAt, updatedAt)
       SELECT id, shopId, ?, '+971 50 123 4567', 'Villa 12, Street 4B, Al Wasl Road, near the community centre', 'Jumeirah 1', ?, NOW(3), NOW(3)
         FROM customer WHERE shopId = ? AND phone = ?`,
      [PEOPLE[1], orders[5], shopId, SHOPPER.phone],
    );
    await db.query("INSERT INTO giftoccasion (recipientId, shopId, name, month, day, remind, remindDaysBefore) VALUES (?, ?, 'Birthday of the youngest daughter', 9, 30, 1, 14)", [saved.insertId, shopId]);
    const sold = await seedCompanies(call, db, { shopId, subdomain: seed.subdomain, outletId: seed.outletId, productId: products[2], shopperPhone: SHOPPER.phone, key: seed.runId });
    const books = await seedBooks(call, { outletId: seed.outletId, orderIds: [Number(orders[4]), Number(orders[5])] });
    const email = `platform-${seed.runId}@example.com`;
    await db.query('INSERT INTO platformadmin (email, passwordHash, name, failedLoginAttempts, createdAt) VALUES (?, ?, ?, 0, NOW(3))', [email, await bcrypt.hash(STAFF_PASSWORD, 4), 'Platform Operations Administrator']);
    logins.platform = stateOf(await sessionFrom('/platform-auth/login', { email, password: STAFF_PASSWORD }));

    return {
      ...seed, shopId, logins,
      ids: {
        product: String(products[2]), order: String(orders[5]), orderConfirmed: String(orders[1]), supplier: String(supplier.id), purchaseOrder: String(po.id),
        ...Object.fromEntries(Object.entries({ ...bought, ...sold, ...books }).map(([k, v]) => [k, String(v)])),
        draftOrder: String(draft.id), campaign: String(campaign.id), template: String(template.id), run: String(run.id), theme: String(theme.id),
        brand: String(brand.id), collectionSlug: String(collection.slug), trackingToken: String(tracked.trackingToken), surveyToken: String(survey?.token ?? 'none'), payToken, tableToken: tokenOf(codes.tables[0].url), kioskToken: tokenOf(codes.kiosk), bookingToken: booked.token, productSlug: String(longProduct.slug),
        customer: String(customer.id), outlet: String(seed.outletId), secondOutlet: String(second.id),
      },
    };
  } finally {
    await db.end();
  }
}

const CARE = '<p>تُنسَّق باقاتنا يدوياً صباح يوم التوصيل وتُرسل في الماء. قصّوا السيقان كل يومين وأبعدوها عن أشعة الشمس المباشرة.</p><ul><li>الطول حوالي 45 سم</li><li>المزهرية مشمولة</li></ul>';
const ARABIC: Record<string, string> = {
  'Rose Bouquet': 'باقة ورد',
  'Tulip Bunch': 'باقة توليب',
  [LONG]: 'ورود الحدائق الدائمة مع أوراق الأوكالبتوس في مزهرية من السيراميك المرسوم يدوياً، حجم كبير جداً',
  'Lotus in white vase': 'لوتس في مزهرية بيضاء',
  'Pink rose bouquet': 'باقة ورد وردي',
  'Gerbera with teddy bear': 'جربيرا مع دبدوب',
  'Sunflower basket': 'سلة دوار الشمس',
  Flowers: 'زهور',
  'Anniversary and wedding flowers': 'زهور الذكرى السنوية وحفلات الزفاف',
  'Get well soon': 'سلامات',
  'Same day delivery bouquets under 200': 'باقات بأقل من 200 للتوصيل في نفس اليوم',
  Color: 'اللون', Red: 'أحمر', White: 'أبيض',
  'Maison des Fleurs de Provence et Fils': 'دار زهور بروفانس وأبناؤه',
  Gifts: 'هدايا', Occasions: 'مناسبات', 'For someone special': 'لشخص مميز',
  'Peonies and garden roses': 'الفاوانيا وورود الحدائق',
  'Dubai Marina, JBR and Bluewaters Island': 'دبي مارينا وجي بي آر وجزيرة بلووترز',
  'Valentine’s Day and the weekend after it': 'عيد الحب ونهاية الأسبوع التي تليه',
  'Eid Al Fitr': 'عيد الفطر',
  'Mother’s Day pre order page with two delivery dates': 'طلبات عيد الأم المسبقة بموعدين للتوصيل',
};

// A custom order waiting to be paid: the token of its /pay page.
export async function payLink(seed: Pick<PhoneSeed, 'outletId' | 'simpleProduct'>, session: AdminSession): Promise<string> {
  // A made-up key: the page only shows what is due, nothing here ever calls the provider.
  await api('/payment-settings/stripe', { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, session);
  await api('/payment-settings/nomod', { method: 'PATCH', body: JSON.stringify({ enabled: true, credentials: { apiKey: 'phone-check-not-a-key', webhookSecret: `whsec_${Buffer.from('phone-check-not-a-secret').toString('base64')}` } }) }, session);
  const draft = await api<{ id: number }>('/shop/draft-orders', { method: 'POST', body: JSON.stringify({
    outletId: seed.outletId, customerName: PEOPLE[1], customerPhone: '0501112244', customerEmail: 'pay-link@example.com', orderType: 'pickup',
    deliveryDate: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), deliveryTimeSlot: '5:00 PM - 7:00 PM',
    items: [{ productId: seed.simpleProduct.id, quantity: 2 }],
  }) }, session);
  const { payLink: link } = await api<{ payLink: { url: string } }>(`/shop/draft-orders/${draft.id}/send-invoice`, { method: 'POST', body: '{}' }, session);
  return link.url.split('/').pop()!;
}

// Turns Arabic on and writes it for everything in the seeded shop.
export async function speakArabic(seed: PhoneSeed): Promise<void> {
  const session = await renewLogin(seed, 'admin');
  await api('/shop', { method: 'PATCH', body: JSON.stringify({ arabicEnabled: true }) }, session);
  await api(`/outlets/${seed.outletId}`, { method: 'PATCH', body: JSON.stringify({ nameAr: 'الفرع الرئيسي في جميرا بيتش ريزيدنس' }) }, session);
  const { groups } = await api<{ groups: { key: string; missing: number }[] }>('/translations/summary', {}, session);
  const items: { key: string; ar: string }[] = [];
  for (const group of groups.filter((g) => g.missing)) {
    const { data } = await api<{ data: { key: string; en: string }[] }>(`/translations?group=${group.key}&missing=true&pageSize=100`, {}, session);
    for (const { key, en } of data) {
      const ar =
        ARABIC[en] ??
        (en.startsWith('<p>Hand tied') ? CARE
        : en.startsWith('<h2>Refunds') ? '<h2>الاسترجاع</h2><p>أخبرونا خلال 24 ساعة من التوصيل وأرسلوا صورة. نستبدل الزهور أو نعيد لكم المبلغ.</p>'
        : en === seed.shopName ? 'متجر الزهور للاختبار' : undefined);
      if (ar) items.push({ key, ar });
    }
  }
  if (items.length) await api('/translations', { method: 'PUT', body: JSON.stringify({ items }) }, session);
}

// A session's access lasts 15 minutes and several pages renewing it at the same moment
// would trip the reuse protection, so each role renews once before its pages open.
export async function renewLogin(seed: PhoneSeed, who: Role): Promise<AdminSession> {
  // Only the refresh cookie: with an access cookie beside it the API also wants a CSRF token.
  const cookie = seed.logins[who].cookies.filter((c) => c.name.endsWith('-rt')).map((c) => `${c.name}=${c.value}`).join('; ');
  const res = await retryOn429(() => fetch(`${API_URL}/auth/refresh`, { method: 'POST', headers: { Cookie: cookie } }));
  if (!res.ok) throw new Error(`phone seed: could not renew the ${who} session: ${res.status}`);
  const session = sessionFromResponse(res);
  seed.logins[who] = stateOf(session);
  return session;
}

// The looks a shop can have: no theme (the classic layout) and the four starter templates.
export const LOOKS = ['classic', 'atelier', 'market', 'bloom', 'heritage'] as const;
export type Look = (typeof LOOKS)[number];

export async function wearLook(seed: PhoneSeed, look: Look): Promise<void> {
  if (look === 'classic') {
    // Only a shop kept between runs (PHONE_SEED) has a theme to take off.
    const db = await localDb();
    await db.query('UPDATE theme SET isPublished = 0 WHERE shopId = ?', [seed.shopId]).finally(() => db.end());
    return;
  }
  const session = await renewLogin(seed, 'admin');
  const { id } = await api<{ id: number }>('/themes', { method: 'POST', body: JSON.stringify({ name: `Phone ${look}`, fromTemplate: look }) }, session);
  await api(`/themes/${id}/publish`, { method: 'POST', body: '{}' }, session);
  if (look !== 'bloom') return;
  // One look (and the one after it) has the shop's own menu, with every kind of item, and the cart as a drawer.
  await api('/theme', { method: 'PATCH', body: JSON.stringify({ cartLayout: 'drawer' }) }, session);
  if ((await api<unknown[]>('/menu-items', {}, session)).length) return;
  const collections = [{ collectionId: seed.collectionId, sortOrder: 0 }];
  const links = [{ label: 'Peonies and garden roses', linkType: 'COLLECTION', collectionId: seed.collectionId, sortOrder: 0 }];
  for (const item of [
    { label: 'Gifts', type: 'DROPDOWN', collections },
    { label: 'Flowers', type: 'LINK', collectionId: seed.collectionId },
    { label: 'Occasions', type: 'MEGA', columns: [{ title: 'For someone special', sortOrder: 0, links }] },
    { label: 'Anniversary and wedding flowers', type: 'DROPDOWN', collections },
  ]) await api('/menu-items', { method: 'POST', body: JSON.stringify(item) }, session);
}
