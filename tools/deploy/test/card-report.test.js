'use strict';
// The one-shop payment report goes to public logs: counts, ranges and fixed words only.
const test = require('node:test');
const assert = require('node:assert');
const { summarise, word, range } = require('../lib/card-report');

const at = (h) => new Date(Date.UTC(2026, 10, 10, h)).toISOString();
const order = (o) => ({
  id: 1, createdAt: at(8), status: 'cancelled', paymentStatus: 'unpaid', paymentMethod: 'card_online',
  total: '250.00', currency: 'AED', shopCurrency: 'AED', customerPhone: '+971501234567', customerEmail: 'person@example.com',
  paymentSessionId: null, paymentSessionAt: null, paymentAbandonedAt: null, gateway: 'nomod', gatewayFailed: 1, isStaff: 0, ...o,
});

test('says how unpaid orders ended and what the shopper did next, without a detail', () => {
  const out = summarise([
    order({ id: 1 }),
    order({ id: 2, createdAt: at(9), paymentMethod: 'cash_on_delivery', gateway: null, gatewayFailed: 0 }),
    order({ id: 3, customerPhone: '1', customerEmail: 'b@example.com', gatewayFailed: 0, paymentSessionId: 'cs_live_secret', paymentAbandonedAt: at(20) }),
    order({ id: 4, customerPhone: '2', customerEmail: 'c@example.com', gatewayFailed: 0, paymentStatus: 'paid', status: 'delivered' }),
  ]).join('\n');
  assert.match(out, /nomod: the payment page could not be opened .* 1/);
  assert.match(out, /payment page opened, nobody paid, closed after a day 1/);
  assert.match(out, /ordered with cash 1/);
  assert.match(out, /did not come back 1/);
  assert.match(out, /2026-11-09 card_online 1-4 2/);
  assert.doesNotMatch(out, /250|9715|example\.com|cs_live/);
});

test('free text and exact sales never pass', () => {
  assert.equal(word('card_declined'), 'card_declined');
  assert.equal(word('Your card of Mr X'), 'other');
  assert.deepEqual([0, 3, 12, 400].map(range), ['none', '1-4', '5-19', '20+']);
});
