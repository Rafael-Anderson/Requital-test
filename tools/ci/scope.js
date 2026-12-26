#!/usr/bin/env node
// Does this CI job need to run for this change? Each of the five required jobs in
// .github/workflows/ci.yml calls this as its first step and gates every later step
// on the answer. A job that is not needed still RUNS (one quick step) and so still
// reports its check name as successful: a job skipped with `if:` would report
// "skipped", which the deploy gate (and any reviewer) must not read as green.
//
//   node tools/ci/scope.js <backend|admin|storefront|guardrails|e2e>
//
// Writes `run=true|false` and `reason=...` to $GITHUB_OUTPUT. Fails SAFE: any
// doubt (unknown event, no file list, an API or git error) means run=true.
//
// pull_request: the files the PR changes = `git diff HEAD^1 HEAD` on the merge
//   ref GitHub tests (checkout with fetch-depth: 2), matched against RULES below.
// push (main): run=false only for a verified merge (tools/ci/verified-merge.js:
//   the merge commit's tree equals the PR head's, whose five checks were green);
//   otherwise every job runs in full.
'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');
const { verifyMerge } = require('./verified-merge');

const JOBS = ['backend', 'admin', 'storefront', 'guardrails', 'e2e'];

// Documentation never needs an app job: any *.md file, docs/ and brand/.
const isDocs = (f) => /\.md$/i.test(f) || f.startsWith('docs/') || f.startsWith('brand/');
// Changing CI itself runs everything. The phone app's own workflow is not part of it.
const runsAll = (f) => (f.startsWith('.github/workflows/') && f !== '.github/workflows/mobile.yml') || f.startsWith('tools/ci/');
const LINT_BASELINE = 'tools/check-lint-baseline.js';

// Which files each job tests. Cross-app reads are listed on purpose: backend's
// order-sources.spec.ts compares the admin and storefront mirrors, the e2e guard
// of the theme settings reads the builder's own list in admin/lib/theme, and the storefront's
// CurrencySymbol test compares admin's Dirham path, and its old-url-fallback
// test compares the backend's redirect route segments, and lib/csp-tabby.test.ts
// checks the admin CSP does not allow Tabby.
// admin's product-tags test compares its slugify and tag-limit mirrors with the backend.
// admin's native test compares its link rule with the phone app's own start screen script.
// The shopper texts (i18n/) are checked by a unit test of each of the two apps that use them.
const RULES = {
  backend: (f) => f.startsWith('backend/') || f === 'admin/lib/order-sources.ts' || f === 'storefront/lib/order-sources.ts' || f.startsWith('i18n/') || f === 'tools/arabic-texts.js' || f === LINT_BASELINE,
  admin: (f) => f.startsWith('admin/') || f.startsWith('storefront/') || f === 'backend/src/common/slugify.ts' || f === 'backend/src/products/product-tags.ts' || f === 'mobile/www/start.js' || f === LINT_BASELINE,
  storefront: (f) => f.startsWith('storefront/') || f === 'admin/lib/dirham-symbol.ts' || f === 'backend/src/url-redirects/redirect-rules.ts' || f === 'admin/next.config.ts' || f.startsWith('i18n/') || f === 'tools/arabic-texts.js' || f === LINT_BASELINE,
  e2e: (f) => /^(backend|admin|storefront|e2e)\//.test(f),
};

// Pure: the decision for one job and a list of changed files.
function jobNeeded(job, files) {
  if (!JOBS.includes(job)) throw new Error(`unknown job: ${job}`);
  if (job === 'guardrails') return { run: true, reason: 'guardrails always run' };
  if (!Array.isArray(files) || files.length === 0) return { run: true, reason: 'changed files unknown: run in full' };
  const all = files.find(runsAll);
  if (all) return { run: true, reason: `CI itself changed (${all})` };
  const code = files.filter((f) => !isDocs(f));
  if (code.length === 0) return { run: false, reason: 'documentation only' };
  const hit = code.find(RULES[job]);
  if (hit) return { run: true, reason: `relevant change: ${hit}` };
  return { run: false, reason: `no relevant changes for ${job}` };
}

function changedFiles() {
  const out = execFileSync('git', ['diff', '--name-only', 'HEAD^1', 'HEAD'], { encoding: 'utf8' });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

async function decide(job, env = process.env, deps = {}) {
  const event = env.GITHUB_EVENT_NAME;
  if (event === 'pull_request') {
    let files;
    try {
      files = (deps.changedFiles || changedFiles)();
    } catch (e) {
      return { run: true, reason: `could not list changed files (${e.message}): run in full` };
    }
    return jobNeeded(job, files);
  }
  if (event === 'push') {
    const v = await (deps.verifyMerge || verifyMerge)({
      repo: env.GITHUB_REPOSITORY,
      sha: env.GITHUB_SHA,
      token: env.GH_TOKEN || env.GITHUB_TOKEN,
    });
    if (v.verified) return { run: false, reason: `verified merge: ${v.reason}`, headSha: v.headSha };
    return { run: true, reason: `full run on main: ${v.reason}` };
  }
  return { run: true, reason: `event ${event || 'unknown'}: run in full` };
}

async function main() {
  const job = process.argv[2];
  let d;
  try {
    d = await decide(job);
  } catch (e) {
    d = { run: true, reason: `scope error (${e.message}): run in full` };
  }
  const reason = String(d.reason).replace(/[\r\n]+/g, ' ').slice(0, 500);
  console.log(`${job}: run=${d.run} (${reason})`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\nreason=${reason}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**${job}**: ${d.run ? 'runs' : 'not needed'}. ${reason}\n`);
  }
}

module.exports = { jobNeeded, decide, RULES, isDocs, JOBS };

if (require.main === module) main();
