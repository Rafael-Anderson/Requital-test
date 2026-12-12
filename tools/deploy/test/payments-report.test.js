'use strict';
// The read-only payments report's log summary: parsed fields only, last 30 days,
// never the line itself (a gateway message or a customer value must not leak).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payrep-'));
  const log = path.join(dir, 'backend-out.log');
  fs.writeFileSync(log, lines.join('\n') + '\n');
  fs.writeFileSync(
    path.join(dir, 'pm2'),
    `#!/bin/bash\necho '[{"name":"requital-backend","pm2_env":{"pm_out_log_path":"${log}"}}]'\n`,
    { mode: 0o755 },
  );
  const r = cp.spawnSync(
    'bash',
    ['-c', `. "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1; gateway_failure_log_summary`],
    { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PM2_BACKEND: 'requital-backend' } },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('payments report: counts failures by shop, gateway and error, prints no line content', () => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 40 * 86400000).toISOString();
  const out = run([
    JSON.stringify({ level: 'error', timestamp: now, message: 'order #9: payment session could not be created', orderId: 9, shopId: 4, gateway: 'nomod', errorClass: 'HttpException', status: 401, customerName: 'SECRET NAME' }),
    JSON.stringify({ level: 'error', timestamp: now, message: 'order #10: payment session could not be created', orderId: 10, shopId: 4, gateway: 'nomod', errorClass: 'HttpException', status: 401 }),
    JSON.stringify({ level: 'warn', timestamp: now, message: 'payment credentials rejected by provider', shopId: 4, provider: 'nomod' }),
    JSON.stringify({ level: 'error', timestamp: old, message: 'order #1: payment session could not be created', shopId: 7, gateway: 'stripe', errorClass: 'X' }),
    'not json: payment session could not be created sk_live_secret',
  ]);
  assert.match(out, /session_failed 4 nomod HttpException 401 - 2 /);
  assert.match(out, /key_rejected 4 nomod - - - 1 /);
  assert.doesNotMatch(out, / 7 stripe /, 'older than 30 days');
  assert.doesNotMatch(out, /SECRET NAME|sk_live_secret|order #/);
});

test('payments report: no matching lines says so', () => {
  assert.match(run(['{"message":"hello"}']), /\(none\)/);
});
