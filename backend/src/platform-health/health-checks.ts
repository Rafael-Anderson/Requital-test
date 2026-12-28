import { open, readdir, stat, statfs } from 'fs/promises';
import { join } from 'path';
import { connect } from 'tls';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';

// One part of Requital and how it is doing. ok null = it could not be looked at here
// (a developer's computer has no backups): shown in grey, never a problem.
export interface PartCheck {
  part: string;
  label: string;
  ok: boolean | null;
  // Plain words: what was seen, and for a problem what to do about it.
  text: string;
  // Checks in a row before a problem is called one. Default 2 (about ten minutes).
  confirmations?: number;
  // false = shown on the page only, never emailed.
  alert?: boolean;
  // Said next to a grey part instead of "Not checked".
  sign?: string;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const SLOW_PAGE_MS = 8000;
export const SLOW_DATABASE_MS = 2000;
export const BACKUP_DUE_HOURS = 26;
export const DISK_FREE_MIN = 0.1;
export const CERTIFICATE_DAYS_MIN = 14;
export const FAILURES_IN_A_ROW = 3;
export const MESSAGE_LATE_MINUTES = 20;
export const MESSAGES_FAILED_IN_AN_HOUR = 10;
export const OUTSIDE_LATE_HOURS = 6;
export const TIMER_LATE_MINUTES = 30;

const PROVIDER_NAMES: Record<string, string> = {
  stripe: 'Stripe',
  nomod: 'Nomod',
  tabby: 'Tabby',
  tamara: 'Tamara',
  paypal: 'PayPal',
};
export const providerName = (name: string) => PROVIDER_NAMES[name] ?? name;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;
const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function ago(from: Date, now: Date): string {
  const minutes = Math.max(
    0,
    Math.round((now.getTime() - from.getTime()) / 60_000),
  );
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${minutes} minutes ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hours ago`;
  return `${Math.round(minutes / (24 * 60))} days ago`;
}

export async function checkDatabase(db: DatabaseService): Promise<PartCheck> {
  const base = { part: 'database', label: 'Database' };
  const start = Date.now();
  await db.query('SELECT 1');
  // A small real question too, so a database that answers but crawls is seen.
  await db.query('SELECT id FROM `order` ORDER BY id DESC LIMIT 1');
  const took = Date.now() - start;
  return took > SLOW_DATABASE_MS
    ? {
        ...base,
        ok: false,
        text: `The database is very slow: a simple question took ${seconds(took)}.`,
      }
    : { ...base, ok: true, text: 'Answering quickly.' };
}

// A page of ours, opened the way a visitor opens it.
export async function checkPage(
  part: string,
  label: string,
  url: string,
  get: typeof fetch,
): Promise<PartCheck> {
  const base = { part, label };
  const start = Date.now();
  try {
    const res = await get(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
      headers: { 'user-agent': 'requital-health-check' },
    });
    await res.text();
    const took = Date.now() - start;
    if (!res.ok) {
      return {
        ...base,
        ok: false,
        text: `Answers with an error (${res.status}).`,
      };
    }
    return took > SLOW_PAGE_MS
      ? { ...base, ok: false, text: `Very slow: it took ${seconds(took)}.` }
      : { ...base, ok: true, text: `Opens in ${seconds(took)}.` };
  } catch {
    return { ...base, ok: false, text: 'Does not answer.' };
  }
}

// The last few checkouts, then each payment provider, by what really happened. A
// problem is the last three in a row failing, whichever shops they were on; one shop
// with a wrong key next to others that work is that shop's own matter (it is told).
export async function checkOutcomes(
  db: DatabaseService,
  now: Date,
): Promise<PartCheck[]> {
  const since = new Date(now.getTime() - DAY);
  const rows = await db.query<RowDataPacket[]>(
    `SELECT part, shopId, ok, createdAt FROM (
       SELECT part, shopId, ok, createdAt,
              ROW_NUMBER() OVER (PARTITION BY part ORDER BY id DESC) AS nth
         FROM healthoutcome WHERE createdAt >= ?) latest
      WHERE nth <= ? ORDER BY part, nth`,
    [since, FAILURES_IN_A_ROW],
  );
  const byPart = new Map<string, RowDataPacket[]>([['checkout', []]]);
  for (const r of rows) {
    const part = r.part as string;
    byPart.set(part, [...(byPart.get(part) ?? []), r]);
  }
  return [...byPart].map(([part, last]) => {
    const provider = part.startsWith('payment:')
      ? providerName(part.slice('payment:'.length))
      : null;
    const base = {
      part,
      label: provider ? `Payments with ${provider}` : 'Checkout',
      confirmations: 1,
    };
    const failing =
      last.length === FAILURES_IN_A_ROW && last.every((r) => !r.ok);
    if (failing) {
      const shops = [...new Set(last.map((r) => Number(r.shopId)))].sort(
        (a, b) => a - b,
      );
      const where = `${shops.length === 1 ? 'shop' : 'shops'} ${shops.join(', ')}`;
      return {
        ...base,
        ok: false,
        text: provider
          ? `The last ${FAILURES_IN_A_ROW} shoppers could not start a payment with ${provider} (${where}). Look at ${provider}'s own status page, then at the shop's keys.`
          : `The last ${FAILURES_IN_A_ROW} checkouts ended with an error of ours (${where}). Shoppers cannot order.`,
      };
    }
    return {
      ...base,
      ok: true,
      text: last.length
        ? `Working. Last used ${ago(last[0].createdAt as Date, now)}.`
        : 'No problems. No shopper checked out on a website in the last day. Orders entered by staff or sent by a marketplace do not go through here.',
    };
  });
}

export async function checkMessages(
  db: DatabaseService,
  now: Date,
): Promise<PartCheck> {
  const base = { part: 'messages', label: 'Emails and messages' };
  const [late] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n, MIN(nextAttemptAt) AS oldest FROM job
      WHERE status = 'pending' AND nextAttemptAt < ?`,
    [new Date(now.getTime() - MESSAGE_LATE_MINUTES * 60_000)],
  );
  const [failed] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM job WHERE status = 'dead_letter' AND updatedAt >= ?`,
    [new Date(now.getTime() - HOUR)],
  );
  const waiting = Number(late.n);
  const gone = Number(failed.n);
  if (waiting > 0) {
    return {
      ...base,
      ok: false,
      text: `${plural(waiting, 'message is', 'messages are')} waiting to go out and should have gone. The oldest was due ${ago(late.oldest as Date, now)}.`,
    };
  }
  if (gone >= MESSAGES_FAILED_IN_AN_HOUR) {
    return {
      ...base,
      ok: false,
      text: `${gone} messages could not be sent in the last hour. Check that the email provider (Resend) is working.`,
    };
  }
  return {
    ...base,
    ok: true,
    text: gone
      ? `Going out on time. ${plural(gone, 'message', 'messages')} could not be sent in the last hour.`
      : 'Going out on time.',
  };
}

export async function checkDisk(path: string): Promise<PartCheck> {
  const base = { part: 'disk', label: 'Disk space', confirmations: 1 };
  const s = await statfs(path);
  const free = s.blocks ? s.bavail / s.blocks : 1;
  const gb = Math.round((s.bavail * s.bsize) / 1024 ** 3);
  const words = `${Math.round(free * 100)}% free (${gb} GB).`;
  return free < DISK_FREE_MIN
    ? {
        ...base,
        ok: false,
        text: `The server's disk is almost full: ${words} When it is full, orders and backups stop. Delete old backups or make the disk bigger.`,
      }
    : { ...base, ok: true, text: words };
}

