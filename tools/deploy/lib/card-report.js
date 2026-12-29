#!/usr/bin/env node
// READ-ONLY: how one shop's online payments ended, week by week, and whether its card
// company accepts the shop today. SELECTs in a READ ONLY session, and GET requests to the
// shop's own payment company with its own key.
//
// The output lands in public logs. It is counts and fixed words only: never an amount, a
// name, a phone, an order number, a date finer than a week, a key or a company's message.
//
// Usage: node card-report.js <app dir> <shopId>
'use strict';
const path = require('path');
const { createRequire } = require('module');

const HOUR = 3600e3;
// Fixed words from a payment company, or "other". Free text is never printed.
const word = (v) => (typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v : 'other');

// How a shop sells is its own business: a paid count is a range, not a number.
const range = (n) => (n === 0 ? 'none' : n < 5 ? '1-4' : n < 20 ? '5-19' : '20+');

// The way an online order that was never paid ended.
function ending(o) {
  if (o.gatewayFailed) return 'the payment page could not be opened (our side or the company refused)';
  if (!o.paymentSessionId) return 'no payment page was ever made';
  if (o.paymentAbandonedAt) return 'payment page opened, nobody paid, closed after a day';
  if (o.status === 'cancelled') return 'payment page opened, cancelled by the shop';
  return `payment page opened, order is ${word(o.status)}`;
}

