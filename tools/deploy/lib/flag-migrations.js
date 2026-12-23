#!/usr/bin/env node
// Finds feature flags that a release would switch ON for a shop by itself.
//
// Flags are switched on after the deploy, from Platform admin. A deploy compares
// every shop's effective flags before and after its migrations (matrix-diff.js)
// and stops half way when a new flag resolves true for anyone. That happened on
// 2026-12-23: a migration wrote one override row for the test shop, the dry-run
// passed, and the real deploy stopped at step 9 with the new backend built but
// not running. Two callers use this so it is caught earlier:
//
//   tools/check-flag-migrations.js   fails CI
//   deploy.sh step 5                 warns in the plan (and so in every dry-run)
//
// CLI (deploy.sh only; both apps' files are read from git, nothing is written):
//   node flag-migrations.js --repo <dir> --from <live sha> --to <pin> <migration>...
// Prints one "WARNING: ..." line per finding. Always exits 0 on readable input:
// it warns, the matrix gate decides.
//
// What counts, for one migration's SQL:
//   - any write to `shopfeatureoverride`. The gate compares that table's checksum
//     too, so even switching a flag off there stops the deploy;
//   - a `shop` column behind a registry key that is added with DEFAULT true, or
//     updated to a value that is not plainly false.
// And for the registry: a new key whose `default` is true.
// `planfeature` rows are fine: they only say a plan may have the feature.
'use strict';
const { execFileSync } = require('node:child_process');

const REGISTRY = 'backend/src/features/feature-keys.ts';
const MIGRATIONS = 'backend/prisma/migrations';

/** Blanks comments, keeps strings. Enough SQL for hand-written migrations. */
function stripSqlComments(sql) {
  return sql.replace(/('(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\/|--[^\n]*|#[^\n]*/g, (m, str) => str ?? ' ');
}

/** { key: { source, column, default } } from the source text of feature-keys.ts. */
function parseRegistry(src) {
  const start = src.indexOf('export const FEATURE_KEYS');
  if (start < 0) return {};
  const body = src.slice(start).replace(/\/\/[^\n]*/g, '');
  const out = {};
  const re = /(\w+):\s*\{\s*source:\s*'(column|table)',([\s\S]*?)\}/g;
  let m;
  while ((m = re.exec(body))) {
    const def = /\bdefault:\s*(\w+)/.exec(m[3]);
    out[m[1]] = {
      source: m[2],
      column: (/\bcolumn:\s*'(\w+)'/.exec(m[3]) || [])[1] || null,
      // anything that is not literally `false` is treated as on
      default: !def || def[1] !== 'false',
    };
  }
  return out;
}

const OFF = /^\(?\s*(0|false|b'0'|null)\b/i;

/** @returns {string[]} one plain sentence per problem in this migration */
function findFlagWrites(sql, registry) {
  const problems = [];
  const columns = new Map(Object.entries(registry).filter(([, d]) => d.column).map(([k, d]) => [d.column.toLowerCase(), k]));
  for (const statement of stripSqlComments(sql).split(';')) {
    const s = statement.trim();
    if (!s) continue;
    const override = '(?:`?\\w+`?\\.)?`?shopfeatureoverride`?\\b';
    if (new RegExp(`\\b(?:INSERT|REPLACE)\\b(?:\\s+(?:IGNORE|LOW_PRIORITY|DELAYED|HIGH_PRIORITY))*(?:\\s+INTO)?\\s+${override}`, 'i').test(s)
      || new RegExp(`^(?:UPDATE|DELETE|TRUNCATE)\\b[^]*?${override}`, 'i').test(s)) {
      const keys = Object.keys(registry).filter((k) => s.includes(`'${k}'`) || s.includes(`"${k}"`));
      problems.push(`writes to shopfeatureoverride${keys.length ? ` (${keys.join(', ')})` : ''}`);
      continue;
    }
    if (/^ALTER\s+TABLE\s+`?shop`?\s/i.test(s)) {
      const re = /\b(?:ADD|MODIFY|CHANGE|ALTER)\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?([^,]*)/gi;
      const body = s.replace(/^ALTER\s+TABLE\s+`?shop`?/i, '');
      let m;
      while ((m = re.exec(body))) {
        const key = columns.get(m[1].toLowerCase());
        const def = /\bDEFAULT\s+([^\s,]+)/i.exec(m[2]);
        if (key && def && !OFF.test(def[1])) problems.push(`gives shop.${m[1]} (${key}) a default that is on`);
      }
    } else if (/^UPDATE\s+`?shop`?\s/i.test(s)) {
      const re = /(?:`?\w+`?\.)?`?(\w+)`?\s*=\s*([^,\s]+)/g;
      const set = s.replace(/^[^]*?\bSET\b/i, '').replace(/\bWHERE\b[^]*$/i, '');
      let m;
      while ((m = re.exec(set))) {
        const key = columns.get(m[1].toLowerCase());
        if (key && !OFF.test(m[2])) problems.push(`sets shop.${m[1]} (${key}) on`);
      }
    }
  }
  return [...new Set(problems)];
}

/** Registry keys that are on by default and not in `known`. */
function newDefaultOnKeys(registry, known) {
  return Object.keys(registry).filter((k) => registry[k].default && !known.includes(k));
}

module.exports = { REGISTRY, MIGRATIONS, stripSqlComments, parseRegistry, findFlagWrites, newDefaultOnKeys };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
  const repo = opt('--repo');
  const from = opt('--from');
  const to = opt('--to');
  if (!repo || !from || !to) {
    process.stderr.write('usage: flag-migrations.js --repo <dir> --from <sha> --to <sha> <migration>...\n');
    process.exit(2);
  }
  const show = (sha, file) => {
    try {
      return execFileSync('git', ['-C', repo, 'show', `${sha}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 });
    } catch { return ''; }
  };
  const next = parseRegistry(show(to, REGISTRY));
  const live = parseRegistry(show(from, REGISTRY));
  for (const name of args) {
    for (const p of findFlagWrites(show(to, `${MIGRATIONS}/${name}/migration.sql`), next)) {
      process.stdout.write(`WARNING: migration ${name} ${p}\n`);
    }
  }
  for (const k of newDefaultOnKeys(next, Object.keys(live))) {
    process.stdout.write(`WARNING: new feature ${k} is on by default for every shop (feature-keys.ts)\n`);
  }
}
