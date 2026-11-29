'use strict';
// Build-verification gate (lib/live-build.js): pure logic and the CLI.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { extractAssetRefs, checkLiveBuild } = require('../lib/live-build');

const CLI = path.join(__dirname, '..', 'lib', 'live-build.js');
const page = (id, css = ['chunks/aa11.css'], js = ['chunks/bb22.js', 'chunks/cc33.js']) =>
  `<!DOCTYPE html><html><head>${css.map((c) => `<link rel="stylesheet" href="/_next/static/${c}" data-precedence="next"/>`).join('')}` +
  `<link rel="preload" as="script" href="/_next/static/${js[0]}"/></head><body>` +
  js.map((j) => `<script src="/_next/static/${j}" async=""></script>`).join('') +
  `<script>self.__next_f.push([1,"0:{\\"b\\":\\"${id}\\",\\"c\\":[\\"/_next/static/${js[js.length - 1]}\\"]}"])</script></body></html>`;

test('extractAssetRefs: unique, sorted css/js under /_next/static, including escaped RSC strings', () => {
  const refs = extractAssetRefs(page('B1'));
  assert.deepEqual(refs, ['chunks/aa11.css', 'chunks/bb22.js', 'chunks/cc33.js']);
  assert.deepEqual(extractAssetRefs('<link href="/_next/static/media/font.woff2">'), []);
  assert.deepEqual(extractAssetRefs('x /_next/static/B1/_buildManifest.js y'), ['B1/_buildManifest.js']);
});

test('checkLiveBuild: everything present and matching is ok', () => {
  const r = checkLiveBuild({ html: page('B1'), liveBuildId: 'B1', expectedBuildId: 'B1', exists: () => true });
  assert.equal(r.ok, true, r.problems.join('; '));
  assert.equal(r.css, 1);
  assert.equal(r.js, 2);
});

test('checkLiveBuild: a chunk missing from the new output is a mismatch (the run 45 case)', () => {
  const html = page('B1', ['chunks/stale-old.css']);
  const r = checkLiveBuild({ html, liveBuildId: 'B1', expectedBuildId: 'B1', exists: (ref) => ref !== 'chunks/stale-old.css' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['chunks/stale-old.css']);
});

test('checkLiveBuild: the live HTML must carry the BUILD_ID of the output', () => {
  const r = checkLiveBuild({ html: page('OLD'), liveBuildId: 'NEW', expectedBuildId: 'NEW', exists: () => true });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /does not carry BUILD_ID NEW/);
});

test('checkLiveBuild: .next/BUILD_ID must be the id this deploy built', () => {
  const r = checkLiveBuild({ html: page('X'), liveBuildId: 'X', expectedBuildId: 'Y', exists: () => true });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /this deploy built Y/);
});

test('checkLiveBuild: an empty or error page proves nothing', () => {
  for (const html of ['', '<html>Internal Server Error</html>']) {
    const r = checkLiveBuild({ html, liveBuildId: 'B1', expectedBuildId: 'B1', exists: () => true });
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /no CSS chunk/);
    assert.match(r.problems.join('\n'), /no JS chunk/);
  }
});

test('checkLiveBuild: no BUILD_ID in the output fails; an unsafe ref is never looked up', () => {
  assert.equal(checkLiveBuild({ html: page('B1'), liveBuildId: '', expectedBuildId: 'B1', exists: () => true }).ok, false);
  const seen = [];
  const html = page('B1') + '<script src="/_next/static/chunks/../../../../etc/x.js"></script>';
  const r = checkLiveBuild({ html, liveBuildId: 'B1', expectedBuildId: 'B1', exists: (ref) => (seen.push(ref), true) });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /unsafe asset reference/);
  assert.ok(!seen.some((s) => s.includes('..')));
});

function cli(html, nextDir, expected) {
  const r = cp.spawnSync(process.execPath, [CLI, 'admin', nextDir, expected], { input: html, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('CLI: verified, mismatch with evidence, usage error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livebuild-'));
  try {
    fs.mkdirSync(path.join(dir, 'static/chunks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'BUILD_ID'), 'B1\n');
    for (const f of ['aa11.css', 'bb22.js', 'cc33.js']) fs.writeFileSync(path.join(dir, 'static/chunks', f), 'x');
    let r = cli(page('B1'), dir, 'B1');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /admin: BUILD_ID B1; live HTML references 1 CSS and 2 JS chunk\(s\)/);
    assert.match(r.out, /admin: build verified/);

    r = cli(page('B0', ['chunks/11ehlvf2jzfr6.css']), dir, 'B1');
    assert.equal(r.status, 1);
    assert.match(r.out, /MISMATCH: 1 referenced asset\(s\) are not in the built output/);
    assert.match(r.out, /missing \/_next\/static\/chunks\/11ehlvf2jzfr6\.css/);
    assert.match(r.out, /does not carry BUILD_ID B1/);

    assert.equal(cp.spawnSync(process.execPath, [CLI], { input: '', encoding: 'utf8' }).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
