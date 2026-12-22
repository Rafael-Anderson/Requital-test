#!/usr/bin/env node
// Root CLAUDE.md size guardrail. The file loads in every Claude Code session, so
// it stays under 200 lines and 20 KB. It once grew to 1,000 lines and 420 KB.
// Over the limit: move the text to a path-scoped file in .claude/rules/ or to
// docs/, do not raise the limit.
//
// It also checks what keeps the split working: every rule file has a `paths:`
// list (one without it loads in every session too), root CLAUDE.md has no
// @import (imports load at launch as well), and the files it names exist.
//
//   node tools/check-claude-md.js              check the repo
//   node tools/check-claude-md.js --self-test  prove the checks can fail
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_LINES = 200;
const MAX_BYTES = 20 * 1024;

const stripCode = (text) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

function rootProblems(text) {
  const out = [];
  const lines = text.replace(/\n$/, '').split('\n').length;
  const bytes = Buffer.byteLength(text);
  if (lines >= MAX_LINES) out.push(`CLAUDE.md has ${lines} lines (limit: under ${MAX_LINES})`);
  if (bytes >= MAX_BYTES) out.push(`CLAUDE.md is ${bytes} bytes (limit: under ${MAX_BYTES})`);
  for (const m of stripCode(text).matchAll(/(?:^|\s)@(\.{0,2}[\w~/-][\w./-]*\.\w+)/g))
    out.push(`CLAUDE.md imports ${m[1]}, which loads in every session`);
  return out;
}

function ruleProblems(name, text) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return front && /^paths:\s*\r?\n\s+- \S/m.test(front[1])
    ? []
    : [`${name} has no \`paths:\` list, so it loads in every session`];
}

// Repo paths written in backticks: docs/..., .claude/..., tools/....
function missingFiles(text, exists) {
  const out = [];
  for (const m of text.matchAll(/`((?:docs|\.claude|tools|deploy)\/[\w./-]+)`/g))
    if (!exists(m[1])) out.push(`CLAUDE.md names ${m[1]}, which does not exist`);
  return out;
}

function selfTest() {
  const cases = [
    ['short file passes', rootProblems('# x\n').length === 0],
    ['199 lines pass', rootProblems('x\n'.repeat(199)).length === 0],
    ['200 lines fail', rootProblems('x\n'.repeat(200)).length === 1],
    ['20 KB on one line fails', rootProblems('x'.repeat(MAX_BYTES)).length === 1],
    ['bytes are counted, not characters', rootProblems('\u0648'.repeat(MAX_BYTES / 2)).length === 1],
    ['an import fails', rootProblems('see @docs/runbook.md\n').length === 1],
    ['an import in code passes', rootProblems('`@docs/runbook.md`\n').length === 0],
    ['a rule with paths passes', ruleProblems('a', '---\npaths:\n  - "x/**"\n---\n').length === 0],
    ['a rule without paths fails', ruleProblems('a', '# Rule\n').length === 1],
    ['a rule with an empty list fails', ruleProblems('a', '---\npaths:\n---\n').length === 1],
    ['a missing file fails', missingFiles('`docs/nope.md`', () => false).length === 1],
  ];
  const bad = cases.filter(([, ok]) => !ok);
  for (const [name] of bad) console.error(`self-test failed: ${name}`);
  if (bad.length) process.exit(1);
  console.log(`check-claude-md self-test: ${cases.length} cases OK`);
}

function main() {
  const root = path.join(__dirname, '..');
  const text = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
  const problems = [
    ...rootProblems(text),
    ...missingFiles(text, (p) => fs.existsSync(path.join(root, p))),
  ];
  const rules = path.join(root, '.claude', 'rules');
  for (const f of fs.readdirSync(rules).filter((n) => n.endsWith('.md')))
    problems.push(...ruleProblems(`.claude/rules/${f}`, fs.readFileSync(path.join(rules, f), 'utf8')));
  if (problems.length) {
    for (const p of problems) console.error(p);
    console.error('\nMove detail to .claude/rules/ (path-scoped) or docs/. See the header of tools/check-claude-md.js.');
    process.exit(1);
  }
  console.log('check-claude-md: OK');
}

if (process.argv.includes('--self-test')) selfTest();
else main();
