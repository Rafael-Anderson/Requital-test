'use strict';
// The read-only integration switch report: says where each switch comes from
// and whether backend/.env turns noon on, never a value.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run({ env, platformSet = [], pm2Env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swrep-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  fs.writeFileSync(path.join(dir, 'backend/.env'), env);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const jlist = JSON.stringify([{ name: 'requital-backend', pm2_env: { env: pm2Env } }]);
  fs.writeFileSync(path.join(bin, 'pm2'), `#!/usr/bin/env bash\nprintf '%s' '${jlist}'\n`, { mode: 0o755 });
  const setList = platformSet.map((n) => `'${n}'`).join(' ');
  const script = `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    APP_DIR="${dir}"
    PM2_BACKEND=requital-backend
    PATH="${bin}:$PATH"
    db_query() {
      case "$1" in
        *"FROM platformsetting WHERE name = "*)
          for n in ${setList || "''"}; do case "$1" in *"name = '$n'"*) echo 1; return 0;; esac; done
          echo 0 ;;
        *) return 1 ;;
      esac
    }
    integration_switch_report now
  `;
  const r = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('integration switch report: unset everywhere says so', () => {
  const out = run({ env: 'OTHER=1\n' });
  assert.match(out, /NOON_MARKETPLACE_ENABLED: unset/);
  assert.match(out, /DELIVEROO_ENVIRONMENT: unset/);
  assert.match(out, /noon switch on in backend\/\.env: no/);
});

test('integration switch report: names the source and never prints a value', () => {
  const out = run({
    env: 'NOON_MARKETPLACE_ENABLED=1\n',
    platformSet: ['DELIVEROO_ENVIRONMENT'],
  });
  assert.match(out, /NOON_MARKETPLACE_ENABLED: backend\/\.env/);
  assert.match(out, /noon switch on in backend\/\.env: yes/);
  assert.match(out, /DELIVEROO_ENVIRONMENT: platform admin setting \(overrides \.env\)/);
  assert.doesNotMatch(out, /=1|production|sandbox/);
});

test('integration switch report: a value only in the pm2 environment is reported', () => {
  const out = run({ env: '', pm2Env: { NOON_MARKETPLACE_ENABLED: 'secret-ish-value' } });
  assert.match(out, /NOON_MARKETPLACE_ENABLED: backend process environment/);
  assert.doesNotMatch(out, /secret-ish-value/);
});
