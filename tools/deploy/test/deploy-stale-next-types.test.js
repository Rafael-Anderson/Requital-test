'use strict';
// Deploy run 46412912384 failed at step 10: the admin build type-checked with
// tsconfig.json, which lists .next/types, and during a deploy .next is still the
// LIVE previous build. Its generated validator.ts imported a page the new commit
// had moved (TS2307). These tests reproduce that with the real TypeScript
// compiler (fakes/npm runs it when FAKE_TSC is set) and the apps' real committed
// tsconfig files, and pin the two fixes: a commit that carries tsconfig.deploy.json
// (selected by next.config for a .next-deploy-build build), and the deploy tool's
// fallback for an older commit without it (a rollback target). Also pinned: a
// fix-forward after a failed run plans from the commit that is actually live.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const ts = (() => {
  for (const app of ['backend', 'admin', 'storefront']) {
    const p = path.join(__dirname, '..', '..', '..', app, 'node_modules', 'typescript');
    if (fs.existsSync(path.join(p, 'lib', 'tsc.js'))) return p;
  }
  throw new Error('no typescript under backend/admin/storefront node_modules (run npm ci in backend)');
})();
const TSC = path.join(ts, 'lib', 'tsc.js');
const { makeSandbox, REPO } = require('./helpers');

const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
const MISSING_PAGE = 'settings/integrations/sales-channels/page';
const STALE = `export type Stale = typeof import("../../app/${MISSING_PAGE}.js");\n`;

// The apps' real tsconfig files; a next.config that selects the deploy tsconfig
// exactly like the real one (the real configs are pinned below).
const DECL = 'declare const process: { env: Record<string, string | undefined> };\n';
const NEXT_CONFIG_WITH_FIX =
  DECL + 'const d = process.env.NEXT_DIST_DIR;\nexport default { distDir: d, typescript: { tsconfigPath: d === ".next-deploy-build" ? "tsconfig.deploy.json" : "tsconfig.json" } };\n';
const NEXT_CONFIG_OLD = DECL + 'const d = process.env.NEXT_DIST_DIR;\nexport default { distDir: d };\n';
function appFiles({ withFix }) {
  const files = {};
  for (const app of ['admin', 'storefront']) {
    files[`${app}/tsconfig.json`] = read(`${app}/tsconfig.json`);
    files[`${app}/app/integrations/sales-channels/page.ts`] = 'export const page = 1;\n';
    files[`${app}/next.config.ts`] = withFix ? NEXT_CONFIG_WITH_FIX : NEXT_CONFIG_OLD;
    if (withFix) files[`${app}/tsconfig.deploy.json`] = read(`${app}/tsconfig.deploy.json`);
  }
  return files;
}
// The live previous build of each app: its generated validator still imports the
// page as it was before the move.
function stalePreviousBuild(sb) {
  for (const app of ['admin', 'storefront']) {
    fs.mkdirSync(path.join(sb.prod, app, '.next', 'types'), { recursive: true });
    fs.writeFileSync(path.join(sb.prod, app, '.next', 'types', 'validator.ts'), STALE);
    fs.writeFileSync(path.join(sb.prod, app, '.next', 'BUILD_ID'), `${app}-live\n`);
  }
}
function withSb(fn) {
  const sb = makeSandbox();
  try { return fn(sb); } finally { sb.cleanup(); }
}
function real(sb, pin, env = {}) {
  sb.marker(pin);
  return sb.run('deploy.sh', [pin, '--ci-verified'], { FAKE_TSC: TSC, ...env });
}

test('the fixture reproduces the deploy failure: tsconfig.json + a stale live .next/types gives TS2307 on the moved page', () => withSb((sb) => {
  sb.commit({ ...appFiles({ withFix: false }), '.gitignore': '.env\n.env.local\ndist\n.next\n.next-deploy-*\nnode_modules\n' });
  sb.git('pull', '-q', 'origin', 'main');
  stalePreviousBuild(sb);
  const r = cp.spawnSync(process.execPath, [TSC, '--noEmit', '--incremental', 'false', '-p', 'tsconfig.json'], { cwd: path.join(sb.prod, 'admin'), encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, new RegExp(`\\.next/types/validator\\.ts.*error TS2307: Cannot find module '\\.\\./\\.\\./app/${MISSING_PAGE.replace(/\//g, '\\/')}\\.js'`));
}));

test('a commit with tsconfig.deploy.json deploys past a stale live .next/types, and the live .next is untouched until the swap', () => withSb((sb) => {
  sb.recordDeployed(sb.base);
  const pin = sb.commit(appFiles({ withFix: true }), 'move the page, carry the deploy tsconfig');
  stalePreviousBuild(sb);
  const r = real(sb, pin);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /DEPLOY_RESULT=OK/);
  for (const app of ['admin', 'storefront']) {
    assert.ok(sb.calls().includes(`npm[${app}] typecheck tsconfig.deploy.json`), `${app} type-checked with the deploy tsconfig`);
    // the previous live build was swapped aside intact (never edited before the swap)
    assert.equal(fs.readFileSync(path.join(sb.prod, app, '.next-deploy-prev', 'types', 'validator.ts'), 'utf8'), STALE);
  }
  assert.equal(sb.git('status', '--porcelain'), '', 'no tracked or untracked file changed');
}));