// When a site's certificate runs out, or null when the site could not be reached.
export type CertificateEnd = (host: string) => Promise<Date | null>;

export const certificateEnd: CertificateEnd = (host) =>
  new Promise((resolve) => {
    // The date is what we came for, also when it has already passed.
    const socket = connect(
      { host, port: 443, servername: host, rejectUnauthorized: false },
      () => {
        const end = new Date(socket.getPeerCertificate().valid_to);
        socket.destroy();
        resolve(Number.isNaN(end.getTime()) ? null : end);
      },
    );
    socket.setTimeout(10_000, () => {
      socket.destroy();
      resolve(null);
    });
    socket.on('error', () => resolve(null));
  });

export async function checkCertificates(
  hosts: string[],
  now: Date,
  endOf: CertificateEnd,
): Promise<PartCheck> {
  const base = {
    part: 'certificates',
    label: 'Secure connection (certificates)',
    confirmations: 1,
  };
  const ends: { host: string; days: number }[] = [];
  for (const host of hosts) {
    const end = await endOf(host);
    if (end) {
      ends.push({
        host,
        days: Math.floor((end.getTime() - now.getTime()) / DAY),
      });
    }
  }
  if (ends.length === 0) {
    return { ...base, ok: null, text: 'Could not be looked at from here.' };
  }
  ends.sort((a, b) => a.days - b.days);
  const soon = ends.filter((e) => e.days < CERTIFICATE_DAYS_MIN);
  if (soon.length) {
    return {
      ...base,
      ok: false,
      text: `${soon.map((e) => (e.days < 0 ? `${e.host} has run out` : `${e.host} runs out in ${plural(e.days, 'day', 'days')}`)).join(', ')}. It should renew by itself about 30 days before. Check that the address still points at Requital.`,
    };
  }
  return {
    ...base,
    ok: true,
    text: `All ${ends.length} are fine. The next one to renew is ${ends[0].host}, in ${ends[0].days} days.`,
  };
}

