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
        : 'No problems. Nobody checked out in the last day.',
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
    `SELECT COUNT(*) AS n FROM job WHERE status = 'failed' AND updatedAt >= ?`,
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
  const last = lines[lines.length - 1];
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
  if (last[2] === 'FAILED') {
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

// The check that runs somewhere else (GitHub), because a dead server cannot say so.
// Asked for its last run, so its own silence is noticed too.
export async function checkOutside(
  runsUrl: string,
  now: Date,
  get: typeof fetch,
): Promise<PartCheck> {
  const base = {
    part: 'outside',
    label: 'Check from outside',
    confirmations: 3,
  };
  let at: Date;
  try {
    const res = await get(runsUrl, {
      signal: AbortSignal.timeout(10_000),
      headers: { 'user-agent': 'requital-health-check' },
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as {
      workflow_runs?: { updated_at?: string }[];
    };
    at = new Date(body.workflow_runs?.[0]?.updated_at ?? '');
    if (Number.isNaN(at.getTime())) throw new Error('no runs');
  } catch {
    return {
      ...base,
      ok: null,
      text: 'Could not ask GitHub about it just now.',
    };
  }
  return now.getTime() - at.getTime() > OUTSIDE_LATE_HOURS * HOUR
    ? {
        ...base,
        ok: false,
        text: `It last ran ${ago(at, now)}. Open the repository on GitHub, choose Actions, then Outside check, and turn it on again.`,
      }
    : {
        ...base,
        ok: true,
        text: `Last ran ${ago(at, now)}. It writes to you when the whole server is down.`,
      };
}
