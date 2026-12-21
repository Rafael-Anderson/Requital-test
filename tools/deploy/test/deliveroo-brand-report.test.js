'use strict';
// The one-time Deliveroo Get Site Brand ID lookup in the deploy report prints
// only the script's single result line, never anything else the script writes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(scriptOutput) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'droob-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\necho "$*" > "${dir}/args"\nprintf '%b' "${scriptOutput}"\n`, { mode: 0o755 });
  const script = `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    APP_DIR="${dir}"
    PATH="${bin}:$PATH"
    deliveroo_brand_report sandbox 101
  `;
  const r = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const args = fs.existsSync(path.join(dir, 'args')) ? fs.readFileSync(path.join(dir, 'args'), 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, args };
}

test('deliveroo brand report: prints only the result line', () => {
  const { out, args } = run('debug csec-secret tok-abc\\ndeliveroo sandbox brand lookup site 101: FOUND brand abc-123 (HTTP 200)\\naccess_token=tok-abc\\n');
  assert.match(out, /deliveroo sandbox brand lookup site 101: FOUND brand abc-123 \(HTTP 200\)/);
  assert.doesNotMatch(out, /csec|tok-abc|access_token/);
  assert.match(args, /scripts\/deliveroo-brand-lookup\.ts sandbox 101/);
});

test('deliveroo brand report: not found and failures keep status and code; anything else is no result', () => {
  assert.match(run('deliveroo sandbox brand lookup site 101: NOT FOUND (HTTP 404, not_found)\\n').out, /NOT FOUND \(HTTP 404, not_found\)/);
  assert.match(run('deliveroo sandbox brand lookup site 101: FAIL (HTTP 401, unauthorized)\\n').out, /FAIL \(HTTP 401, unauthorized\)/);
  assert.match(run('deliveroo sandbox brand lookup site 101: FAIL (auth)\\n').out, /FAIL \(auth\)/);
  const odd = run('deliveroo sandbox brand lookup site 101: FAIL (HTTP 401, client_secret=csec)\\n').out;
  assert.match(odd, /deliveroo sandbox brand lookup site 101: FAIL \(no result\)/);
  assert.doesNotMatch(odd, /csec/);
});

test('deploy.sh runs the lookup only on the deploy that adds the lookup script', () => {
  const src = fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.sh'), 'utf8');
  assert.match(src, /backend\/scripts\/deliveroo-brand-lookup\.ts\) BRAND_LOOKUP_NEW=1/);
  assert.match(src, /if \[ "\$BRAND_LOOKUP_NEW" = 1 \]; then deliveroo_brand_report sandbox 101/);
});