const BACKUP_FILE = /^requital-.+-\d{14}\.sql\.gz(\.age)?$/;
const LOG_LINE =
  /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) (OK|FAILED|WARNING): ?(.*)$/;

async function tail(file: string, bytes = 16_384): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const from = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - from);
    await handle.read(buffer, 0, buffer.length, from);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

// The nightly backup, by its own log: a deploy writes a backup too, and that one must
// not hide a night that failed.
export async function checkBackup(dir: string, now: Date): Promise<PartCheck> {
  const base = { part: 'backup', label: 'Nightly backup', confirmations: 1 };
  let names: string[];
  let log: string;
  try {
    names = (await readdir(dir)).filter((n) => BACKUP_FILE.test(n));
    log = await tail(join(dir, 'backup.log'));
  } catch {
    return {
      ...base,
      ok: null,
      text: 'There are no backups on this computer.',
    };
  }
  const lines = log
    .split('\n')
    .map((l) => LOG_LINE.exec(l))
    .filter((m) => m !== null);
  // A night whose copy to the online store failed still made its backup: that is said by
  // checkOffsite.
  const last = lines[lines.length - 1];
  const failed = last?.[2] === 'FAILED' && !OFFSITE_FAILED.test(last[3]);
  const files = await Promise.all(
    names.map(async (n) => {
      const s = await stat(join(dir, n));
      return { at: s.mtime, size: s.size };
    }),
  );
  files.sort((a, b) => b.at.getTime() - a.at.getTime());
  const newest = files[0];
  const kept = newest
    ? `The newest backup is from ${ago(newest.at, now)} (${Math.max(1, Math.round(newest.size / 1024 ** 2))} MB).`
    : 'There is no backup at all.';
  if (!last) {
    return {
      ...base,
      ok: false,
      text: `The nightly backup never ran. ${kept}`,
    };
  }
  const at = new Date(last[1]);
  if (failed) {
    return {
      ...base,
      ok: false,
      text: `The last nightly backup failed ${ago(at, now)}. ${kept}`,
    };
  }
  if (now.getTime() - at.getTime() > BACKUP_DUE_HOURS * HOUR || !newest) {
    return {
      ...base,
      ok: false,
      text: `The nightly backup did not run. It last ran ${ago(at, now)}. ${kept}`,
    };
  }
  return { ...base, ok: true, text: `Last ran ${ago(at, now)}. ${kept}` };
}

