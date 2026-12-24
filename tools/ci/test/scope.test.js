'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { jobNeeded, decide, JOBS } = require('../scope');

const runFor = (files) => Object.fromEntries(JOBS.map((j) => [j, jobNeeded(j, files).run]));

test('docs only: guardrails runs, the four app jobs report "not needed"', () => {
  for (const files of [['README.md'], ['docs/runbook.md', 'CLAUDE.md'], ['brand/logo.svg'], ['storefront/CLAUDE.md', 'admin/AGENTS.md']]) {
    assert.deepEqual(runFor(files), { backend: false, admin: false, storefront: false, guardrails: true, e2e: false }, files.join(','));
    assert.equal(jobNeeded('backend', files).reason, 'documentation only');
  }
});

test('admin only: admin and e2e run; backend and storefront do not', () => {
  assert.deepEqual(runFor(['admin/app/orders/page.tsx']), { backend: false, admin: true, storefront: false, guardrails: true, e2e: true });
});

test('backend only: backend and e2e run', () => {
  assert.deepEqual(runFor(['backend/src/orders/orders.service.ts']), { backend: true, admin: false, storefront: false, guardrails: true, e2e: true });
});

test('storefront: storefront, admin (its registry tests read storefront source) and e2e run', () => {
  assert.deepEqual(runFor(['storefront/lib/seo.ts']), { backend: false, admin: true, storefront: true, guardrails: true, e2e: true });
});

test('cross-app mirrors pull in the app whose test reads them', () => {
  assert.equal(jobNeeded('backend', ['admin/lib/order-sources.ts']).run, true);
  assert.equal(jobNeeded('backend', ['storefront/lib/order-sources.ts']).run, true);
  assert.equal(jobNeeded('storefront', ['admin/lib/dirham-symbol.ts']).run, true);
  assert.equal(jobNeeded('admin', ['backend/src/common/slugify.ts']).run, true);
  assert.equal(jobNeeded('admin', ['backend/src/products/product-tags.ts']).run, true);
  assert.equal(jobNeeded('storefront', ['backend/src/url-redirects/redirect-rules.ts']).run, true);
  assert.equal(jobNeeded('storefront', ['admin/next.config.ts']).run, true);
  assert.equal(jobNeeded('storefront', ['admin/lib/other.ts']).run, false);
});

test('e2e-only and tooling changes', () => {
  assert.deepEqual(runFor(['e2e/tests/soft-404.spec.ts']), { backend: false, admin: false, storefront: false, guardrails: true, e2e: true });
  // Guardrail scripts and the deploy tooling are tested by the guardrails job.
  assert.deepEqual(runFor(['tools/check-page-width.js', 'tools/deploy/deploy.sh']), { backend: false, admin: false, storefront: false, guardrails: true, e2e: false });
  // The lint-baseline checker is run by every app job.
  assert.deepEqual(runFor(['tools/check-lint-baseline.js']), { backend: true, admin: true, storefront: true, guardrails: true, e2e: false });
});

test('changing CI itself runs everything, also next to docs', () => {
  for (const f of ['.github/workflows/ci.yml', 'tools/ci/scope.js']) {
    assert.deepEqual(runFor(['docs/x.md', f]), { backend: true, admin: true, storefront: true, guardrails: true, e2e: true }, f);
  }
});

test('the phone app has its own workflow: it needs none of the five jobs, except the script admin mirrors', () => {
  const none = { backend: false, admin: false, storefront: false, guardrails: true, e2e: false };
  assert.deepEqual(runFor(['mobile/android/app/build.gradle', '.github/workflows/mobile.yml']), none);
  assert.deepEqual(runFor(['mobile/www/start.js']), { ...none, admin: true });
});

test('fails safe: no file list, an empty list, or an unknown job', () => {
  assert.equal(jobNeeded('backend', undefined).run, true);
  assert.equal(jobNeeded('backend', []).run, true);
  assert.throws(() => jobNeeded('nope', ['a']));
});

test('a markdown file inside an app is documentation, code next to it is not', () => {
  assert.equal(jobNeeded('backend', ['backend/README.md']).run, false);
  assert.equal(jobNeeded('backend', ['backend/README.md', 'backend/src/x.ts']).run, true);
});

test('decide: pull_request uses the changed files; a git error runs in full', async () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request' };
  assert.equal((await decide('backend', env, { changedFiles: () => ['docs/a.md'] })).run, false);
  assert.equal((await decide('backend', env, { changedFiles: () => { throw new Error('no HEAD^1'); } })).run, true);
});

test('decide: push runs quickly only for a verified merge; otherwise in full', async () => {
  const env = { GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'a'.repeat(40) };
  const yes = await decide('backend', env, { verifyMerge: async () => ({ verified: true, headSha: 'b'.repeat(40), reason: 'same tree' }) });
  assert.equal(yes.run, false);
  assert.equal(yes.headSha, 'b'.repeat(40));
  const no = await decide('guardrails', env, { verifyMerge: async () => ({ verified: false, reason: 'tree differs' }) });
  assert.equal(no.run, true);
  // guardrails also reports quickly on a verified merge (nothing new to check)
  assert.equal((await decide('guardrails', env, { verifyMerge: async () => ({ verified: true, reason: 'x' }) })).run, false);
});

test('decide: any other event runs in full', async () => {
  assert.equal((await decide('admin', { GITHUB_EVENT_NAME: 'workflow_dispatch' })).run, true);
  assert.equal((await decide('admin', {})).run, true);
});

test('the real git diff of a merge ref lists only what the branch changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(dir, 'backend'));
  fs.writeFileSync(path.join(dir, 'backend/a.ts'), '1');
  git('add', '-A'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'pr');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs/x.md'), 'doc');
  git('add', '-A'); git('commit', '-qm', 'docs');
  git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(dir, 'backend/a.ts'), '2');
  git('commit', '-qam', 'main moved');
  git('merge', '-q', '--no-ff', '-m', 'merge ref', 'pr');
  const out = execFileSync('git', ['diff', '--name-only', 'HEAD^1', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(out, ['docs/x.md']);
  assert.equal(jobNeeded('backend', out).run, false);
  fs.rmSync(dir, { recursive: true, force: true });
});
