'use strict';
// The read-only Deliveroo test-order report: only SELECTs, only the test shop's
// sandbox orders, and no customer or payload value.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(hasColumns) {
  const r = cp.spawnSync('bash', ['-c', `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    db_query() {
      case "$1" in *information_schema*) echo ${hasColumns ? 1 : 0}; return 0;; esac
      printf 'SQL<%s>\\n' "$1"
    }
    deliveroo_orders_report now`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('deliveroo orders report: every query is a SELECT on the test shop sandbox orders', () => {
  const sql = [...run(true).matchAll(/SQL<([^]*?)>\n/g)].map((m) => m[1]);
  assert.equal(sql.length, 12);
  for (const q of sql) {
    assert.match(q, /^SELECT /);
    assert.match(q, /shopId = 1 AND environment = 'sandbox'|d\.shopId = 1 AND d\.environment = 'sandbox'|w\.environment = 'sandbox'/);
    // w.address is the webhook address that was called, not a customer's.
    assert.doesNotMatch(q.replace(/w\.address/g, ''), /customer|phone|address|canonical|riderFirstName|\bUPDATE\b|\bDELETE\b|\bINSERT\b/i);
  }
});

test('deliveroo orders report: says so on a database without the sync columns', () => {
  assert.match(run(false), /no order sync columns yet/);
});
