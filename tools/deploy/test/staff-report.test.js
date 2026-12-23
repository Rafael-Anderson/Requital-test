'use strict';
// The read-only staff report prints shop ids, roles and counts, and its queries
// never select anything that identifies a person.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(body) {
  const r = cp.spawnSync('bash', ['-c', `. "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1\ndb_query() { ${body}; }\nstaff_report now`], { encoding: 'utf8' });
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
