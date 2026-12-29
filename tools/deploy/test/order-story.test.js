'use strict';
// The one-order report goes to public logs: fixed words and minutes only.
const test = require('node:test');
const assert = require('node:assert');
const { story, word } = require('../lib/order-story');

test('tells the steps and none of the details', () => {
  const at = (m) => new Date(Date.UTC(2026, 0, 1, 8, m)).toISOString();
  const out = story({
    order: { createdAt: at(0), channel: 'draft_order', source: 'custom', status: 'delivered', paymentStatus: 'unpaid', paymentMethod: 'card_online', total: '250.00', customerName: 'Mr X', customerPhone: '+971501234567', paymentLinkToken: 'tok123secret', awaitingPayment: 0 },
    draft: { status: 'COMPLETED', createdAt: at(0), payLinkSentAt: at(1), role: 'admin' },
    log: [{ action: 'order.status_changed', before: { status: 'confirmed', note: 'Mr X' }, after: { status: 'delivered' }, createdAt: at(30), role: 'admin' }],
    pays: [],
  }).join('\n');
  assert.match(out, /30 min order.status_changed confirmed delivered admin/);
  assert.match(out, /pay link yes/);
  assert.doesNotMatch(out, /250|9715|Mr X|tok123/);
  assert.equal(word('Paid by Mr X'), 'other');
});