test('a commit WITHOUT tsconfig.deploy.json (a rollback target) builds with the stale include left out, and tsconfig.json is restored', () => withSb((sb) => {
  sb.recordDeployed(sb.base);
  const pin = sb.commit(appFiles({ withFix: false }), 'move the page, old configs');
  stalePreviousBuild(sb);
  const r = real(sb, pin);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no tsconfig\.deploy\.json at this commit/);
  assert.ok(sb.calls().includes('npm[admin] typecheck tsconfig.json'));
  assert.equal(sb.git('status', '--porcelain'), '', 'tsconfig.json restored, tree clean');
  assert.equal(fs.readFileSync(path.join(sb.prod, 'admin', 'tsconfig.json'), 'utf8'), read('admin/tsconfig.json'));
}));

test('the fallback restores tsconfig.json when the build itself fails, and the run fails at step 10', () => withSb((sb) => {
  sb.recordDeployed(sb.base);
  const files = appFiles({ withFix: false });
  files['admin/app/broken/page.ts'] = 'export const x: number = "not a number";\n';
  const pin = sb.commit(files, 'a real type error');
  stalePreviousBuild(sb);
  const r = real(sb, pin);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /DEPLOY_RESULT=FAILED step=10/);
  assert.equal(sb.git('status', '--porcelain'), '', 'tsconfig.json restored after a failed build');
}));

test('the real admin and storefront configs: tsconfig.deploy.json lists no .next/types, next.config selects it only for .next-deploy-build', () => {
  for (const app of ['admin', 'storefront']) {
    const d = JSON.parse(read(`${app}/tsconfig.deploy.json`));
    assert.equal(d.extends, './tsconfig.json');
    assert.ok(!d.include.some((p) => p.startsWith('.next/')), `${app}: no .next/ include`);
    assert.ok(d.include.includes('.next-deploy-build/types/**/*.ts'), `${app}: the staged build's own types are checked`);
    for (const p of ['next-env.d.ts', '**/*.ts', '**/*.tsx', '**/*.mts']) assert.ok(d.include.includes(p), `${app}: ${p}`);
    const base = JSON.parse(read(`${app}/tsconfig.json`));
    assert.ok(base.include.includes('.next/types/**/*.ts'), `${app}: tsconfig.json keeps .next/types for next dev and a plain build`);
    // Evaluate the real next.config's tsconfigPath expression.
    const src = read(`${app}/next.config.ts`);
    const m = src.match(/tsconfigPath:\s*([^,]+?"tsconfig\.json")/s);
    assert.ok(m, `${app}: next.config sets typescript.tsconfigPath`);
    const pick = (v) => Function('process', `return (${m[1]});`)({ env: v === undefined ? {} : { NEXT_DIST_DIR: v } });
    assert.equal(pick('.next-deploy-build'), 'tsconfig.deploy.json');
    assert.equal(pick(undefined), 'tsconfig.json');
    assert.equal(pick('.next'), 'tsconfig.json');
  }
});

test('fix forward after a run that FAILED at step 10: the plan, restarts, PREVIOUS_SHA and rollback hint use the live commit, not HEAD', () => withSb((sb) => {
  sb.recordDeployed(sb.base);
  // Run 1: backend + a migration + admin, fails at step 10 (admin build produces no BUILD_ID):
  // migrated, backend built on disk, nothing restarted.
  const first = sb.commit({
    'backend/src/a.txt': 'a2\n',
    'admin/y.txt': 'y\n',
    'backend/prisma/migrations/20990101000000_new_thing/migration.sql': '-- new\n',
  }, 'first');
  sb.marker(first);
  const r1 = sb.run('deploy.sh', [first, '--ci-verified'], { FAKE_NO_BUILD_ID: 'admin' });
  assert.equal(r1.status, 1, r1.out);
  assert.match(r1.out, /DEPLOY_RESULT=FAILED step=10/);
  assert.equal(sb.git('rev-parse', 'HEAD'), first);
  assert.equal(sb.calls().filter((c) => /^pm2 restart/.test(c)).length, 0, 'nothing restarted');
  fs.appendFileSync(path.join(sb.fakeDir, 'applied-migrations'), '20990101000000_new_thing\n');
  // Run 2: an admin-only fix.
  const fix = sb.commit({ 'admin/y.txt': 'y2\n' }, 'fix');
  fs.writeFileSync(sb.env.FAKE_LOG, '');
  const dry = sb.run('deploy.sh', [fix, '--dry-run']);
  assert.equal(dry.status, 0, dry.out);
  assert.match(dry.out, /fix forward after a failed run: the live commit is/);
  assert.match(dry.out, /pending migrations: none/);
  assert.match(dry.out, /apps to rebuild: backend=1 storefront=0 admin=1/);
  sb.marker(fix);
  const r2 = sb.run('deploy.sh', [fix, '--ci-verified']);
  assert.equal(r2.status, 0, r2.out);
  assert.match(r2.out, new RegExp(`PREVIOUS_SHA=${sb.base}`));
  const restarted = sb.calls().filter((c) => /^pm2 restart/.test(c)).join('\n');
  assert.match(restarted, /requital-backend/, 'the backend built in run 1 is restarted');
  assert.match(restarted, /requital-admin/);
  const state = fs.readFileSync(path.join(sb.logs, 'run-state'), 'utf8').trim().split('\n').pop();
  assert.match(state, new RegExp(`^\\S+ ${fix} REAL OK step=14 prev=${sb.base}$`));
}));
