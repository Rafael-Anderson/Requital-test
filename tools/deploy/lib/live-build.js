#!/usr/bin/env node
'use strict';
// Build-verification gate (deploy step 11): proves the LIVE Next app serves the
// build this deploy just produced, not an older one.
//
// Deploy run 45 rebuilt admin in place and Turbopack's persistent build cache
// (.next/cache, on by default in Next 16.3) handed back the PREVIOUS commit's
// CSS: new JS, stale CSS, every health check green. This gate checks what a
// browser would load:
//   1. every /_next/static/*.css and *.js the live HTML references exists in
//      the just-built output (<app>/.next/static);
//   2. the live HTML carries the BUILD_ID of that output;
//   3. that BUILD_ID is the one this deploy built (recorded right after the build);
//   4. at least one CSS and one JS reference were found (an empty page proves nothing).
//
// CLI (live HTML on stdin):
//   node live-build.js <label> <app .next dir> <expected BUILD_ID>
// Prints the evidence; exit 0 = verified, 1 = mismatch, 2 = usage error.
const fs = require('fs');
const path = require('path');

const REF_RE = /\/_next\/static\/([A-Za-z0-9_\-./~@%]+?\.(?:css|js))(?=[^A-Za-z0-9_\-./~@%]|$)/g;

// Unique asset paths (relative to .next/static) referenced by the HTML. The RSC
// payload escapes quotes (\"), so a reference may end at a backslash.
function extractAssetRefs(html) {
  const refs = new Set();
  for (const m of String(html).matchAll(REF_RE)) refs.add(m[1]);
  return [...refs].sort();
}

function safeRef(ref) {
  return !ref.split('/').some((p) => p === '..' || p === '.' || p === '') && !ref.startsWith('/');
}

// Pure check. `exists(ref)` answers whether .next/static/<ref> exists.
function checkLiveBuild({ html, liveBuildId, expectedBuildId, exists }) {
  const refs = extractAssetRefs(html);
  const problems = [];
  const missing = [];
  const unsafe = refs.filter((r) => !safeRef(r));
  for (const r of unsafe) problems.push(`unsafe asset reference: ${r}`);
  for (const r of refs.filter(safeRef)) if (!exists(r)) missing.push(r);
  if (missing.length) problems.push(`${missing.length} referenced asset(s) are not in the built output`);
  const css = refs.filter((r) => r.endsWith('.css')).length;
  const js = refs.filter((r) => r.endsWith('.js')).length;
  if (css === 0) problems.push('the live HTML references no CSS chunk');
  if (js === 0) problems.push('the live HTML references no JS chunk');
  if (!liveBuildId) problems.push('the built output has no BUILD_ID');
  else if (!String(html).includes(liveBuildId)) problems.push(`the live HTML does not carry BUILD_ID ${liveBuildId}`);
  if (expectedBuildId && liveBuildId && liveBuildId !== expectedBuildId) {
    problems.push(`.next/BUILD_ID is ${liveBuildId}, but this deploy built ${expectedBuildId}`);
  }
  return { ok: problems.length === 0, refs, css, js, missing, problems };
}

function main(argv) {
  const [label, nextDir, expected] = argv;
  if (!label || !nextDir) {
    console.error('usage: live-build.js <label> <app .next dir> <expected BUILD_ID>');
    return 2;
  }
  const html = fs.readFileSync(0, 'utf8');
  let liveBuildId = '';
  try {
    liveBuildId = fs.readFileSync(path.join(nextDir, 'BUILD_ID'), 'utf8').trim();
  } catch {
    /* reported below */
  }
  const staticDir = path.join(nextDir, 'static');
  const r = checkLiveBuild({
    html,
    liveBuildId,
    expectedBuildId: expected || '',
    exists: (ref) => fs.existsSync(path.join(staticDir, ref)),
  });
  console.log(`${label}: BUILD_ID ${liveBuildId || '(none)'}; live HTML references ${r.css} CSS and ${r.js} JS chunk(s)`);
  if (r.ok) {
    console.log(`${label}: build verified (every referenced chunk is in the new output and the live HTML carries its BUILD_ID)`);
    return 0;
  }
  for (const p of r.problems) console.log(`${label}: MISMATCH: ${p}`);
  for (const m of r.missing.slice(0, 10)) console.log(`${label}:   missing /_next/static/${m}`);
  if (r.missing.length > 10) console.log(`${label}:   ... and ${r.missing.length - 10} more`);
  return 1;
}

module.exports = { extractAssetRefs, checkLiveBuild };

if (require.main === module) process.exit(main(process.argv.slice(2)));
