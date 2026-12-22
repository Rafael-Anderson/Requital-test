#!/usr/bin/env node
// PreToolUse guard for the Haiku helper sub-agents (.claude/agents/scout.md,
// runner.md, Explore.md). Claude Code passes the tool call as JSON on stdin;
// exit 2 blocks it and stderr is shown to the sub-agent.
//
//   node .claude/hooks/agent-bash-guard.js scout   read-only commands only
//   node .claude/hooks/agent-bash-guard.js runner  tests/builds, no git writes,
//                                                  no remotes, no VPS, no deploy
//
// It is a guard against a helper drifting, not a sandbox: the main model
// re-runs any reported failure itself before acting on it (CLAUDE.md, "House rules").
'use strict';

// Commands a read-only sweep needs. Anything else is refused for scout.
const SCOUT_COMMANDS = new Set([
  'grep', 'rg', 'egrep', 'fgrep', 'find', 'ls', 'cat', 'head', 'tail', 'wc', 'sed', 'awk',
  'sort', 'uniq', 'cut', 'tr', 'jq', 'tree', 'file', 'stat', 'du', 'pwd', 'echo', 'printf',
  'basename', 'dirname', 'realpath', 'diff', 'comm', 'nl', 'column', 'xargs', 'true', 'test',
  'git', 'curl', 'date',
]);
const SCOUT_GIT = new Set(['log', 'show', 'diff', 'status', 'grep', 'ls-files', 'blame', 'rev-parse', 'merge-base', 'ls-tree', 'cat-file', 'shortlog', 'describe']);

// Runner may run anything a test or build needs, except these.
const RUNNER_DENY = [
  [/\bgit\s+(?:-C\s+\S+\s+)?(add|commit|push|pull|fetch|remote|reset|checkout|switch|restore|merge|rebase|cherry-pick|revert|stash|tag|clean|config|am|apply|branch\s+-[dDmM])\b/, 'git writes and remotes are for the main model'],
  [/(^|[\s;&|(])(gh|ssh|scp|sftp|rsync|sudo|pm2)(\s|$)/, 'gh, ssh, the VPS and pm2 are off limits'],
  [/\btools\/deploy\b|deploy\.sh|rollback\.sh/, 'deploy tooling is off limits'],
  [/\bcurl\b[^|;&]*\s(-X\s*(POST|PUT|PATCH|DELETE)|-d\b|--data|-F\b|--form|-T\b|--upload-file)/i, 'only GET requests'],
  [/\bnpm\s+(install|i|add|uninstall|update|publish|version)\b/, 'npm install/publish changes the tree; npm ci is allowed'],
  [/\b(sed|perl)\s+(-[a-zA-Z]*i|--in-place)/, 'no in-place edits'],
  [/\brm\s+-[a-zA-Z]*r/, 'no recursive deletes'],
  [/\b(api\.github\.com|github\.com\/[^ ]+\/(pulls|actions))/, 'no GitHub API calls'],
];

function segments(cmd) {
  // Split on ; && || | and newlines, outside of quotes (good enough for a guard).
  const out = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      if ((c === '|' || c === '&') && cmd[i + 1] === c) i++;
      out.push(cur); cur = ''; continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

// A redirect that writes a file (> or >> to anything but /dev/null or a fd).
function writesFile(cmd) {
  const unquoted = cmd.replace(/'[^']*'|"[^"]*"/g, '');
  const re = /(\d?)>>?\s*(&\d|\/dev\/null|[^\s;&|]+)/g;
  let m;
  while ((m = re.exec(unquoted))) {
    const target = m[2];
    if (target.startsWith('&') || target === '/dev/null') continue;
    return target;
  }
  return null;
}

function checkScout(cmd) {
  const w = writesFile(cmd);
  if (w) return `scout is read-only: no redirect to ${w}`;
  if (/\$\(|`/.test(cmd.replace(/'[^']*'/g, ''))) return 'scout is read-only: no command substitution';
  for (const seg of segments(cmd)) {
    const words = seg.split(/\s+/).filter((x) => !/^[A-Z_][A-Z0-9_]*=/.test(x));
    const bin = (words[0] || '').replace(/^.*\//, '');
    if (!SCOUT_COMMANDS.has(bin)) return `scout is read-only: "${bin}" is not on the read-only list`;
    if (bin === 'git') {
      const sub = words.slice(1).find((x) => !x.startsWith('-') && x !== 'C' && !x.startsWith('/'));
      if (!SCOUT_GIT.has(sub)) return `scout is read-only: git ${sub} is not allowed`;
    }
    if (bin === 'sed' && /(^|\s)(-[a-zA-Z]*i|--in-place)/.test(seg)) return 'scout is read-only: no sed -i';
    if (bin === 'find' && /\s-(delete|exec|execdir|ok|fprint)/.test(seg)) return 'scout is read-only: no find -delete/-exec';
    if (bin === 'xargs' && !/\sxargs\s+(-[^\s]+\s+)*(grep|rg|cat|head|wc|ls)\b/.test(' ' + seg)) return 'scout is read-only: xargs only with grep/cat/head/wc/ls';
    if (bin === 'curl' && /\s(-o|-O|--output|-X|-d|--data|-F|--form|-T|--upload-file)\b/.test(seg)) return 'scout may only GET to stdout';
    if (bin === 'awk' && /system\(|print\s*>|getline/.test(seg)) return 'scout is read-only: no awk side effects';
  }
  return null;
}

function checkRunner(cmd) {
  for (const [re, why] of RUNNER_DENY) if (re.test(cmd)) return `runner: ${why}`;
  return null;
}

function check(mode, input) {
  if (!input || input.tool_name !== 'Bash') return null;
  const cmd = String((input.tool_input && input.tool_input.command) || '');
  if (mode === 'scout') return checkScout(cmd);
  if (mode === 'runner') return checkRunner(cmd);
  return `unknown guard mode ${mode}`;
}

module.exports = { check, segments, writesFile };

if (require.main === module) {
  const mode = process.argv[2];
  let raw = '';
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => {
    let input;
    try { input = JSON.parse(raw); } catch { process.stderr.write('Blocked: could not read hook input\n'); process.exit(2); }
    const why = check(mode, input);
    if (why) { process.stderr.write(`Blocked: ${why}\n`); process.exit(2); }
    process.exit(0);
  });
}
