#!/usr/bin/env node
// Platform keys that a platform admin can edit (Platform admin > Settings) must
// be read through platformEnv() (backend/src/platform-config/platform-config.store.ts),
// which applies the saved platform value before the server .env. A direct
// process.env read of one of them silently ignores the saved value: the same
// bug class as reading a feature flag column directly.
//
// The managed names are PLATFORM_CREDENTIAL_ENV in
// backend/src/common/credential-sanitize.ts (the registry spec pins that the
// editable registry is the same set). Flags process.env.NAME and
// process.env['NAME'] / ["NAME"] in backend/src outside the allowed files.
// Comments are blanked first. Specs are skipped.
//
//   node tools/check-platform-config.js             scan
//   node tools/check-platform-config.js --self-test prove the scanner works
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'backend', 'src');

// repo-relative path -> reason. Empty: the store and the boot sanitiser read
// by a variable name, never a literal one. A stale entry fails the run.
const ALLOWED = {};

function managedNames() {
  const src = fs.readFileSync(path.join(SRC, 'common', 'credential-sanitize.ts'), 'utf8');
  const m = /PLATFORM_CREDENTIAL_ENV\s*=\s*\[([\s\S]*?)\]/.exec(src);
  if (!m) throw new Error('PLATFORM_CREDENTIAL_ENV not found');
  return [...m[1].matchAll(/'([A-Z0-9_]+)'/g)].map((x) => x[1]);
}

function blankComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (c, p) => p + ' '.repeat(c.length - p.length));
}

function findHits(src, names) {
  const body = blankComments(src);
  const alt = names.join('|');
  const re = new RegExp(`process\\.env(?:\\.(${alt})\\b|\\[\\s*['"\`](${alt})['"\`]\\s*\\])`, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(body))) {
    hits.push(`${body.slice(0, m.index).split('\n').length}:${m[1] || m[2]}`);
  }
  return hits;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.ts$/.test(e.name) && !/\.spec\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

function selfTest() {
  const names = ['STRIPE_SECRET_KEY', 'RESEND_API_KEY'];
  const cases = [
    ['dotted read', 'const k = process.env.STRIPE_SECRET_KEY;', 1],
    ['bracket read', "const k = process.env['RESEND_API_KEY'];", 1],
    ['double-quoted bracket', 'const k = process.env["RESEND_API_KEY"];', 1],
    ['unmanaged name', 'const k = process.env.NODE_ENV;', 0],
    ['prefix only', 'const k = process.env.STRIPE_SECRET_KEY_OLD;', 0],
    ['platformEnv is fine', "const k = platformEnv('STRIPE_SECRET_KEY');", 0],
    ['line comment ignored', '// process.env.STRIPE_SECRET_KEY\nconst a = 1;', 0],
    ['block comment ignored', '/* process.env.RESEND_API_KEY */ const a = 1;', 0],
  ];
  let bad = 0;
  for (const [name, src, want] of cases) {
    const got = findHits(src, names).length;
    if (got !== want) { console.error(`self-test FAIL: ${name} (want ${want}, got ${got})`); bad++; }
  }
  if (managedNames().length < 20) { console.error('self-test FAIL: managed name list looks wrong'); bad++; }
  if (bad) process.exit(1);
  console.log(`self-test ok (${cases.length} cases)`);
}

if (process.argv.includes('--self-test')) { selfTest(); process.exit(0); }

const names = managedNames();
let fail = false;
const seen = new Set();
for (const f of walk(SRC)) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  const hits = findHits(fs.readFileSync(f, 'utf8'), names);
  if (!hits.length) continue;
  seen.add(rel);
  if (ALLOWED[rel]) continue;
  fail = true;
  console.error(`direct read of a platform key: ${rel}:${hits.join(',')}`);
}
for (const rel of Object.keys(ALLOWED)) {
  if (!seen.has(rel)) { fail = true; console.error(`stale ALLOWED entry (no read left): ${rel}`); }
}
if (fail) {
  console.error("\nRead platform keys with platformEnv('NAME') from backend/src/platform-config/platform-config.store.ts.");
  process.exit(1);
}
console.log('platform-config: ok');
