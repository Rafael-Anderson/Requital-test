'use strict';
// Encrypted backups (protected customer data level 2, 2026-11-30), outside the
// deploy itself: tools/backup-db.sh streams into age when the owner's PUBLIC key
// is configured, tools/restore-db.sh refuses an encrypted dump without the
// private key, the forced-command serve script hands out only backup names, and
// the one-off encrypt-existing script deletes a plaintext only after verifying.
// Fake age / mysqldump / mysql (tools/deploy/test/fakes): no network, no DB.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');
const FAKES = path.join(__dirname, 'fakes');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backupenc-'));
  fs.mkdirSync(path.join(root, 'out'));
  const recipients = path.join(root, 'recipients');
  fs.writeFileSync(recipients, 'age1fakepublickeyfortestsonly0000000000000000000000000000000000\n');
  const env = {
    PATH: `${FAKES}:/usr/bin:/bin`,
    HOME: root,
    LANG: 'C',
    FAKE_LOG: path.join(root, 'fake.log'),
    FAKE_DIR: root,
  };
  const run = (script, args, extra = {}) =>
    cp.spawnSync('bash', [path.join(REPO, 'tools', script), ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  return { root, recipients, run, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const DB = 'mysql://u:p%40ss@127.0.0.1:3306/shop_manager';

test('backup-db.sh: with a public key the stored dump is .sql.gz.age with the age header, and no plaintext file is written', () => {
  const sb = sandbox();
  try {
    const r = sb.run('backup-db.sh', [path.join(sb.root, 'out')], { DATABASE_URL: DB, BACKUP_AGE_RECIPIENTS_FILE: sb.recipients });
    assert.equal(r.status, 0, r.stderr);
    const files = fs.readdirSync(path.join(sb.root, 'out'));
    assert.equal(files.length, 1, files.join(','));
    assert.match(files[0], /^requital-shop_manager-\d{14}\.sql\.gz\.age$/);
    assert.ok(fs.readFileSync(path.join(sb.root, 'out', files[0]), 'utf8').startsWith('age-encryption.org/v1'));
    assert.match(r.stdout, /Backup written to .*\.sql\.gz\.age/);
  } finally {
    sb.cleanup();
  }
});

test('backup-db.sh: refuses a private key, and BACKUP_REQUIRE_ENCRYPTION refuses plaintext', () => {
  const sb = sandbox();
  try {
    const priv = path.join(sb.root, 'priv');
    fs.writeFileSync(priv, 'AGE-SECRET-KEY-1FAKE\n');
    const a = sb.run('backup-db.sh', [path.join(sb.root, 'out')], { DATABASE_URL: DB, BACKUP_AGE_RECIPIENTS_FILE: priv });
    assert.notEqual(a.status, 0);
    assert.match(a.stderr, /PRIVATE key/);
    const b = sb.run('backup-db.sh', [path.join(sb.root, 'out')], { DATABASE_URL: DB, BACKUP_REQUIRE_ENCRYPTION: '1' });
    assert.notEqual(b.status, 0);
    assert.match(b.stderr, /refusing to write a plaintext dump/);
    assert.deepEqual(fs.readdirSync(path.join(sb.root, 'out')), [], 'nothing written, not even a .part');
  } finally {
    sb.cleanup();
  }
});

test('backup-db.sh: without a key the old plaintext .sql.gz is written, as before', () => {
  const sb = sandbox();
  try {
    const r = sb.run('backup-db.sh', [path.join(sb.root, 'out')], { DATABASE_URL: DB });
    assert.equal(r.status, 0, r.stderr);
    assert.match(fs.readdirSync(path.join(sb.root, 'out'))[0], /\.sql\.gz$/);
  } finally {
    sb.cleanup();
  }
});

test('restore-db.sh: an encrypted dump needs the private key file', () => {
  const sb = sandbox();
  try {
    const f = path.join(sb.root, 'requital-shop_manager-20261130000000.sql.gz.age');
    fs.writeFileSync(f, 'age-encryption.org/v1\n-> X25519 fake\n');
    const r = sb.run('restore-db.sh', [f], { RESTORE_DATABASE_URL: 'mysql://u:p@127.0.0.1:3306/scratch' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /set AGE_IDENTITY_FILE/);
  } finally {
    sb.cleanup();
  }
});

function serve(sb, cmd) {
  return cp.spawnSync('bash', [path.join(REPO, 'tools', 'backup-serve', 'requital-backup-serve')], {
    env: { PATH: '/usr/bin:/bin', SSH_ORIGINAL_COMMAND: cmd, REQUITAL_BACKUP_DIR: path.join(sb.root, 'out') },
    encoding: 'utf8',
  });
}

test('serve script: lists and serves plain and encrypted backups, nothing else', () => {
  const sb = sandbox();
  try {
    const out = path.join(sb.root, 'out');
    fs.writeFileSync(path.join(out, 'requital-shop_manager-20261101230000.sql.gz'), 'old');
    fs.writeFileSync(path.join(out, 'requital-shop_manager-20261102230000.sql.gz.age'), 'age-encryption.org/v1\nnew');
    fs.writeFileSync(path.join(out, 'backup.log'), 'secret log');
    fs.writeFileSync(path.join(out, 'requital-shop_manager-20261103230000.sql.gz.age.part'), 'partial');
    const list = serve(sb, 'list');
    assert.equal(list.status, 0);
    assert.deepEqual(list.stdout.trim().split('\n'), [
      'requital-shop_manager-20261101230000.sql.gz',
      'requital-shop_manager-20261102230000.sql.gz.age',
    ]);
    const get = serve(sb, 'get requital-shop_manager-20261102230000.sql.gz.age');
    assert.equal(get.status, 0);
    assert.equal(get.stdout, 'age-encryption.org/v1\nnew');
    const sum = serve(sb, 'sum requital-shop_manager-20261102230000.sql.gz.age');
    assert.match(sum.stdout.trim(), /^[0-9a-f]{64}$/);
    for (const bad of [
      'get backup.log',
      'get ../../etc/passwd',
      'get requital-shop_manager-20261103230000.sql.gz.age.part',
      'get requital-shop_manager-20261102230000.sql.gz.age; cat /etc/passwd',
      'get requital-shop_manager-2026110223000.sql.gz.age',
      'rm requital-shop_manager-20261101230000.sql.gz',
      'list\nget backup.log',
      '',
      'sh',
    ]) {
      const r = serve(sb, bad);
      assert.notEqual(r.status, 0, `accepted: ${JSON.stringify(bad)}`);
      assert.ok(!r.stdout.includes('secret log'), `leaked the log for ${JSON.stringify(bad)}`);
    }
  } finally {
    sb.cleanup();
  }
});

test('encrypt-existing: dry run by default; --apply encrypts, verifies, then deletes each plaintext', () => {
  const sb = sandbox();
  try {
    const out = path.join(sb.root, 'out');
    const plain = path.join(out, 'requital-shop_manager-20261101230000.sql.gz');
    fs.writeFileSync(plain, cp.execSync('printf "select 1;" | gzip'));
    fs.writeFileSync(path.join(out, 'requital-shop_manager-20261102230000.sql.gz'), 'not gzip');
    const env = { BACKUP_DIR: out, BACKUP_AGE_RECIPIENTS_FILE: sb.recipients };
    const dry = sb.run('encrypt-existing-backups.sh', [], env);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /WOULD encrypt/);
    assert.ok(fs.existsSync(plain), 'dry run deletes nothing');
    const apply = sb.run('encrypt-existing-backups.sh', ['--apply'], env);
    assert.equal(apply.status, 1, 'a bad file makes the run exit non-zero');
    assert.ok(!fs.existsSync(plain), 'verified plaintext removed');
    assert.ok(fs.readFileSync(`${plain}.age`, 'utf8').startsWith('age-encryption.org/v1'));
    assert.ok(fs.existsSync(path.join(out, 'requital-shop_manager-20261102230000.sql.gz')), 'an unverifiable file is left alone');
    const priv = path.join(sb.root, 'priv');
    fs.writeFileSync(priv, 'age1abc\nAGE-SECRET-KEY-1FAKE\n');
    const refused = sb.run('encrypt-existing-backups.sh', ['--apply'], { BACKUP_DIR: out, BACKUP_AGE_RECIPIENTS_FILE: priv });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /PRIVATE key/);
  } finally {
    sb.cleanup();
  }
});

test('backup-cron.sh: only encrypted dumps leave the server, and only copied ones are pruned', () => {
  const sb = sandbox();
  try {
    const out = path.join(sb.root, 'out');
    const app = path.join(sb.root, 'app');
    fs.mkdirSync(path.join(app, 'backend'), { recursive: true });
    fs.symlinkSync(path.join(REPO, 'tools'), path.join(app, 'tools'));
    fs.writeFileSync(path.join(app, 'backend', '.env'), `DATABASE_URL=${DB}\n`);
    const envFile = path.join(sb.root, 'backup.env');
    fs.writeFileSync(envFile, 'BACKUP_S3_ENDPOINT=https://x.example\nBACKUP_S3_BUCKET=b\nBACKUP_S3_ACCESS_KEY_ID=id\nBACKUP_S3_SECRET_ACCESS_KEY=topsecret\n');
    const bin = path.join(sb.root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'rclone'), `#!/bin/bash\necho "$*" >> "${sb.root}/rclone.log"\n`, { mode: 0o755 });
    const old = ['requital-shop_manager-20260101230000.sql.gz', 'requital-shop_manager-20260102230000.sql.gz.age'].map((n) => path.join(out, n));
    for (const f of old) {
      fs.writeFileSync(f, 'x');
      fs.utimesSync(f, 1, 1);
    }
    const env = { PATH: `${bin}:${FAKES}:/usr/bin:/bin`, APP_DIR: app, BACKUP_DIR: out, BACKUP_ENV_FILE: envFile };

    const plain = sb.run('backup-cron.sh', [], env);
    assert.equal(plain.status, 1);
    assert.match(plain.stdout, /FAILED: not copied: this dump is not encrypted/);
    assert.ok(!fs.existsSync(path.join(sb.root, 'rclone.log')), 'nothing was sent');

    const ok = sb.run('backup-cron.sh', [], { ...env, BACKUP_AGE_RECIPIENTS_FILE: sb.recipients });
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /OK: .*\.sql\.gz\.age .* -> b\/daily/);
    const calls = fs.readFileSync(path.join(sb.root, 'rclone.log'), 'utf8');
    assert.match(calls, /^copy .* --include \*\.sql\.gz\.age$/m);
    assert.doesNotMatch(calls + ok.stdout, /topsecret|--include \*\.sql\.gz$/m);
    assert.ok(fs.existsSync(old[0]), 'an old unencrypted dump was not copied, so it stays');
    assert.ok(!fs.existsSync(old[1]));
  } finally {
    sb.cleanup();
  }
});