// The words of tools/backup-cron.sh when the dump was fine and its copy was not.
const OFFSITE_FAILED =
  /^(off-host copy|weekly copy|pruning|rclone is not|BACKUP_S3_|not copied)/;

// The copy of the nightly backup in an online store (docs/runbook.md, "The online copy").
export async function checkOffsite(dir: string, now: Date): Promise<PartCheck> {
  const base = {
    part: 'offsite',
    label: 'Online copy of the backup',
    confirmations: 1,
  };
  let log: string;
  try {
    log = await tail(join(dir, 'backup.log'));
  } catch {
    return {
      ...base,
      ok: null,
      text: 'There are no backups on this computer.',
    };
  }
  const nights = log
    .split('\n')
    .map((l) => LOG_LINE.exec(l))
    .filter((m) => m !== null)
    .filter(
      (m) =>
        (m[2] === 'OK' && m[3].includes(' -> ')) ||
        (m[2] === 'FAILED' && OFFSITE_FAILED.test(m[3])) ||
        (m[2] === 'WARNING' && m[3].startsWith('no BACKUP_S3_BUCKET')),
    );
  const last = nights[nights.length - 1];
  if (!last || last[2] === 'WARNING') {
    return {
      ...base,
      ok: null,
      sign: 'Not set up',
      text: 'Backups are only on the server and on one PC. The steps for a copy online are in docs/runbook.md, "The online copy".',
    };
  }
  const copied = nights.filter((m) => m[2] === 'OK').pop();
  const when = copied ? `Last copied ${ago(new Date(copied[1]), now)}.` : '';
  if (last[2] === 'FAILED') {
    return {
      ...base,
      ok: false,
      text: `The last copy did not work, ${ago(new Date(last[1]), now)}. ${when || 'None has worked yet.'} Check the key and the bucket at Cloudflare; the next night catches up.`,
    };
  }
  return now.getTime() - new Date(last[1]).getTime() > BACKUP_DUE_HOURS * HOUR
    ? { ...base, ok: false, text: `Nothing was copied since. ${when}` }
    : {
        ...base,
        ok: true,
        text: `${when} It is encrypted before it leaves the server.`,
      };
}

// Written by the deploy each time it restores a fresh backup into an empty database
// and compares the two (tools/deploy/deploy.sh, step 6).
export async function checkRestore(dir: string, now: Date): Promise<PartCheck> {
  const base = {
    part: 'restore',
    label: 'Backup tried out',
    alert: false,
  };
  try {
    const at = new Date((await tail(join(dir, 'last-restore-ok.txt'))).trim());
    if (Number.isNaN(at.getTime())) throw new Error('no date');
    return {
      ...base,
      ok: true,
      text: `A backup was restored into an empty database and matched, ${ago(at, now)}. This happens at every release.`,
    };
  } catch {
    return {
      ...base,
      ok: null,
      text: 'Not noted yet. The next release tries one out and writes it here.',
    };
  }
}

