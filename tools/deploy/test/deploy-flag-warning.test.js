'use strict';
// The dry-run says when a release would switch a feature flag on by itself: that
// passes every read-only gate and then stops the real run at step 9.
const test = require('node:test');
const assert = require('node:assert');
const { makeSandbox, standardChange } = require('./helpers');

const REG = 'backend/src/features/feature-keys.ts';
const MIG = 'backend/prisma/migrations/20990101000000_new_thing/migration.sql';
const registry = (extra = '') => `export const FEATURE_KEYS = {
  old_on: { source: 'table', default: true, description: 'x' },
  gizmo: { source: 'table', default: false, description: 'x' },
${extra}} as const;\n`;

function dryRun(files) {
  const sb = makeSandbox();
  try {
    const pin = standardChange(sb, files);
    const r = sb.run('deploy.sh', [pin, '--dry-run', '--ci-verified']);
    assert.equal(r.status, 0, r.out);
    return r.out;
  } finally { sb.cleanup(); }
}

test('dry-run warns about a pending migration that switches a flag on', () => {
  const out = dryRun({ [REG]: registry(), [MIG]: "INSERT INTO `shopfeatureoverride` (`shopId`, `featureKey`, `enabled`) VALUES (1, 'gizmo', 1);\n" });
  assert.match(out, /^WARNING: migration 20990101000000_new_thing writes to shopfeatureoverride \(gizmo\)$/m);
  assert.match(out, /WARNING: DO NOT DEPLOY THIS/);
});

test('dry-run warns about a new feature that is on by default', () => {
  const out = dryRun({ [REG]: registry("  shiny: { source: 'table', default: true, description: 'x' },\n") });
  assert.match(out, /^WARNING: new feature shiny is on by default/m);
});

test('dry-run says none for an ordinary release', () => {
  const out = dryRun({ [MIG]: "INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`) SELECT `id`, 'gizmo', 1 FROM `plan`;\n" });
  assert.match(out, /^feature flags switched on by this release: none$/m);
  assert.doesNotMatch(out, /DO NOT DEPLOY/);
});
