#!/usr/bin/env node
// READ-ONLY, temporary: how one order came in, and each step it took. For finding out why
// an order could be delivered without a payment. SELECTs in a READ ONLY session.
//
// The output lands in public logs. Fixed words and minutes since the order was placed
// only: never an amount, a name, a phone, an address, a token, an id or a typed reason.
//
// Usage: node order-story.js <app dir> <shopId> <shopOrderNumber>
'use strict';
const path = require('path');
const { createRequire } = require('module');

const word = (v) => (v === null || v === undefined ? 'none' : typeof v === 'string' && /^[a-zA-Z_.]{1,40}$/.test(v) ? v : 'other');
const yes = (v) => (v ? 'yes' : 'no');

function story({ order, draft, log, pays }) {
  const start = new Date(order.createdAt);
  const min = (d) => (d ? `${Math.round((new Date(d) - start) / 60000)} min` : 'never');
  const status = (j) => word(typeof j === 'object' && j ? j.status : undefined);
  const out = [
    `came in: channel ${word(order.channel)}, source ${word(order.source)}, staff channel ${word(order.adminSource)}, type ${word(order.orderType)}, entered by ${order.createdByRole ? word(order.createdByRole) : 'nobody signed in'}`,
    `now: ${word(order.status)}, payment ${word(order.paymentStatus)}, method ${word(order.paymentMethod)}, waiting for payment ${yes(order.awaitingPayment)}`,
    `payment page: made ${min(order.paymentSessionAt)}, company ${word(order.paymentSessionGateway)}, pay link ${yes(order.paymentLinkToken)}, given up ${min(order.paymentAbandonedAt)}`,
    `cash marked as received: ${min(order.cashCollectedAt)}, staff reason for going on unpaid: ${yes(order.unpaidOk)}`,
  ];
  if (draft) out.push(`custom order: ${word(draft.status)}, made ${min(draft.createdAt)}, link sent ${min(draft.payLinkSentAt)}, entered by ${word(draft.role)}`);
  out.push('payments noted [company state when]:', ...(pays.length ? pays.map((p) => `  ${word(p.gateway)} ${word(p.status)} ${min(p.createdAt)}`) : ['  (none)']));
  out.push('steps [when action from to by]:', ...(log.length ? log.map((l) => `  ${min(l.createdAt)} ${word(l.action)} ${status(l.before)} ${status(l.after)} ${l.role ? word(l.role) : 'system'}`) : ['  (none)']));
  return out;
}

async function main() {
  const backend = path.join(process.argv[2], 'backend');
  const [shopId, number] = [Number(process.argv[3]), Number(process.argv[4])];
  if (!Number.isInteger(shopId) || !Number.isInteger(number)) throw new Error('usage');
  const req = createRequire(path.join(backend, 'package.json'));
  req('dotenv').config({ path: path.join(backend, '.env'), quiet: true });
  const conn = await req('mysql2/promise').createConnection(process.env.DATABASE_URL);
  try {
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    const [[order]] = await conn.query(
      `SELECT o.*, EXISTS (SELECT 1 FROM orderunpaidok k WHERE k.orderId = o.id) AS unpaidOk, (SELECT u.role FROM user u WHERE u.id = o.createdByUserId) AS createdByRole FROM \`order\` o WHERE o.shopId = ? AND o.shopOrderNumber = ?`,
      [shopId, number],
    );
    if (!order) return console.log('    (no such order)');
    const [[draft]] = await conn.query(
      `SELECT d.id, d.status, d.createdAt, d.payLinkSentAt, u.role FROM draftorder d LEFT JOIN user u ON u.id = d.createdByUserId WHERE d.shopId = ? AND d.convertedOrderId = ?`,
      [shopId, order.id],
    );
    const [log] = await conn.query(
      `SELECT a.action, a.\`before\`, a.\`after\`, a.createdAt, u.role FROM auditlog a LEFT JOIN user u ON u.id = a.actorUserId
        WHERE a.shopId = ? AND ((a.entityType = 'order' AND a.entityId = ?) OR (a.entityType = 'draft_order' AND a.entityId = ?)) ORDER BY a.id`,
      [shopId, order.id, draft ? draft.id : 0],
    );
    const [pays] = await conn.query('SELECT * FROM paymenttransaction WHERE orderId = ? ORDER BY id', [order.id]);
    console.log(story({ order, draft, log, pays }).map((l) => `    ${l}`).join('\n'));
  } finally {
    await conn.end();
  }
}

module.exports = { story, word };
if (require.main === module)
  main().catch((e) => {
    console.log(`    (failed: ${word(e?.code || e?.name)})`);
    process.exit(1);
  });