function tally(list) {
  const m = new Map();
  for (const k of list) m.set(k, (m.get(k) || 0) + 1);
  return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

function week(d) {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

function summarise(orders) {
  const out = [];
  const online = orders.filter((o) => ['card_online', 'tabby', 'tamara', 'paypal'].includes(o.paymentMethod));
  out.push('website orders to be paid online, per week [week method paid(a range) unpaid]:');
  const weeks = new Map();
  for (const o of online) {
    const k = `${week(o.createdAt)} ${word(o.paymentMethod)}`;
    const v = weeks.get(k) || [0, 0];
    v[o.paymentStatus === 'unpaid' ? 1 : 0]++;
    weeks.set(k, v);
  }
  for (const [k, v] of [...weeks].sort()) out.push(`  ${k} ${range(v[0])} ${v[1]}`);
  if (!weeks.size) out.push('  (none)');
  const unpaid = online.filter((o) => o.paymentStatus === 'unpaid');
  out.push('unpaid online orders, how they ended [company ending count]:');
  for (const [k, n] of tally(unpaid.map((o) => `${o.gateway ? word(o.gateway) : 'unknown'}: ${ending(o)}`))) out.push(`  ${k} ${n}`);
  // The same phone or email, in the six hours around it.
  const same = (a, b) =>
    (a.customerPhone && a.customerPhone === b.customerPhone) || (a.customerEmail && a.customerEmail === b.customerEmail);
  out.push('the same shopper within six hours [what count]:');
  for (const [k, n] of tally(
    unpaid.map((o) => {
      const near = orders.filter((x) => x !== o && same(o, x) && Math.abs(new Date(x.createdAt) - new Date(o.createdAt)) < 6 * HOUR);
      if (near.some((x) => x.paymentStatus !== 'unpaid')) return 'paid another order';
      if (near.some((x) => /^(cash|cod)/.test(x.paymentMethod))) return 'ordered with cash';
      if (near.some((x) => !['card_online', 'tabby', 'tamara', 'paypal'].includes(x.paymentMethod))) return 'ordered another way';
      return near.length ? 'only tried again' : 'did not come back';
    }),
  )) out.push(`  ${k} ${n}`);
  const people = new Set(unpaid.map((o) => o.customerPhone || o.customerEmail || `order ${o.id}`));
  out.push(`different shoppers in those: ${people.size}`);
  out.push(`of those orders, made with a staff member's own phone or email: ${unpaid.filter((o) => o.isStaff).length}`);
  out.push(`with another currency than the shop: ${unpaid.filter((o) => o.currency !== o.shopCurrency).length}, with nothing to pay: ${unpaid.filter((o) => Number(o.total) <= 0).length}`);
  const waits = online
    .filter((o) => o.paymentSessionAt)
    .map((o) => (new Date(o.paymentSessionAt) - new Date(o.createdAt)) / 1000)
    .filter((s) => s >= 0 && s < 120)
    .sort((a, b) => a - b);
  if (waits.length) out.push(`seconds until the payment page was ready [orders middle slowest]: ${waits.length} ${waits[Math.floor(waits.length / 2)].toFixed(1)} ${waits.at(-1).toFixed(1)}`);
  return out;
}

async function get(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function askStripe(key, sessions, out) {
  const headers = { authorization: `Bearer ${key}` };
  out.push(`stripe key kind: ${/_live_/.test(key) ? 'live' : /_test_/.test(key) ? 'TEST' : 'unknown'}`);
  const acc = await get('https://api.stripe.com/v1/account', headers);
  out.push(
    acc.status === 200
      ? `stripe account: may take payments ${acc.body.charges_enabled === true}, cards ${word(acc.body.capabilities?.card_payments)}, pays out ${acc.body.payouts_enabled === true}, details complete ${acc.body.details_submitted === true}, country ${/^[A-Z]{2}$/.test(acc.body.country) ? acc.body.country : 'other'}`
      : `stripe account: HTTP ${acc.status}`,
  );
  const found = [];
  for (const id of sessions.slice(0, 40)) {
    const s = await get(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(id)}?expand[]=payment_intent`, headers);
    if (s.status !== 200) { found.push(`HTTP ${s.status}`); continue; }
    const err = s.body.payment_intent?.last_payment_error;
    found.push(`${word(s.body.status)}/${word(s.body.payment_status)}${err ? `, a card was refused (${word(err.decline_code || err.code)})` : ', no card was tried'}`);
  }
  if (found.length) out.push('stripe says about the unpaid ones [answer count]:', ...tally(found).map(([k, n]) => `  ${k} ${n}`));
}

async function askNomod(key, sessions, out) {
  const found = [];
  for (const id of sessions.slice(0, 40)) {
    const s = await get(`https://api.nomod.com/v1/checkout/${encodeURIComponent(id)}`, { 'X-API-KEY': key });
    found.push(s.status === 200 ? word(s.body.status) : `HTTP ${s.status}`);
  }
  if (found.length) out.push('nomod says about the unpaid ones [answer count]:', ...tally(found).map(([k, n]) => `  ${k} ${n}`));
}

async function main() {
  const backend = path.join(process.argv[2], 'backend');
  const shopId = Number(process.argv[3]);
  if (!Number.isInteger(shopId)) throw new Error('usage');
  const req = createRequire(path.join(backend, 'package.json'));
  req('dotenv').config({ path: path.join(backend, '.env'), quiet: true });
  const { decrypt } = req(path.join(backend, 'dist', 'common', 'crypto'));
  const conn = await req('mysql2/promise').createConnection(process.env.DATABASE_URL);
  const out = [];
  try {
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    const [orders] = await conn.query(
      `SELECT o.id, o.createdAt, o.status, o.paymentStatus, o.paymentMethod, o.total, o.currency, s.currency AS shopCurrency,
              o.customerPhone, o.customerEmail, o.paymentSessionId, o.paymentSessionAt, o.paymentAbandonedAt,
              COALESCE(o.paymentSessionGateway, (SELECT JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.gateway')) FROM auditlog a
                 WHERE a.shopId = o.shopId AND a.entityType = 'order' AND a.entityId = o.id
                   AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.reason')) = 'payment_gateway_failure' LIMIT 1)) AS gateway,
              EXISTS (SELECT 1 FROM auditlog a WHERE a.shopId = o.shopId AND a.entityType = 'order' AND a.entityId = o.id
                 AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.reason')) = 'payment_gateway_failure') AS gatewayFailed,
              EXISTS (SELECT 1 FROM user u WHERE u.shopId = o.shopId AND (u.email = o.customerEmail OR u.phone = o.customerPhone)) AS isStaff
         FROM \`order\` o JOIN shop s ON s.id = o.shopId
        WHERE o.shopId = ? AND o.channel = 'storefront' ORDER BY o.id`,
      [shopId],
    );
    out.push(...summarise(orders));
    const [how] = await conn.query(
      `SELECT channel, source, status, COUNT(*) AS n FROM \`order\` WHERE shopId = ? AND paymentMethod = 'card_online' AND paymentStatus = 'unpaid' AND channel <> 'storefront' GROUP BY channel, source, status`,
      [shopId],
    );
    out.push('unpaid card orders not from the website [channel source status count]:', ...(how.length ? how.map((h) => `  ${word(h.channel)} ${word(h.source)} ${word(h.status)} ${h.n}`) : ['  (none)']));
    const [[carts]] = await conn.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(recoveredOrderId IS NOT NULL), 0) AS back, COALESCE(SUM(unpaidOrderId IS NOT NULL), 0) AS atPayment FROM abandonedcart WHERE shopId = ? AND capturedAt >= NOW() - INTERVAL 30 DAY`,
      [shopId],
    );
    out.push(`carts left at checkout, last 30 days: ${range(Number(carts.n))}, came back ${range(Number(carts.back))}, left at the payment page ${carts.atPayment}`);
    const [keys] = await conn.query(
      `SELECT provider, enabled, credentials, credentialStatus, updatedAt FROM shoppaymentprovider WHERE shopId = ? ORDER BY provider`,
      [shopId],
    );
    out.push('payment companies [name on state lastChangedWeek]:');
    for (const k of keys) out.push(`  ${word(k.provider)} ${k.enabled} ${k.credentialStatus ? word(k.credentialStatus) : 'fine'} ${week(k.updatedAt)}`);
    for (const [name, field, ask] of [['stripe', 'secretKey', askStripe], ['nomod', 'apiKey', askNomod]]) {
      const row = keys.find((k) => k.provider === name && k.credentials);
      if (!row) continue;
      const sessions = orders.filter((o) => o.gateway === name && o.paymentStatus === 'unpaid' && o.paymentSessionId).map((o) => o.paymentSessionId);
      try {
        await ask(String(JSON.parse(decrypt(row.credentials))[field] || '').trim(), sessions, out);
      } catch (e) {
        out.push(`${name}: could not be asked (${/^[A-Za-z]{1,40}$/.test(e?.name) ? e.name : 'error'})`);
      }
    }
  } finally {
    await conn.end();
  }
  console.log(out.map((l) => `  ${l}`).join('\n'));
}

module.exports = { summarise, ending, week, word, range };
if (require.main === module)
  main().catch((e) => {
    console.log(`  (failed: ${/^[A-Za-z_]{1,40}$/.test(e?.code || e?.name) ? e.code || e.name : 'error'})`);
    process.exit(1);
  });
