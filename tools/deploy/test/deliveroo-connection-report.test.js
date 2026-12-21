'use strict';
// The one-time Deliveroo Retail connection test in the deploy report prints
// only the script's single result line, never anything else the script writes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(scriptOutput) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drooc-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\necho "$*" > "${dir}/args"\nprintf '%b' "${scriptOutput}"\n`, { mode: 0o755 });
  const script = `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    APP_DIR="${dir}"
    PATH="${bin}:$PATH"
    deliveroo_connection_report sandbox 101
  `;
  const r = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const args = fs.existsSync(path.join(dir, 'args')) ? fs.readFileSync(path.join(dir, 'args'), 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, args };
}

test('deliveroo connection report: prints only the result line', () => {
  const { out, args } = run('debug csec-secret tok-abc\\ndeliveroo sandbox connection test site 101: OK (HTTP 200)\\naccess_token=tok-abc\\n');
  assert.match(out, /deliveroo sandbox connection test site 101: OK \(HTTP 200\)/);
  assert.doesNotMatch(out, /csec|tok-abc|access_token/);
  assert.match(args, /scripts\/deliveroo-connection-test\.ts sandbox 101/);
});

test('deliveroo connection report: failures keep status and code; anything else is no result', () => {
  assert.match(run('deliveroo sandbox connection test site 101: FAIL (HTTP 403, invalid_credentials)\\n').out, /FAIL \(HTTP 403, invalid_credentials\)/);
  assert.match(run('deliveroo sandbox connection test site 101: FAIL (no response)\\n').out, /FAIL \(no response\)/);
  const odd = run('deliveroo sandbox connection test site 101: FAIL (HTTP 401, client_secret=csec)\\n').out;
  assert.match(odd, /deliveroo sandbox connection test site 101: FAIL \(no result\)/);
  assert.doesNotMatch(odd, /csec/);
});

test('deploy.sh runs the test only on the deploy that adds the script', () => {
  const src = fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.sh'), 'utf8');
  assert.match(src, /backend\/scripts\/deliveroo-connection-test\.ts\) CONNECTION_TEST_NEW=1/);
  assert.match(src, /if \[ "\$CONNECTION_TEST_NEW" = 1 \]; then deliveroo_connection_report sandbox 101/);
});
