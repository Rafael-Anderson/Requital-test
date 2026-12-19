'use strict';
// The read-only scan AI report: says whether each AI-reader setting is set and
// where, never its value, and prints scans by outcome as counts and sums only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

// db_query is replaced by a bash function answering from a fixed table, so no
// database is needed: the test pins what the report asks and what it prints.
function run({ env, platformSet = [], usageRows = '', hasTable = true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scanrep-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  fs.writeFileSync(path.join(dir, 'backend/.env'), env);
  const setList = platformSet.map((n) => `'${n}'`).join(' ');
  const script = `
    . "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1
    APP_DIR="${dir}"
    db_query() {
      case "$1" in
        *"FROM platformsetting WHERE name = "*)
          for n in ${setList || "''"}; do case "$1" in *"name = '$n'"*) echo 1; return 0;; esac; done
          echo 0 ;;
        *"information_schema.tables"*) echo ${hasTable ? 1 : 0} ;;
        *"FROM scanaiusage"*) printf '%b' "${usageRows}" ;;
        *) return 1 ;;
      esac
    }
    scan_ai_report now
  `;
  const r = cp.spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('scan ai report: names where each setting comes from and never prints a value', () => {
  const out = run({
    env: 'ANTHROPIC_API_KEY=sk-ant-api03-SECRETVALUE\nSCAN_AI_MODEL=claude-haiku-5-5\nOTHER=1\n',
    platformSet: ['SCAN_AI_INPUT_USD_PER_MTOK'],
    usageRows: 'ok\\timage\\t3\\t15000\\t2400\\t0.002700\\t2026-12-14 10:00\\t2026-12-16 09:00\\n',
  });
  assert.match(out, /ANTHROPIC_API_KEY: backend\/\.env/);
  assert.match(out, /SCAN_AI_MODEL: backend\/\.env/);
  assert.match(out, /SCAN_AI_INPUT_USD_PER_MTOK: platform admin setting \(overrides \.env\)/);
  assert.match(out, /SCAN_AI_OUTPUT_USD_PER_MTOK: unset \(code default\)/);
  assert.match(out, /ok image 3 15000 2400 0\.002700 2026-12-14 10:00 2026-12-16 09:00/);
  assert.doesNotMatch(out, /SECRETVALUE|sk-ant|claude-haiku-5-5/);
});

test('scan ai report: an empty key line counts as unset; no rows and no table say so', () => {
  let out = run({ env: 'ANTHROPIC_API_KEY=\n' });
  assert.match(out, /ANTHROPIC_API_KEY: unset \(code default\)/);
  assert.match(out, /\(none\)/);
  out = run({ env: '', hasTable: false });
  assert.match(out, /no scanaiusage table yet/);
});
