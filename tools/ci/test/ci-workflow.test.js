'use strict';
// Structural guarantees of .github/workflows/ci.yml that keep the minute cuts safe.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../../..');
const CI = fs.readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8');
const DEPLOY = fs.readFileSync(path.join(REPO, '.github/workflows/deploy.yml'), 'utf8');
const JOBS = ['backend', 'admin', 'storefront', 'guardrails', 'e2e'];

function jobBlock(name) {
  const m = CI.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z0-9_-]+:\\s*$|(?![\\s\\S]))`, 'm'));
  assert.ok(m, `job ${name} not found`);
  return m[1];
}
function steps(block) {
  return block.split('    steps:\n')[1].split(/^(?=      - )/m).slice(1);
}

test('every job scopes itself first and gates every later step on the answer', () => {
  for (const job of JOBS) {
    const s = steps(jobBlock(job));
    assert.match(s[0], /actions\/checkout@v4/, job);
    assert.match(s[0], /fetch-depth: 2/, job);
    assert.match(s[1], new RegExp(`node tools/ci/scope\\.js ${job}\\b`), job);
    assert.match(s[1], /id: scope/);
    assert.match(s[2], /if: steps\.scope\.outputs\.run != 'true'/, `${job}: the not-needed step`);
    for (const step of s.slice(3)) {
      assert.match(step, /\n {8}if: (.* && )?steps\.scope\.outputs\.run == 'true'/, `${job}: an ungated step:\n${step}`);
    }
  }
});

test('no job is skipped by a job-level if (a skipped job does not report green)', () => {
  for (const job of JOBS) assert.doesNotMatch(jobBlock(job), /^ {4}if:/m, job);
});

test('no service containers (they start before the scope step); MySQL is started only when needed', () => {
  assert.doesNotMatch(CI, /^ {4}services:/m);
  for (const job of ['backend', 'e2e']) assert.match(jobBlock(job), /Start MySQL \(preinstalled on the runner\)\n {8}if: steps\.scope\.outputs\.run == 'true'/);
});

test('every job has a timeout', () => {
  for (const job of JOBS) assert.match(jobBlock(job), /^ {4}timeout-minutes: \d+$/m, job);
});

test('concurrency cancels superseded pull request runs and never a run on main', () => {
  assert.match(CI, /group: ci-\$\{\{ github\.event_name \}\}-\$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.number \|\| github\.sha \}\}/);
  assert.match(CI, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});

test('the workflow token can read commits and check runs only', () => {
  assert.match(CI, /^permissions:\n {2}contents: read\n {2}checks: read\n/m);
});

test('the deploy gate records the PR head a quick merge run relied on', () => {
  assert.match(DEPLOY, /node tools\/ci\/verified-merge\.js --gate "\$SHA"/);
  const gate = DEPLOY.split('\n  deploy:\n')[0];
  assert.ok(gate.indexOf('tools/deploy/lib/check-runs.js') < gate.indexOf('tools/ci/verified-merge.js'), 'after the five-checks step');
});
