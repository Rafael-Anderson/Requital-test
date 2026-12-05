'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { decide, verifyMerge } = require('../verified-merge');
const { REQUIRED_CHECKS } = require('../../deploy/lib/check-runs');

const M = 'a'.repeat(40);
const H = 'b'.repeat(40);
const BASE = 'c'.repeat(40);
const commit = (sha, tree, parents = []) => ({ sha, commit: { tree: { sha: tree } }, parents: parents.map((p) => ({ sha: p })) });
const green = (over = {}) => ({
  total_count: REQUIRED_CHECKS.length,
  check_runs: REQUIRED_CHECKS.map((name, i) => ({ id: i + 1, name, status: 'completed', conclusion: 'success', started_at: '2026-12-01T00:00:00Z', app: { slug: 'github-actions', id: 15368 }, ...(over[name] || {}) })),
});

test('verified: two parents, the same tree as the PR head, head five checks green', () => {
  const r = decide({ merge: commit(M, 'T', [BASE, H]), head: commit(H, 'T'), headChecks: green() });
  assert.equal(r.verified, true);
  assert.equal(r.headSha, H);
});

test('not verified: a different tree (main moved after the PR was tested)', () => {
  const r = decide({ merge: commit(M, 'T1', [BASE, H]), head: commit(H, 'T2'), headChecks: green() });
  assert.equal(r.verified, false);
  assert.equal(r.tree, false);
});

test('not verified: one parent (squash or direct push) or three parents', () => {
  assert.equal(decide({ merge: commit(M, 'T', [BASE]) }).verified, false);
  assert.equal(decide({ merge: commit(M, 'T', [BASE, H, 'd'.repeat(40)]) }).verified, false);
});

test('not verified: the head has a failed, pending, missing or spoofed check', () => {
  const name = REQUIRED_CHECKS[0];
  for (const checks of [
    green({ [name]: { conclusion: 'failure' } }),
    green({ [name]: { status: 'in_progress', conclusion: null } }),
    { total_count: 4, check_runs: green().check_runs.slice(1) },
    green({ [name]: { app: { slug: 'evil', id: 1 } } }),
  ]) {
    const r = decide({ merge: commit(M, 'T', [BASE, H]), head: commit(H, 'T'), headChecks: checks });
    assert.equal(r.verified, false);
    assert.equal(r.tree, true);
  }
});

test('verifyMerge reads the API and fails safe on an error', async () => {
  const answers = {
    [`/repos/o/r/commits/${M}`]: commit(M, 'T', [BASE, H]),
    [`/repos/o/r/commits/${H}`]: commit(H, 'T'),
    [`/repos/o/r/commits/${H}/check-runs?per_page=100&page=1`]: green(),
  };
  const fetchImpl = async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    const body = answers[url.replace('https://api.github.com', '')];
    return { ok: !!body, status: body ? 200 : 404, json: async () => body };
  };
  assert.equal((await verifyMerge({ repo: 'o/r', sha: M, token: 'tok', fetchImpl })).verified, true);
  const broken = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const r = await verifyMerge({ repo: 'o/r', sha: M, token: 'tok', fetchImpl: broken });
  assert.equal(r.verified, false);
  assert.match(r.reason, /could not check/);
});

test('verifyMerge pages through check runs so a long list is never read as truncated', async () => {
  const many = green();
  const extra = Array.from({ length: 150 }, (_, i) => ({ id: 1000 + i, name: `other ${i}`, status: 'completed', conclusion: 'success', app: { slug: 'github-actions', id: 15368 } }));
  const all = [...extra, ...many.check_runs];
  const fetchImpl = async (url) => {
    const u = url.replace('https://api.github.com', '');
    if (u === `/repos/o/r/commits/${M}`) return { ok: true, json: async () => commit(M, 'T', [BASE, H]) };
    if (u === `/repos/o/r/commits/${H}`) return { ok: true, json: async () => commit(H, 'T') };
    const page = Number(new URL(url).searchParams.get('page'));
    return { ok: true, json: async () => ({ total_count: all.length, check_runs: all.slice((page - 1) * 100, page * 100) }) };
  };
  assert.equal((await verifyMerge({ repo: 'o/r', sha: M, token: 'tok', fetchImpl })).verified, true);
});
