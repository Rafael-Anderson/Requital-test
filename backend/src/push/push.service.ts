import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import * as webpush from 'web-push';
import { decrypt, encrypt } from '../common/crypto';
import { createLogger } from '../common/logging/logger';
import { outboundFetch } from '../common/outbound-guard';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import { platformEnv } from '../platform-config/platform-config.store';
import { sendToIPhone } from './apple-push';
import { apple, firebase } from './app-keys';
import type { AlertTopic } from './alert-topics';
import { PushRefused, sendToAndroid, type Delivery } from './firebase-push';
import { isPushEndpoint, vapidPublicKey } from './vapid';

const logger = createLogger('Push');
const TIMEOUT_MS = 10_000;
const RETRY_MS = 1500;

export interface PushMessage {
  // What it is about, so a person can turn it off. 'test' always goes through.
  topic: AlertTopic | 'test';
  title: string;
  body: string;
  // A path in the admin app.
  url: string;
  // A newer message with the same tag replaces the older one on the phone.
  tag: string;
  // How long the push service keeps trying a phone that is off.
  ttlSeconds: number;
  // Said once with the phone's usual sound: nothing has to be done.
  quiet?: boolean;
  // Set by send(): a message sent again after a doubtful answer has the same one,
  // and the app shows it once.
  id?: string;
}

// The phone app's address. It is all it takes to write to that phone, so it is
// stored encrypted like a browser's.
export interface AppAddress {
  platform: 'android' | 'ios';
  address: string;
  // iPhone only: an app started from Xcode.
  test?: boolean;
}

// One notification per order on a phone, whatever it says: somebody who works orders
// and also delivers sees the latest word, not a pile of them.
export const orderTag = (orderId: number) => `order-${orderId}`;

export interface PushKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// A browser on a phone. When the same person has the app on that kind of phone, the
// app is the one that rings.
const phoneOf = (userAgent: string | null): AppAddress['platform'] | null =>
  /Android/i.test(userAgent ?? '')
    ? 'android'
    : /iPhone|iPad|iPod/i.test(userAgent ?? '')
      ? 'ios'
      : null;

const hash = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex');

// Alerts on a staff member's own devices: the browser's own push, and the phone app
// through Google (Android) and Apple (iPhone). Only ever an extra: the app also
// polls, so nothing may depend on a message arriving. Never put a customer's
// details in one; it shows on a locked screen.
@Injectable()
export class PushService {
  constructor(private readonly db: DatabaseService) {}

  private readonly running = new Set<Promise<void>>();

  // null = the platform has no key, so nobody is offered notifications.
  publicKey(): string | null {
    return vapidPublicKey(platformEnv('WEB_PUSH_PRIVATE_KEY'));
  }

  // Which phone apps can be reached at all.
  appReady(platform: AppAddress['platform']): boolean {
    return (platform === 'android' ? firebase() : apple()) !== null;
  }

  // Nothing is set up: nobody can be told anything.
  get silent(): boolean {
    return (
      !this.publicKey() && !this.appReady('android') && !this.appReady('ios')
    );
  }

  subscribe(ctx: TenantContext, keys: PushKeys) {
    if (!isPushEndpoint(keys.endpoint)) {
      throw new BadRequestException('This browser is not supported');
    }
    return this.save(ctx, 'web', keys.endpoint, keys);
  }

  subscribeApp(ctx: TenantContext, app: AppAddress) {
    if (!this.appReady(app.platform)) {
      throw new BadRequestException('Alerts are not set up for this phone yet');
    }
    return this.save(ctx, app.platform, `${app.platform}:${app.address}`, app);
  }

  private async save(
    ctx: TenantContext,
    kind: string,
    address: string,
    data: PushKeys | AppAddress,
  ) {
    if (!ctx.sessionId || ctx.impersonatedByPlatformAdminId !== undefined) {
      throw new BadRequestException('Sign in again to turn notifications on');
    }
    // The same phone signed in as somebody else: the row moves to them.
    await this.db.execute(
      `INSERT INTO pushsubscription (shopId, userId, sessionId, endpointHash, subscription, kind) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE shopId = VALUES(shopId), userId = VALUES(userId), sessionId = VALUES(sessionId), subscription = VALUES(subscription), kind = VALUES(kind)`,
      [
        ctx.shopId,
        ctx.userId,
        ctx.sessionId,
        hash(address),
        encrypt(JSON.stringify(data)),
        kind,
      ],
    );
    // One per session, and nothing left from this person's ended sessions.
    await this.db.execute(
      `DELETE p FROM pushsubscription p
        WHERE p.userId = ? AND p.endpointHash <> ?
          AND (p.sessionId = ? OR NOT EXISTS (SELECT 1 FROM refreshtoken t
                WHERE t.familyId = p.sessionId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3)))`,
      [ctx.userId, hash(address), ctx.sessionId],
    );
    return { on: true };
  }

  async unsubscribe(ctx: TenantContext) {
    await this.db.execute(
      `DELETE FROM pushsubscription WHERE sessionId = ? AND userId = ?`,
      [ctx.sessionId ?? '', ctx.userId],
    );
    return { on: false };
  }

  // Fire and forget. Call it AFTER a commit, never inside a transaction.
  notify(shopId: number, userIds: number[], message: PushMessage): void {
    if (!userIds.length || this.silent) return;
    const job: Promise<void> = this.send(shopId, userIds, message)
      .then(() => undefined)
      .catch((error: unknown) => {
        logger.warn('push failed', {
          shopId,
          error: error instanceof Error ? error.name : 'unknown',
        });
      })
      .finally(() => this.running.delete(job));
    this.running.add(job);
  }

