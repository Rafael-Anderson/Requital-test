'use strict';
// The one-time Deliveroo auth check in the deploy report prints only the
// script's single result line, never anything else the script writes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(scriptOutput) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droo-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\necho "$*" > "${dir}/args"\nprintf '%b' "${scriptOutput}"\n`, { mode: 0o755 });
  const script = `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    APP_DIR="${dir}"
    PATH="${bin}:$PATH"
    deliveroo_auth_report sandbox
  `;
  const r = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const args = fs.existsSync(path.join(dir, 'args')) ? fs.readFileSync(path.join(dir, 'args'), 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, args };
}

test('deliveroo auth report: prints only the result line', () => {
  const { out, args } = run('debug csec-secret tok-abc\\ndeliveroo sandbox auth: OK (HTTP 200, token received)\\naccess_token=tok-abc\\n');
  assert.match(out, /deliveroo sandbox auth: OK \(HTTP 200, token received\)/);
  assert.doesNotMatch(out, /csec|tok-abc|access_token/);
  assert.match(args, /scripts\/deliveroo-auth-check\.ts sandbox/);
});

test('deliveroo auth report: a failure line keeps status and code; anything else is no result', () => {
  assert.match(run('deliveroo sandbox auth: FAIL (HTTP 401, invalid_client)\\n').out, /FAIL \(HTTP 401, invalid_client\)/);
  const odd = run('deliveroo sandbox auth: FAIL (HTTP 401, client_secret=csec)\\n').out;
  assert.match(odd, /deliveroo sandbox auth: FAIL \(no result\)/);
  assert.doesNotMatch(odd, /csec/);
});

test('deploy.sh runs the check only for the deploy that adds the Deliveroo Retail migration', () => {
  const src = fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.sh'), 'utf8');
  assert.match(src, /case "\$PENDING" in \*20261226100000_deliveroo_retail\*\) deliveroo_auth_report sandbox/);
});
