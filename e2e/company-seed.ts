import type { Db } from './phone-seed';

// One shop's Company sales with something in every state: a hotel with people, addresses,
// a price list of its own terms and late invoices, a couple getting married, quotes that are
// written, sent, signed, declined and out of date, a deposit, a credit note, a part payment,
// a weekly order with a day waiting, reminder steps and a sales target. Everything goes
// through the API; only the days that have passed are written by hand.
type Call = <T = { id: number }>(path: string, method?: string, body?: unknown) => Promise<T>;
interface Quote {
  id: number;
  updatedAt: string;
  validUntil: string;
  link: string;
  order: { id: number } | null;
}

const day = (add: number) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
const CS = '/company-sales';

export async function seedCompanies(
  call: Call,
  db: Db,
  at: { shopId: number; subdomain: string; outletId: number; productId: number; photo?: string; shopperPhone?: string; key: string },
) {
  const { shopId, subdomain, outletId, productId, photo } = at;
  const guest = <T>(path: string, body?: unknown) => call<T>(`/public/${subdomain}${path}`, body ? 'POST' : 'GET', body);
  await db.query("UPDATE shop SET countryCode = 'AE' WHERE id = ? AND countryCode IS NULL", [shopId]);
  const [[region]] = await db.query("SELECT id FROM region WHERE countryCode = 'AE' AND nameEn = 'Dubai' LIMIT 1");
  const [[me]] = await db.query("SELECT id FROM user WHERE shopId = ? AND role = 'admin' ORDER BY id LIMIT 1", [shopId]);

  await call(`${CS}/settings`, 'PATCH', { quoteDays: 21, paymentDays: 30, quoteReminderDays: 3, quoteTerms: 'Prices are for the dates on this quote.', bankDetails: 'Emirates Test Bank\nIBAN AE07 0331 2345 6789 0123 456\nSWIFT TESTAEAD' });
  await call(`${CS}/reminder-steps`, 'POST', { days: -3, subject: 'Invoice {number} is due soon', body: 'Hello {company}, invoice {number} of {amount} is due on {date}.', isOn: false });
  await call(`${CS}/reminder-steps`, 'POST', { days: 7, subject: 'Invoice {number} is late', body: 'Hello {company}, invoice {number} of {amount} was due on {date}.', isOn: true });

  const hotel = await call(`${CS}/companies`, 'POST', { kind: 'company', name: `Marina Bay Hotel and Residences ${at.key}`, legalName: 'Marina Bay Hospitality Management LLC', trn: '100123456700003', email: 'accounts@example-hotel.com', phone: '+971501112233', address: 'Al Marsa Street, Dubai Marina, Dubai', paymentDays: 30, creditLimit: 20_000, invoicePolicy: 'ordered', monthlyInvoice: true, salespersonUserId: me.id });
  const [[shopper]] = at.shopperPhone ? await db.query('SELECT id FROM customer WHERE shopId = ? AND phone = ?', [shopId, at.shopperPhone]) : [[undefined]];
  const { people: [lina] } = await call<{ people: { id: number }[] }>(`${CS}/companies/${hotel.id}/people`, 'POST', { name: 'Lina Al Suwaidi', role: 'Events manager', email: 'lina@example-hotel.com', phone: '+971501112244', getsInvoices: false, seesMoney: true, customerId: shopper?.id });
  await call(`${CS}/companies/${hotel.id}/people`, 'POST', { name: 'Robert Featherstonehaugh', role: 'Accounts payable', email: 'robert@example-hotel.com', getsInvoices: true, seesMoney: true });
  await call(`${CS}/companies/${hotel.id}/addresses`, 'POST', { label: 'Main lobby', address: 'Al Marsa Street, loading bay 2', regionId: region.id, area: 'Dubai Marina', receiverName: 'Concierge', receiverPhone: '+971501112255' });
  await call(`${CS}/companies/${hotel.id}/addresses`, 'POST', { label: 'Ballroom, level 3', address: 'Al Marsa Street, service lift', regionId: region.id, area: 'Dubai Marina' });
  const couple = await call(`${CS}/companies`, 'POST', { kind: 'person', name: `Noura and Omar ${at.key}`, email: 'noura@example.com', phone: '+971502223344' });
  const office = await call(`${CS}/companies`, 'POST', { kind: 'company', name: `Falcon Trading ${at.key}`, legalName: 'Falcon General Trading FZCO', phone: '+971503334455' });

  const line = (id: string, more: object) => ({ id, kind: 'item', text: null, productId: null, variantId: null, name: null, variantLabel: null, photo: null, quantity: 1, price: 0, autoPrice: false, discountPercent: 0, optional: false, taxable: true, ...more });
  const heading = (id: string, text: string) => line(id, { kind: 'section', text });
  const content = (lines: object[], more: object = {}) => ({
    v: 1, intro: null, terms: null, lines, showDiscounts: true, discount: null, deposit: null, photos: [], orderType: 'pickup', address: null, regionId: null, area: null, deliveryDate: null,
    deliveryTimeSlot: null, receiverName: null, receiverPhone: null, note: null, poNumber: null, deliveryFee: null, ...more,
  });
  const quote = async (companyId: number, title: string, c: object, more: object = {}) => {
    const q = await call<Quote>(`${CS}/quotes`, 'POST', { companyId, outletId });
    return call<Quote>(`${CS}/quotes/${q.id}`, 'PUT', { updatedAt: q.updatedAt, title, validUntil: q.validUntil, outletId, content: c, ...more });
  };
  const send = async (id: number) => (await call<Quote>(`${CS}/quotes/${id}/send`, 'POST', {})).link.split('/').pop()!;

  const wedding = content(
    [
      heading('h1', 'For the couple'),
      line('a', { name: 'Bridal bouquet', text: 'White garden roses and eucalyptus', quantity: 1, price: 850, photo }),
      line('b', { name: 'Buttonhole', quantity: 6, price: 45 }),
      heading('h2', 'Dinner'),
      line('c', { name: 'Table centrepiece', quantity: 15, price: 240, discountPercent: 10, photo }),
      line('d', { productId, quantity: 2, autoPrice: true }),
      line('n', { kind: 'note', text: 'Vases are on loan and are collected the morning after.' }),
      heading('h3', 'Extras'),
      line('e', { name: 'Flowers for the car', text: 'Bonnet and door handles', quantity: 1, price: 350, optional: true }),
      line('f', { name: 'Petals for the entrance', quantity: 2, price: 120, optional: true }),
    ],
    {
      intro: 'Dear Noura and Omar,\nthank you for coming in on Saturday. This is what we talked about for your day.',
      terms: 'Colours and flowers can differ a little with the season. We agree on the final list before the day.',
      photos: photo ? [photo, photo, photo] : [], deposit: { type: 'percent', value: 50 }, orderType: 'delivery', address: 'Garden of the Ritz, gate 4', regionId: region.id, area: 'Jumeirah Beach Residence', deliveryDate: day(40), deliveryFee: 150,
    },
  );
  const open = await quote(couple.id, 'Your wedding, 7 February', wedding);
  const openToken = await send(open.id);
  await guest(`/quotes/${openToken}/question`, { name: 'Noura', text: 'Can the centrepieces be a bit lower, so that people see each other?' });
  await call(`${CS}/quotes/${open.id}/answer`, 'POST', { text: 'Of course. We make them 25 cm high. The price stays the same.' });
  await guest(`/quotes/${openToken}/question`, { name: 'Omar', text: 'And could we have ivory instead of white?' });

  const signed = async (title: string, companyId: number, lines: object[], more: object = {}, fields: object = {}) => {
    const q = await quote(companyId, title, content(lines, more), fields);
    const token = await send(q.id);
    const { quote: v } = await guest<{ quote: { bill: { total: number } } }>(`/quotes/${token}`);
    await guest(`/quotes/${token}/accept`, { version: 1, extras: [], total: v.bill.total, name: 'Lina Al Suwaidi', typed: 'Lina Al Suwaidi' });
    const done = await call<Quote>(`${CS}/quotes/${q.id}`);
    return { ...done, token, orderId: done.order!.id };
  };
  const dinner = await signed('Gala dinner flowers', hotel.id, [line('a', { name: 'Stage arrangement', quantity: 2, price: 1800 }), line('b', { name: 'Table flowers', quantity: 24, price: 140 })], { deposit: { type: 'percent', value: 30 }, poNumber: 'PO-77120' }, { personId: lina.id });
  const lobby = await signed('Lobby flowers, November', hotel.id, [line('a', { name: 'Lobby arrangement, large', quantity: 4, price: 950 })], {}, { personId: lina.id });
  const suites = await signed('Welcome bouquets for the suites', hotel.id, [line('a', { name: 'Welcome bouquet', quantity: 30, price: 95 })]);
  const gifts = await signed('Staff gifts', office.id, [line('a', { name: 'Gift box with dates', quantity: 50, price: 120 })]);

  const lost = await quote(office.id, 'Office plants', content([line('a', { name: 'Large plant in a pot', quantity: 6, price: 420 })]));
  const lostToken = await send(lost.id);
  await guest(`/quotes/${lostToken}/decline`, { version: 1, name: 'Sam', reason: 'We chose artificial plants this year.' });
  const old = await quote(hotel.id, 'New Year table', content([line('a', { name: 'New Year centrepiece', quantity: 10, price: 200 })]));
  const oldToken = await send(old.id);
  await db.query("UPDATE quoteversion SET contentJson = JSON_SET(contentJson, '$.validUntil', ?) WHERE quoteId = ?", [day(-2), old.id]).catch(() => undefined);
  await db.query("UPDATE quote SET validUntil = ?, state = 'expired' WHERE id = ?", [day(-2), old.id]);
  const draft = await quote(hotel.id, 'Ramadan tent', content([line('a', { name: 'Lantern with flowers', quantity: 40, price: 85 })]));

  let n = 0;
  const key = () => `seed-${at.key}-${++n}-invoice`;
  const invoice = (companyId: number, orders: object[], more: object = {}) => call<{ id: number; token: string }>(`${CS}/invoices`, 'POST', { kind: 'invoice', companyId, orders, clientKey: key(), ...more });
  const late = await invoice(hotel.id, [{ orderId: lobby.orderId }], { note: 'Thank you for your business.' });
  const older = await invoice(hotel.id, [{ orderId: suites.orderId, lines: undefined }]);
  await db.query('UPDATE companyinvoice SET issuedOn = ?, dueOn = ? WHERE id = ?', [day(-52), day(-22), late.id]);
  await db.query('UPDATE companyinvoice SET issuedOn = ?, dueOn = ? WHERE id = ?', [day(-140), day(-110), older.id]);
  const deposit = await call<{ id: number }>(`${CS}/deposits`, 'POST', { orderId: dinner.orderId, type: 'percent', value: 30, clientKey: key() });
  const staffGifts = await invoice(office.id, [{ orderId: gifts.orderId }]);
  await call(`${CS}/invoices/${staffGifts.id}/credit`, 'POST', { reason: 'Two boxes came back damaged', billAgain: false, clientKey: key(), lines: await firstLine(call, staffGifts.id, 2) });
  const payment = await call(`${CS}/companies/${hotel.id}/payments`, 'POST', { direction: 'in', paidOn: day(-4), method: 'bank', reference: 'TT 55102', amount: 1000, currency: 'AED', clientKey: key(), parts: [{ invoiceId: older.id, amount: 1000 }] });

  const weekly = await call(`${CS}/standing-orders`, 'POST', { companyId: hotel.id, personId: lina.id, outletId, name: 'Lobby flowers, every Monday and Thursday', every: 'week', everyCount: 1, weekdays: [1, 4], startsOn: day(1), leadDays: 14, content: content([line('a', { name: 'Lobby arrangement, large', quantity: 1, price: 950 }), line('b', { name: 'Reception desk arrangement', quantity: 2, price: 180 })]) });
  await call(`${CS}/salespeople/${me.id}`, 'PUT', { commissionPercent: 3 });
  await call(`${CS}/salespeople/${me.id}/target`, 'PUT', { month: day(0).slice(0, 7), amount: 25_000 });
  await call(`${CS}/quote-templates`, 'POST', { quoteId: open.id, name: 'Garden wedding' });

  const [[paper]] = await db.query('SELECT token FROM companyinvoice WHERE id = ?', [late.id]);
  return {
    company: hotel.id, companyPrivate: couple.id, quote: open.id, quoteDraft: draft.id, quoteSigned: dinner.id, quoteDeclined: lost.id, companyInvoice: late.id, companyDeposit: deposit.id, companyInvoiceCredited: staffGifts.id,
    companyPayment: payment.id, standingOrder: weekly.id, quoteToken: openToken, quoteSignedToken: dinner.token, quoteDeclinedToken: lostToken, quoteExpiredToken: oldToken, companyInvoiceToken: String(paper.token),
  };
}

const firstLine = async (call: Call, invoiceId: number, quantity: number) => {
  const { lines } = await call<{ lines: { id: number }[] }>(`${CS}/invoices/${invoiceId}`);
  return [{ lineId: lines[0].id, quantity }];
};
