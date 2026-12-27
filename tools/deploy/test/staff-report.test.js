'use strict';
// The read-only staff report prints shop ids, roles and counts, and its queries
// never select anything that identifies a person.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(body, report = 'staff_report') {
  const r = cp.spawnSync('bash', ['-c', `. "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1\ndb_query() { ${body}; }\n${report} now`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('staff report: only SELECTs, and no personal column', () => {
  const sql = run('echo "SQL: $1"').split('\n').filter((l) => l.includes('SQL: '));
  assert.equal(sql.length, 5);
  for (const q of sql) {
    assert.match(q, /SQL: SELECT /);
    assert.doesNotMatch(q, /\b(email|name|phone|passwordHash|actorLabel|actorUserId|entityId|metadata|note)\b/);
  }
});

test('staff report: a failed query is reported and does not stop the run', () => {
  assert.equal((run('return 1').match(/\(query failed\)/g) || []).length, 5);
});

test('theme report: one SELECT, no personal column, and a failure does not stop the run', () => {
  const sql = run('echo "SQL: $1"', 'theme_report').split('\n').filter((l) => l.includes('SQL: '));
  assert.equal(sql.length, 1);
  assert.match(sql[0], /SQL: SELECT t\.shopId/);
  assert.doesNotMatch(sql[0], /\b(email|phone|subdomain)\b/);
  assert.match(run('return 1', 'theme_report'), /\(query failed\)/);
});

test('delivery time report: only SELECTs, no personal column, and a failure does not stop the run', () => {
  const sql = run('echo "SQL: $1"', 'delivery_time_report').split('\n').filter((l) => l.includes('SQL: '));
  assert.equal(sql.length, 2);
  assert.match(sql[0], /SQL: SELECT s\.id/);
  assert.doesNotMatch(sql[0], /\b(email|phone|subdomain|name)\b/);
  // Published shops only, and only what their own shop front shows.
  assert.match(sql[1], /SQL: SELECT s\.id, s\.subdomain.*WHERE s\.published = 1/);
  assert.doesNotMatch(sql[1], /\b(email|phone|user|trn)\b/i);
  assert.match(run('return 1', 'delivery_time_report'), /\(query failed\)/);
});

test('customer account report: one SELECT of sums by shop, and a failure does not stop the run', () => {
  const sql = run('echo "SQL: $1"', 'customer_account_report').split('\n').filter((l) => l.includes('SQL: '));
  assert.equal(sql.length, 1);
  // Everything printed is the shop id or a SUM.
  const columns = /SQL: SELECT (.*?) FROM customer c LEFT JOIN/.exec(sql[0])[1];
  assert.match(columns, /^c\.shopId, SUM\(/);
  assert.doesNotMatch(columns, /\b(email|customerEmail|name|customerName|phone|verifiedEmail)\b/);
  assert.match(run('return 1', 'customer_account_report'), /\(query failed\)/);
});