// The check that runs somewhere else, because a dead server cannot say so. Asked for its
// last run, so its own silence is noticed too. `timer` is its own address on Cloudflare,
// once that is set up; until then GitHub is asked.
export async function checkOutside(
  github: string,
  now: Date,
  get: typeof fetch,
  timer?: string,
): Promise<PartCheck> {
  const base = {
    part: 'outside',
    label: 'Check from outside',
    confirmations: 3,
  };
  let at: Date;
  let emails = 'ok';
  try {
    const res = await get(timer ?? github, {
      signal: AbortSignal.timeout(10_000),
      headers: { 'user-agent': 'requital-health-check' },
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as {
      workflow_runs?: { updated_at?: string }[];
      ranAt?: string;
      emails?: string;
    };
    at = new Date(
      (timer ? body.ranAt : body.workflow_runs?.[0]?.updated_at) ?? '',
    );
    if (timer) emails = String(body.emails);
    if (Number.isNaN(at.getTime())) throw new Error('no runs');
  } catch {
    // GitHub not answering says nothing about the check. The timer not answering does.
    return timer
      ? {
          ...base,
          ok: false,
          text: 'It does not answer. Open Cloudflare, Workers & Pages, and look at the outside check.',
        }
      : {
          ...base,
          ok: null,
          text: 'Could not ask GitHub about it just now.',
        };
  }
  const late = timer ? TIMER_LATE_MINUTES * 60_000 : OUTSIDE_LATE_HOURS * HOUR;
  if (now.getTime() - at.getTime() > late) {
    return {
      ...base,
      ok: false,
      text: timer
        ? `It last ran ${ago(at, now)}. Open Cloudflare, Workers & Pages, the outside check, and look at its Cron Trigger.`
        : `It last ran ${ago(at, now)}. GitHub does not keep time. Move it to Cloudflare: docs/runbook.md, "Setting up the outside check".`,
    };
  }
  if (emails !== 'ok') {
    return {
      ...base,
      ok: false,
      text: `It looks, but cannot write to you (its emails are ${emails === 'refused' ? 'refused' : 'not set up'}). Check ALERT_RESEND_KEY and ALERT_EMAIL at Cloudflare.`,
    };
  }
  return {
    ...base,
    ok: true,
    text: `Last ran ${ago(at, now)}. It writes to you when the whole server is down.`,
  };
}

// What Google's own error means, and what to do.
export const MAPS_FIX: Record<string, string> = {
  BillingNotEnabledMapError:
    'Billing is off for the Google Cloud project. It stops the map on every shop.',
  OverQuotaMapError: 'The daily limit of the Google Maps key is used up.',
  InvalidKeyMapError: 'The Google Maps key is wrong or was deleted.',
  ExpiredKeyMapError: 'The Google Maps key has expired.',
  DeletedApiProjectMapError: 'The Google Cloud project was deleted.',
  ApiNotActivatedMapError: 'The Maps JavaScript API is off for the key.',
  ApiTargetBlockedMapError: 'The key is not allowed to use the Maps API.',
  RefererNotAllowedMapError:
    'A shop address is missing from the websites the key allows.',
};
// The report is not signed in to, so one stray request is not a problem.
export const MAPS_MIN_REPORTS = 3;

// Has Google refused the map to shoppers in the last day? Its email is the daily one of
// MapsAlertService, so this part is only shown.
export async function checkMaps(
  db: DatabaseService,
  now: Date,
): Promise<PartCheck> {
  const base = { part: 'maps', label: 'Google Maps', alert: false };
  const rows = await db.query<RowDataPacket[]>(
    `SELECT code, COUNT(DISTINCT shopId) AS shops, SUM(hitCount) AS reports,
            MAX(lastSeenAt) AS seen
       FROM mapserrorlog WHERE hitCount > 0 AND lastSeenAt >= ?
      GROUP BY code ORDER BY seen DESC`,
    [new Date(now.getTime() - DAY)],
  );
  if (rows.reduce((n, r) => n + Number(r.reports), 0) < MAPS_MIN_REPORTS) {
    return {
      ...base,
      ok: true,
      text: 'No shop reported a problem with the map in the last day.',
    };
  }
  const [mail] = await db.query<RowDataPacket[]>(
    `SELECT sentAt FROM platformalert WHERE name = 'maps_refused' AND sentAt > '2000-01-01'`,
  );
  return {
    ...base,
    ok: false,
    text: [
      'Google refuses to show the map. Shoppers can still type their address.',
      ...rows.map(
        (r) =>
          `${MAPS_FIX[r.code as string] ?? 'Google did not accept the key.'} (${r.code as string}, ${plural(Number(r.shops), 'shop', 'shops')}, last seen ${ago(r.seen as Date, now)})`,
      ),
      mail
        ? `The last warning email went out ${ago(mail.sentAt as Date, now)}.`
        : 'No warning email has gone out yet.',
    ].join(' '),
  };
}
