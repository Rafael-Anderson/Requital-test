'use strict';
// Step 6 with the owner's age public key in place: the drill restores from a
// plaintext dump in a private temporary directory, only the ENCRYPTED copy is
// kept in BACKUP_DIR, and the plaintext is gone after the run (success or not).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { makeSandbox, standardChange } = require('./helpers');

function real(sb, pin, env = {}) {
  sb.marker(pin);
  return sb.run('deploy.sh', [pin, '--ci-verified'], env);
}
function withSb(fn) {
  const sb = makeSandbox();
  try { return fn(sb); } finally { sb.cleanup(); }
}
function recipients(sb, body = 'age1fakepublickeyfortestsonly0000000000000000000000000000000000\n') {
  const f = path.join(sb.root, 'age-recipients');
  fs.writeFileSync(f, body);
  return f;
}
// the note of the last good restore sits beside the backups; it is not one
const backups = (sb) => (fs.existsSync(path.join(sb.root, 'backups')) ? fs.readdirSync(path.join(sb.root, 'backups')).filter((n) => n !== 'last-restore-ok.txt') : []);
const leftovers = (sb) => fs.readdirSync(path.join(sb.root, 'tmp')).filter((n) => n.startsWith('requital-drill.'));

test('with a public key: drill from the plaintext temp dump, keep only the .age copy', () => withSb((sb) => {
  const pin = standardChange(sb);
  const r = real(sb, pin, { BACKUP_AGE_RECIPIENTS_FILE: recipients(sb), DEPLOY_NO_SHM: '1' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /restore drill: OK/);
  assert.match(r.out, /backup encrypted: .*\.sql\.gz\.age/);
  assert.match(r.out, /BACKUP_FILE=.*\.sql\.gz\.age\n/);
  const files = backups(sb);
  assert.equal(files.length, 1, files.join(','));
  assert.match(files[0], /\.sql\.gz\.age$/);
  const enc = fs.readFileSync(path.join(sb.root, 'backups', files[0]), 'utf8');
  assert.ok(enc.startsWith('age-encryption.org/v1'));
  const c = sb.calls();
  const restore = c.find((x) => /^restore-db\.sh/.test(x));
  assert.ok(restore && !restore.includes(path.join(sb.root, 'backups')), `drill reads the temp dump, not BACKUP_DIR: ${restore}`);
  const ageAt = c.findIndex((x) => /^age -R/.test(x));
  assert.ok(ageAt > c.findIndex((x) => /^restore-db\.sh/.test(x)), 'encrypted only after the drill');
  assert.deepEqual(leftovers(sb), [], 'no plaintext left in the temporary directory');
}));

test('the dump itself is asked for in plaintext (the drill needs it), whatever the env says', () => withSb((sb) => {
  const pin = standardChange(sb);
  const r = real(sb, pin, { BACKUP_AGE_RECIPIENTS_FILE: recipients(sb), BACKUP_REQUIRE_ENCRYPTION: '1', DEPLOY_NO_SHM: '1' });
  assert.equal(r.status, 0, r.out);
  assert.ok(sb.calls().some((x) => /^backup-db\.sh .*requital-drill\./.test(x)));
}));

test('no public key: stored unencrypted exactly as before, with a warning', () => withSb((sb) => {
  const pin = standardChange(sb);
  const r = real(sb, pin, { BACKUP_AGE_RECIPIENTS_FILE: path.join(sb.root, 'missing'), DEPLOY_NO_SHM: '1' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /WARNING: no age public key/);
  const files = backups(sb);
  assert.equal(files.length, 1);
  assert.match(files[0], /\.sql\.gz$/);
  assert.equal(sb.calls().filter((x) => /^age /.test(x)).length, 0);
  assert.deepEqual(leftovers(sb), []);
}));

test('a PRIVATE key in the recipients file stops the deploy before anything changes', () => withSb((sb) => {
  const pin = standardChange(sb);
  const r = real(sb, pin, { BACKUP_AGE_RECIPIENTS_FILE: recipients(sb, 'AGE-SECRET-KEY-1FAKEFAKEFAKE\n'), DEPLOY_NO_SHM: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.out, /holds a PRIVATE key/);
  assert.match(r.out, /DEPLOY_RESULT=FAILED step=6/);
  assert.equal(sb.git('rev-parse', 'HEAD'), sb.base, 'nothing merged');
  assert.deepEqual(backups(sb), []);
  assert.deepEqual(leftovers(sb), [], 'the plaintext temp dump is removed on failure too');
}));

test('encryption failing stops the deploy and leaves no plaintext behind', () => withSb((sb) => {
  const pin = standardChange(sb);
  const r = real(sb, pin, { BACKUP_AGE_RECIPIENTS_FILE: recipients(sb), FAKE_AGE_FAIL: '1', DEPLOY_NO_SHM: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.out, /encrypting the backup failed/);
  assert.equal(sb.git('rev-parse', 'HEAD'), sb.base);
  assert.deepEqual(leftovers(sb), []);
  assert.ok(backups(sb).every((f) => !f.endsWith('.sql.gz')), 'no plaintext copy in BACKUP_DIR');
}));

test('dry-run says whether the backup will be encrypted', () => withSb((sb) => {
  const pin = standardChange(sb);
  const on = sb.run('deploy.sh', [pin, '--dry-run', '--ci-verified'], { BACKUP_AGE_RECIPIENTS_FILE: recipients(sb) });
  assert.equal(on.status, 0, on.out);
  assert.match(on.out, /encrypt it to the owner's public key/);
  const off = sb.run('deploy.sh', [pin, '--dry-run', '--ci-verified'], { BACKUP_AGE_RECIPIENTS_FILE: path.join(sb.root, 'nope') });
  assert.match(off.out, /NO age public key .* UNENCRYPTED/);
}));
