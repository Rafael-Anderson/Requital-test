import { Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { PlatformadminRow } from '../db/types';
import { passwordFingerprint } from './platform-two-factor.service';

const HOUR_MS = 60 * 60 * 1000;
export const SESSION_HOURS = 12;
export const TRUSTED_SESSION_DAYS = 30;
// A trusted device nobody used for this long is signed out all the same.
export const TRUSTED_IDLE_DAYS = 14;
export const STEP_UP_MINUTES = 10;
const SEEN_EVERY_MS = 5 * 60 * 1000;

export interface PlatformJwtPayload {
  sub: number;
  typ?: 'platform';
  sid?: number;
  // Fingerprint of the password the session was opened with, so changing the
  // password ends every session.
  pwf?: string;
}

export interface SessionClient {
  userAgent: string | null;
  ip: string | null;
}

interface SessionRow extends RowDataPacket {
  id: number;
  trusted: number | boolean;
  stepUpAt: Date | null;
  lastSeenAt: Date;
}

const idleSince = (now: Date) =>
  new Date(now.getTime() - TRUSTED_IDLE_DAYS * 24 * HOUR_MS);
const LIVE = `revokedAt IS NULL AND expiresAt > ? AND lastSeenAt > ?`;

@Injectable()
export class PlatformSessionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  // Opens a session. The caller has just checked the password and, when there
  // is one, the second factor, so the session starts with a fresh proof.
  async open(
    admin: PlatformadminRow,
    trusted: boolean,
    client: SessionClient,
  ): Promise<{ accessToken: string; maxAgeMs: number }> {
    const now = new Date();
    const maxAgeMs = trusted
      ? TRUSTED_SESSION_DAYS * 24 * HOUR_MS
      : SESSION_HOURS * HOUR_MS;
    const created = await this.db.execute(
      `INSERT INTO platformadminsession
         (platformAdminId, trusted, userAgent, ip, createdAt, lastSeenAt, expiresAt, stepUpAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        admin.id,
        trusted ? 1 : 0,
        client.userAgent?.slice(0, 300) ?? null,
        client.ip?.slice(0, 45) ?? null,
        now,
        now,
        new Date(now.getTime() + maxAgeMs),
        now,
      ],
    );
    const payload: PlatformJwtPayload = {
      sub: admin.id,
      typ: 'platform',
      sid: created.insertId,
      pwf: passwordFingerprint(admin.passwordHash),
    };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: Math.floor(maxAgeMs / 1000),
    });
    return { accessToken, maxAgeMs };
  }

  // The live session, or null. Also keeps "last active" up to date.
  async findLive(
    adminId: number,
    sessionId: number,
  ): Promise<SessionRow | null> {
    const now = new Date();
    const rows = await this.db.query<SessionRow[]>(
      `SELECT id, trusted, stepUpAt, lastSeenAt FROM platformadminsession
        WHERE id = ? AND platformAdminId = ? AND ${LIVE}`,
      [sessionId, adminId, now, idleSince(now)],
    );
    const session = rows[0];
    if (!session) return null;
    if (now.getTime() - session.lastSeenAt.getTime() > SEEN_EVERY_MS) {
      await this.db.execute(
        `UPDATE platformadminsession SET lastSeenAt = ? WHERE id = ? AND revokedAt IS NULL`,
        [now, session.id],
      );
    }
    return session;
  }

  static provedRecently(session: { stepUpAt: Date | null }): boolean {
    return (
      !!session.stepUpAt &&
      Date.now() - session.stepUpAt.getTime() < STEP_UP_MINUTES * 60 * 1000
    );
  }

  async markProved(adminId: number, sessionId: number): Promise<void> {
    await this.db.execute(
      `UPDATE platformadminsession SET stepUpAt = ?
        WHERE id = ? AND platformAdminId = ? AND revokedAt IS NULL`,
      [new Date(), sessionId, adminId],
    );
  }

  async list(adminId: number, currentId: number) {
    const now = new Date();
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, trusted, userAgent, ip, createdAt, lastSeenAt, expiresAt
         FROM platformadminsession
        WHERE platformAdminId = ? AND ${LIVE}
        ORDER BY id = ? DESC, lastSeenAt DESC LIMIT 100`,
      [adminId, now, idleSince(now), currentId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      current: r.id === currentId,
      trusted: !!r.trusted,
      userAgent: r.userAgent as string | null,
      ip: r.ip as string | null,
      startedAt: r.createdAt as Date,
      lastActiveAt: r.lastSeenAt as Date,
      expiresAt: r.expiresAt as Date,
    }));
  }

  // Own sessions only: another admin's id is the same 404 as a missing one.
  async end(adminId: number, sessionId: number): Promise<void> {
    const res = await this.db.execute(
      `UPDATE platformadminsession SET revokedAt = ?
        WHERE id = ? AND platformAdminId = ? AND revokedAt IS NULL`,
      [new Date(), sessionId, adminId],
    );
    if (res.affectedRows === 0)
      throw new NotFoundException('Session not found');
  }

  async endOthers(adminId: number, currentId: number): Promise<number> {
    const now = new Date();
    const res = await this.db.execute(
      `UPDATE platformadminsession SET revokedAt = ?
        WHERE platformAdminId = ? AND id <> ? AND ${LIVE}`,
      [now, adminId, currentId, now, idleSince(now)],
    );
    return res.affectedRows;
  }

  // Sign out: reads the token even when it has expired, never throws.
  async endByToken(token: unknown): Promise<void> {
    if (typeof token !== 'string' || !token) return;
    try {
      const p = await this.jwt.verifyAsync<PlatformJwtPayload>(token, {
        ignoreExpiration: true,
      });
      if (p.typ === 'platform' && p.sid) await this.end(p.sub, p.sid);
    } catch {
      // Not a session of ours, or already ended.
    }
  }
}
