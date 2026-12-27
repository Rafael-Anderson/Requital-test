import { Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { PlatformadminRow } from '../db/types';
import type { PlatformLoginDto } from './dto/platform-login.dto';
import { PlatformTwoFactorService } from './platform-two-factor.service';
import {
  PlatformSessionsService,
  type SessionClient,
} from './platform-sessions.service';

// Same progressive-delay shape as AuthService's merchant login lockout (see
// that file's own comment for the reasoning) — copied rather than shared,
// since platformadmin and user are deliberately separate tables/tiers with
// no common base to hang a shared helper off without a premature abstraction.
const LOGIN_LOCKOUT_THRESHOLD = 5;
const LOGIN_LOCKOUT_BASE_DELAY_SECONDS = 2;
const LOGIN_LOCKOUT_MAX_DELAY_SECONDS = 60;

@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly sessions: PlatformSessionsService,
    private readonly twoFactor: PlatformTwoFactorService,
  ) {}

  async login(dto: PlatformLoginDto, client: SessionClient) {
    const admin = await this.findByEmail(dto.email);

    if (admin && this.isWithinLoginCooldown(admin)) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (!admin || !(await bcrypt.compare(dto.password, admin.passwordHash))) {
      if (admin) {
        await this.db.execute(
          `UPDATE platformadmin SET failedLoginAttempts = failedLoginAttempts + 1, lastFailedLoginAt = ? WHERE id = ?`,
          [new Date(), admin.id],
        );
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    // Enrolled: a partial login. No cookie is issued until /login/mfa succeeds.
    if (await this.twoFactor.isEnrolled(admin.id)) {
      return {
        mfaRequired: true as const,
        mfaToken: await this.twoFactor.issueMfaToken(admin),
      };
    }
    return this.completeLogin(admin, false, client);
  }

  // Only this step can trust a device: staying signed in for a month needs a
  // second factor.
  async loginMfa(
    dto: { mfaToken: string; code: string; trustDevice?: boolean },
    client: SessionClient,
  ) {
    const { adminId, pwf } = await this.twoFactor.readMfaToken(dto.mfaToken);
    const admin = await this.findById(adminId);
    if (!admin || !this.twoFactor.matchesPassword(pwf, admin.passwordHash)) {
      throw new UnauthorizedException('Your sign-in expired. Start again.');
    }
    await this.twoFactor.verifyLoginCode(admin.id, dto.code);
    return this.completeLogin(admin, dto.trustDevice === true, client);
  }

  private async completeLogin(
    admin: PlatformadminRow,
    trusted: boolean,
    client: SessionClient,
  ) {
    await this.db.execute(
      `UPDATE platformadmin SET failedLoginAttempts = 0, lastFailedLoginAt = NULL, lastLoginAt = ? WHERE id = ?`,
      [new Date(), admin.id],
    );

    const session = await this.sessions.open(admin, trusted, client);
    return {
      ...session,
      admin: this.toResponse(admin),
    };
  }

  private isWithinLoginCooldown(admin: {
    failedLoginAttempts: number;
    lastFailedLoginAt: Date | null;
  }): boolean {
    if (
      admin.failedLoginAttempts < LOGIN_LOCKOUT_THRESHOLD ||
      !admin.lastFailedLoginAt
    ) {
      return false;
    }
    const delaySeconds = Math.min(
      LOGIN_LOCKOUT_MAX_DELAY_SECONDS,
      LOGIN_LOCKOUT_BASE_DELAY_SECONDS **
        (admin.failedLoginAttempts - LOGIN_LOCKOUT_THRESHOLD + 1),
    );
    const elapsedMs = Date.now() - admin.lastFailedLoginAt.getTime();
    return elapsedMs < delaySeconds * 1000;
  }

  private async findById(id: number): Promise<PlatformadminRow | null> {
    const rows = await this.db.query<(PlatformadminRow & RowDataPacket)[]>(
      `SELECT * FROM platformadmin WHERE id = ?`,
      [id],
    );
    return rows[0] ?? null;
  }

  private async findByEmail(email: string): Promise<PlatformadminRow | null> {
    const rows = await this.db.query<(PlatformadminRow & RowDataPacket)[]>(
      `SELECT * FROM platformadmin WHERE email = ?`,
      [email],
    );
    return rows[0] ?? null;
  }

  private toResponse(admin: PlatformadminRow) {
    return { id: admin.id, email: admin.email, name: admin.name };
  }
}
