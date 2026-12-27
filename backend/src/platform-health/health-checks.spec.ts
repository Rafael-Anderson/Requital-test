import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  checkBackup,
  checkCertificates,
  checkOutside,
  checkPage,
  checkRestore,
} from './health-checks';

const NOW = new Date('2027-01-10T06:00:00Z');
const answer = (status: number, json: unknown = {}) =>
  jest.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(json), {
        status,
      }),
    ),
  ) as unknown as typeof fetch;

describe('pages', () => {
  it('is fine, answers with an error, or does not answer', async () => {
    const page = (get: typeof fetch) =>
      checkPage('admin', 'Admin', 'http://x.test', get);
    expect((await page(answer(200))).ok).toBe(true);
    expect(await page(answer(502))).toMatchObject({
      ok: false,
      text: 'Answers with an error (502).',
    });
    expect(
      await page(jest.fn(() => Promise.reject(new Error('refused')))),
    ).toMatchObject({ ok: false, text: 'Does not answer.' });
  });
});

describe('certificates', () => {
  const inDays = (n: number) =>
    Promise.resolve(new Date(NOW.getTime() + n * 86_400_000));

  it('names the ones that run out within two weeks, soonest first', async () => {
    const days: Record<string, number> = {
      'a.test': 60,
      'b.test': 9,
      'c.test': -1,
    };
    const res = await checkCertificates(Object.keys(days), NOW, (h) =>
      inDays(days[h]),
    );
    expect(res.ok).toBe(false);
    expect(res.text).toMatch(
      /^c\.test has run out, b\.test runs out in 9 days\./,
    );
    expect(res.text).not.toContain('a.test');
  });

  it('a site that cannot be reached is not a certificate problem', async () => {
    const res = await checkCertificates(['a.test', 'gone.test'], NOW, (h) =>
      h === 'a.test' ? inDays(40) : Promise.resolve(null),
    );
    expect(res.ok).toBe(true);
    expect(
      (await checkCertificates([], NOW, () => Promise.resolve(null))).ok,
    ).toBeNull();
  });
});

describe('backup', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'health-backup-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const dump = () =>
    writeFile(
      join(dir, 'requital-shop_manager-20270109230001.sql.gz.age'),
      'x',
    );
  const log = (text: string) => writeFile(join(dir, 'backup.log'), text);

  it('is not looked at where there are none', async () => {
    expect((await checkBackup(join(dir, 'nowhere'), NOW)).ok).toBeNull();
  });

  it('is fine when last night ran, also when it only warned', async () => {
    await dump();
    await log(
      '2027-01-08T23:00:09Z FAILED: mysqldump failed\nBackup written to x\n2027-01-09T23:00:08Z WARNING: on this VPS ONLY.\n',
    );
    expect(await checkBackup(dir, NOW)).toMatchObject({ ok: true });
  });

  it('says when it failed, even with a newer file from a release', async () => {
    await dump();
    await log('2027-01-09T23:00:09Z FAILED: mysqldump failed\n');
    const res = await checkBackup(dir, NOW);
    expect(res.ok).toBe(false);
    expect(res.text).toContain('The last nightly backup failed 7 hours ago.');
  });

  it('says when it did not run at all', async () => {
    await dump();
    await log('2027-01-07T23:00:09Z OK: a -> b\n');
    expect((await checkBackup(dir, NOW)).text).toContain('did not run');
    await log('');
    expect((await checkBackup(dir, NOW)).text).toContain('never ran');
  });

  it('shows when a backup was last tried out', async () => {
    expect((await checkRestore(dir, NOW)).ok).toBeNull();
    await writeFile(join(dir, 'last-restore-ok.txt'), '2027-01-09T06:00:00Z\n');
    expect(await checkRestore(dir, NOW)).toMatchObject({
      ok: true,
      alert: false,
    });
  });
});

describe('the check from outside', () => {
  const runs = (at?: string) =>
    answer(200, { workflow_runs: at ? [{ updated_at: at }] : [] });
  it('its silence is a problem, GitHub not answering is not', async () => {
    const ask = (get: typeof fetch) => checkOutside('http://x.test', NOW, get);
    expect((await ask(runs('2027-01-10T05:40:00Z'))).ok).toBe(true);
    expect((await ask(runs('2027-01-09T05:40:00Z'))).ok).toBe(false);
    expect((await ask(runs())).ok).toBeNull();
    expect((await ask(answer(403))).ok).toBeNull();
  });
});
