import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import type { TenantContext } from '../common/tenant-context';
import { DatabaseService } from '../database/database.service';
import type { AlertChoicesDto, AlertDeviceDto } from './alerts.controller';
import { ALERT_TOPICS, parseOff, type AlertTopic } from './alert-topics';
import { firebase } from './app-keys';
import { PushService } from './push.service';

@Injectable()
export class AlertsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly push: PushService,
  ) {}

  async get(ctx: TenantContext) {
    return {
      // What the Android app needs to be reachable. null = not set up yet.
      android: firebase()?.client ?? null,
      ios: this.push.appReady('ios'),
      topics: this.topics(ctx),
      ...(await this.choices(ctx)),
    };
  }

  // Only what this person can be told about at all.
  private topics(ctx: TenantContext): AlertTopic[] {
    const orders = ctx.role !== 'rider' && ctx.role !== 'viewer';
    const delivers = ctx.role === 'rider' || ctx.canDeliver === true;
    return ALERT_TOPICS.filter((t) =>
      t === 'marketplace' || t === 'orders' ? orders : delivers,
    );
  }

  private async choices(ctx: TenantContext) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT off, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), mutedUntil)) AS seconds
         FROM alertchoice WHERE userId = ? AND shopId = ?`,
      [ctx.userId, ctx.shopId],
    );
    return {
      off: parseOff((rows[0]?.off as string) ?? null),
      // Seconds, not a time: a phone with a wrong clock still shows it right.
      mutedSeconds: Number(rows[0]?.seconds ?? 0),
    };
  }

  async choose(ctx: TenantContext, dto: AlertChoicesDto) {
    const off = dto.off === undefined ? null : dto.off.join(',');
    const mute = dto.muteMinutes ?? null;
    // Only what was sent changes.
    await this.db.execute(
      `INSERT INTO alertchoice (userId, shopId, off, mutedUntil, updatedAt)
       VALUES (?, ?, COALESCE(?, ''), IF(COALESCE(?, 0) = 0, NULL, NOW(3) + INTERVAL ? MINUTE), NOW(3))
       ON DUPLICATE KEY UPDATE
         off = COALESCE(?, off),
         mutedUntil = IF(? IS NULL, mutedUntil, IF(? = 0, NULL, NOW(3) + INTERVAL ? MINUTE)),
         updatedAt = NOW(3)`,
      [
        ctx.userId,
        ctx.shopId,
        off,
        mute,
        mute ?? 0,
        off,
        mute,
        mute,
        mute ?? 0,
      ],
    );
    return this.choices(ctx);
  }

  async deviceOn(ctx: TenantContext, dto: AlertDeviceDto) {
    return this.push.subscribeApp(ctx, {
      platform: dto.platform,
      address: dto.address,
      ...(dto.platform === 'ios' && dto.test ? { test: true } : {}),
    });
  }

  deviceOff(ctx: TenantContext) {
    return this.push.unsubscribe(ctx);
  }

  async test(ctx: TenantContext) {
    const sent = await this.push.send(
      ctx.shopId,
      [ctx.userId],
      {
        topic: 'test',
        title: 'Alerts work',
        body: 'A new order rings like this',
        url:
          ctx.role === 'rider' ? '/deliveries/me' : '/settings/notifications',
        tag: 'test',
        ttlSeconds: 60,
      },
      ctx.sessionId ?? '',
    );
    return { sent: sent > 0 };
  }
}
