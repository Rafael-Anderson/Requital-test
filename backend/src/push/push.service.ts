import { createHash } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import * as webpush from 'web-push';
import { decrypt, encrypt } from '../common/crypto';
import { createLogger } from '../common/logging/logger';
import { outboundFetch } from '../common/outbound-guard';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import { platformEnv } from '../platform-config/platform-config.store';
import { isPushEndpoint, vapidPublicKey } from './vapid';

const logger = createLogger('Push');
const TIMEOUT_MS = 10_000;

export interface PushMessage {
  title: string;
  body: string;
  // A path in the admin app.
  url: string;
  // A newer message with the same tag replaces the older one on the phone.
  tag: string;
  // How long the push service keeps trying a phone that is off.
  ttlSeconds: number;
}

// One notification per order on a phone, whatever it says: somebody who works orders
// and also delivers sees the latest word, not a pile of them.
export const orderTag = (orderId: number) => `order-${orderId}`;

export interface PushKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const hash = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex');

// Web push to a staff member's own phones. Only ever an extra: the app also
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

  async subscribe(ctx: TenantContext, keys: PushKeys) {
    if (!ctx.sessionId || ctx.impersonatedByPlatformAdminId !== undefined) {
      throw new BadRequestException('Sign in again to turn notifications on');
    }
    if (!isPushEndpoint(keys.endpoint)) {
      throw new BadRequestException('This browser is not supported');
    }
    const subscription = encrypt(JSON.stringify(keys));
    // The same phone signed in as somebody else: the row moves to them.
    await this.db.execute(
      `INSERT INTO pushsubscription (shopId, userId, sessionId, endpointHash, subscription) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE shopId = VALUES(shopId), userId = VALUES(userId), sessionId = VALUES(sessionId), subscription = VALUES(subscription)`,
      [
        ctx.shopId,
        ctx.userId,
        ctx.sessionId,
        hash(keys.endpoint),
        subscription,
      ],
    );
    // One per session, and nothing left from this person's ended sessions.
    await this.db.execute(
      `DELETE p FROM pushsubscription p
        WHERE p.userId = ? AND p.endpointHash <> ?
          AND (p.sessionId = ? OR NOT EXISTS (SELECT 1 FROM refreshtoken t
                WHERE t.familyId = p.sessionId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3)))`,
      [ctx.userId, hash(keys.endpoint), ctx.sessionId],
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
    if (!userIds.length || !this.publicKey()) return;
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
    const privateKey = platformEnv('WEB_PUSH_PRIVATE_KEY');
    const publicKey = this.publicKey();
    if (!privateKey || !publicKey || !userIds.length) return 0;
    // Only a phone whose session is still alive: signed out means silent.
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.id, p.subscription FROM pushsubscription p
         JOIN user u ON u.id = p.userId AND u.shopId = p.shopId AND u.disabledAt IS NULL
        WHERE p.shopId = ? AND p.userId IN (${userIds.map(() => '?').join(', ')})
          ${sessionId === undefined ? '' : 'AND p.sessionId = ?'}
          AND EXISTS (SELECT 1 FROM refreshtoken t
                WHERE t.familyId = p.sessionId AND t.userId = p.userId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3))`,
      [shopId, ...userIds, ...(sessionId === undefined ? [] : [sessionId])],
    );
    const { ttlSeconds, ...payload } = message;
    const results = await Promise.all(
      rows.map(async (row) => {
        try {
          const keys = JSON.parse(
            decrypt(row.subscription as string),
          ) as PushKeys;
          const request = webpush.generateRequestDetails(
            {
              endpoint: keys.endpoint,
              keys: { p256dh: keys.p256dh, auth: keys.auth },
            },
            JSON.stringify(payload),
            {
              vapidDetails: {
                subject: 'https://requital.io',
                publicKey,
                privateKey,
              },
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
          if (res.status === 404 || res.status === 410) {
            // The phone took its permission back, or the app was removed.
            await this.db.execute(`DELETE FROM pushsubscription WHERE id = ?`, [
              row.id as number,
            ]);
            return false;
          }
          if (!res.ok) {
            // The address is a secret: the status is all that is logged.
            logger.warn('push refused', { shopId, status: res.status });
          }
          return res.ok;
        } catch (error) {
          logger.warn('push failed', {
            shopId,
            error: error instanceof Error ? error.name : 'unknown',
          });
          return false;
        }
      }),
    );
    return results.filter(Boolean).length;
  }
}