  // Test seam: resolves when everything handed to notify() is done.
  async settled(): Promise<void> {
    while (this.running.size) await Promise.all(this.running);
  }

  // Returns how many phones took the message.
  async send(
    shopId: number,
    userIds: number[],
    message: PushMessage,
    sessionId?: string,
  ): Promise<number> {
    if (this.silent || !userIds.length) return 0;
    // Only a phone whose session is still alive: signed out means silent. The same
    // goes for a person who muted their alerts, or turned this kind off.
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.id, p.userId, p.kind, p.subscription,
              (SELECT t.userAgent FROM refreshtoken t WHERE t.familyId = p.sessionId ORDER BY t.id DESC LIMIT 1) AS userAgent
         FROM pushsubscription p
         JOIN user u ON u.id = p.userId AND u.shopId = p.shopId AND u.disabledAt IS NULL
         LEFT JOIN alertchoice c ON c.userId = u.id
        WHERE p.shopId = ? AND p.userId IN (${userIds.map(() => '?').join(', ')})
          ${sessionId === undefined ? '' : 'AND p.sessionId = ?'}
          ${message.topic === 'test' ? '' : 'AND (c.userId IS NULL OR ((c.mutedUntil IS NULL OR c.mutedUntil <= NOW(3)) AND NOT FIND_IN_SET(?, c.off)))'}
          AND EXISTS (SELECT 1 FROM refreshtoken t
                WHERE t.familyId = p.sessionId AND t.userId = p.userId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3))`,
      [
        shopId,
        ...userIds,
        ...(sessionId === undefined ? [] : [sessionId]),
        ...(message.topic === 'test' ? [] : [message.topic]),
      ],
    );
    const unique = { ...message, id: message.id ?? randomUUID() };
    const reached = new Set<string>();
    const deliver = async (list: RowDataPacket[]) => {
      const answers = await Promise.all(
        list.map((row) => this.deliver(shopId, row, unique)),
      );
      list.forEach((row, i) => {
        if (answers[i]) reached.add(`${row.userId}:${row.kind}`);
      });
      return answers.filter(Boolean).length;
    };
    // The app first. The browser of the same kind of phone then stays quiet, so one
    // phone never rings twice; if the app could not be reached, the browser rings.
    const inApp = await deliver(rows.filter((r) => r.kind !== 'web'));
    const inBrowser = await deliver(
      rows.filter(
        (r) =>
          r.kind === 'web' &&
          !reached.has(
            `${r.userId}:${phoneOf(r.userAgent as string | null) ?? ''}`,
          ),
      ),
    );
    return inApp + inBrowser;
  }

  private async deliver(
    shopId: number,
    row: RowDataPacket,
    message: PushMessage,
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        const data: unknown = JSON.parse(decrypt(row.subscription as string));
        const outcome =
          row.kind === 'web'
            ? await this.toBrowser(data as PushKeys, message)
            : await this.toApp(data as AppAddress, message);
        if (outcome === 'gone') {
          // The phone took its permission back, or the app was removed.
          await this.db.execute(`DELETE FROM pushsubscription WHERE id = ?`, [
            row.id as number,
          ]);
        }
        return outcome === 'sent';
      } catch (error) {
        const status = error instanceof PushRefused ? error.status : null;
        // A busy service, or no answer: once more, because these orders have a clock.
        if (
          attempt === 1 &&
          (status === null || status === 429 || status >= 500)
        ) {
          await new Promise((r) => setTimeout(r, RETRY_MS));
          continue;
        }
        // The address is a secret: the kind and the status are all that is logged.
        logger.warn('push failed', {
          shopId,
          kind: row.kind as string,
          status,
          error: error instanceof Error ? error.name : 'unknown',
        });
        return false;
      }
    }
  }

  private async toApp(to: AppAddress, message: PushMessage): Promise<Delivery> {
    if (to.platform === 'android') {
      const keys = firebase();
      return keys ? sendToAndroid(keys.sender, to.address, message) : 'failed';
    }
    const keys = apple();
    return keys
      ? sendToIPhone(keys, { token: to.address, test: to.test }, message)
      : 'failed';
  }

  private async toBrowser(
    keys: PushKeys,
    { title, body, url, tag, ttlSeconds }: PushMessage,
  ): Promise<Delivery> {
    const privateKey = platformEnv('WEB_PUSH_PRIVATE_KEY');
    const publicKey = this.publicKey();
    if (!privateKey || !publicKey) return 'failed';
    const request = webpush.generateRequestDetails(
      {
        endpoint: keys.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      },
      JSON.stringify({ title, body, url, tag }),
      {
        vapidDetails: { subject: 'https://requital.io', publicKey, privateKey },
        TTL: ttlSeconds,
        urgency: 'high',
        contentEncoding: 'aes128gcm',
      },
    );
    const headers = Object.fromEntries(
      Object.entries(request.headers)
        .filter(([name]) => name.toLowerCase() !== 'content-length')
        .map(([name, value]) => [name, String(value)]),
    );
    const res = await outboundFetch('web_push')(request.endpoint, {
      method: 'POST',
      headers,
      body: new Uint8Array(request.body as Buffer),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    if (!res.ok) throw new PushRefused(res.status);
    return 'sent';
  }
}
