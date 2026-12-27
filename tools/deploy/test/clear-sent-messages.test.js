'use strict';
// The text of sent messages is removed once, on the release that adds the script, and
// only its counts reach the log.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run(scriptOutput) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csm-'));
  fs.mkdirSync(path.join(dir, 'backend'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\nprintf '%b' "${scriptOutput}"\n`, { mode: 0o755 });
  const r = cp.spawnSync(
    'bash',
    ['-c', `. "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1; APP_DIR="${dir}"; PATH="${bin}:$PATH"; clear_sent_messages`],
    { encoding: 'utf8' },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('only the counts are printed', () => {
  const out = run('Hello someone@example.com\\nsent messages before: sent=5 sentWithText=3\\nsent messages cleared: rows=3 batches=1\\nsent messages after: sent=5 sentWithText=0\\nsent messages before: body=Dear someone\\n');
  assert.match(out, /before: sent=5 sentWithText=3/);
  assert.match(out, /cleared: rows=3 batches=1/);
  assert.doesNotMatch(out, /someone/);
});

test('a failure says so', () => {
  assert.match(run('sent messages: FAIL (Error)\\n'), /FAIL \(Error\)/);
  assert.match(run(''), /no result/);
});

test('deploy.sh runs it once, never on a resumed run (which made no backup)', () => {
  const src = fs.readFileSync(path.join(DEPLOY_DIR, 'deploy.sh'), 'utf8');
  assert.match(src, /backend\/scripts\/clear-sent-messages\.ts\) CLEAR_SENT_NEW=1/);
  assert.match(src, /"\$CLEAR_SENT_NEW" = 1 \] && \[ "\$RESUME" = 0 \]; then clear_sent_messages/);
  assert.ok(src.indexOf('restore drill: OK') < src.indexOf('then clear_sent_messages'));
});
