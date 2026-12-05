#!/usr/bin/env node
// "Is this main commit a merge whose content was already verified on its PR?"
//
// After a pull request is merged, CI runs again on the merge commit M. When M has
// two parents and its TREE is byte-identical to its second parent H (the PR head:
// the PR branch already contained main, so merging changed no file), the code on
// main is exactly the code whose five required checks ran on the pull request.
// Running them again is a second full run of the same files. This module decides
// that, from the GitHub API only (no git history needed):
//
//   M = GET /repos/{repo}/commits/{M}   two parents, tree T
//   H = GET /repos/{repo}/commits/{H}   tree must equal T
//   GET /repos/{repo}/commits/{H}/check-runs   the five required checks green
//                                              (tools/deploy/lib/check-runs.js,
//                                              GitHub Actions app only)
//
// Anything else (one parent, a squash, a different tree, a red or missing check,
// an API error) is NOT verified, and the caller runs the full job.
//
// Used by tools/ci/scope.js (CI, push to main) and by the deploy gate:
//   node tools/ci/verified-merge.js --gate <sha>
// prints which PR head a quick merge run relied on (the gate log records it) and
// exits 1 if <sha> is a tree-identical merge whose head is NOT green.
'use strict';
const { evaluate, REQUIRED_CHECKS } = require('../deploy/lib/check-runs');

// Pure decision over the three API answers.
function decide({ merge, head, headChecks, required = REQUIRED_CHECKS }) {
  if (!merge || !Array.isArray(merge.parents)) return { verified: false, reason: 'merge commit not readable' };
  if (merge.parents.length !== 2) return { verified: false, reason: `not a two-parent merge (${merge.parents.length} parent(s))` };
  const headSha = merge.parents[1] && merge.parents[1].sha;
  const mergeTree = merge.commit && merge.commit.tree && merge.commit.tree.sha;
  if (!headSha || !mergeTree) return { verified: false, reason: 'merge commit has no second parent or tree' };
  if (!head || head.sha !== headSha) return { verified: false, headSha, reason: 'PR head commit not readable' };
  const headTree = head.commit && head.commit.tree && head.commit.tree.sha;
  if (headTree !== mergeTree) return { verified: false, headSha, tree: false, reason: `tree differs from the PR head ${headSha.slice(0, 7)} (main moved after the PR was tested)` };
  const checks = evaluate(headChecks, required);
  if (!checks.ok) return { verified: false, headSha, tree: true, reason: `PR head ${headSha.slice(0, 7)} is not green: ${checks.problems.join('; ')}` };
  return { verified: true, headSha, tree: true, reason: `same tree as PR head ${headSha} whose five required checks succeeded` };
}

async function getJson(fetchImpl, url, token) {
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`GET ${url.replace(/^https:\/\/api\.github\.com/, '')} answered ${res.status}`);
  return res.json();
}

// All check runs of a commit (paginated, so a truncated page can never read as green).
async function allCheckRuns(fetchImpl, base, sha, token) {
  const runs = [];
  let total = 0;
  for (let page = 1; page <= 10; page++) {
    const r = await getJson(fetchImpl, `${base}/commits/${sha}/check-runs?per_page=100&page=${page}`, token);
    total = r.total_count;
    runs.push(...(r.check_runs || []));
    if (runs.length >= total || (r.check_runs || []).length === 0) break;
  }
  return { total_count: total, check_runs: runs };
}

async function verifyMerge({ repo, sha, token, fetchImpl = globalThis.fetch, api = 'https://api.github.com' }) {
  const base = `${api}/repos/${repo}`;
  try {
    const merge = await getJson(fetchImpl, `${base}/commits/${sha}`, token);
    if (!Array.isArray(merge.parents) || merge.parents.length !== 2) return decide({ merge });
    const headSha = merge.parents[1].sha;
    const [head, headChecks] = await Promise.all([
      getJson(fetchImpl, `${base}/commits/${headSha}`, token),
      allCheckRuns(fetchImpl, base, headSha, token),
    ]);
    return decide({ merge, head, headChecks });
  } catch (e) {
    return { verified: false, reason: `could not check (${e.message}): run the full job` };
  }
}

async function main(argv) {
  const [flag, sha] = argv;
  if (flag !== '--gate' || !/^[0-9a-f]{40}$/.test(sha || '')) {
    console.error('usage: node tools/ci/verified-merge.js --gate <40-hex sha>');
    return 2;
  }
  const repo = process.env.REPO || process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const r = await verifyMerge({ repo, sha, token });
  if (r.verified) {
    console.log(`verified merge: ${sha} has the same tree as PR head ${r.headSha}; that head's five required checks succeeded.`);
    console.log(`referenced head sha: ${r.headSha}`);
    return 0;
  }
  if (r.tree === true) {
    console.error(`Error: ${sha} is a tree-identical merge of ${r.headSha}, but ${r.reason}`);
    return 1;
  }
  console.log(`not a verified merge (${r.reason}): the five checks above are the full run on ${sha} itself.`);
  return 0;
}

module.exports = { decide, verifyMerge, allCheckRuns };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}
