import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import type { UserRow } from '../db/types';
import { generateOpaqueToken, hashToken } from '../common/token-hash';
import { escapeHtml } from '../common/email';
import { JobsService } from '../jobs/jobs.service';
import { SignupDto } from './dto/signup.dto';
import { RESERVED_SUBDOMAINS, countryCodeFor } from '../shop/constants';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { AcceptInviteDto } from './dto/accept-invite.dto';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import { PasswordPolicyService } from '../common/password-policy/password-policy.service';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { BillingTrialService } from '../billing/billing-trial.service';
import {
  BILLING_OFFLINE_MESSAGE,
  isBillingSuspension,
  maySignIn,
} from '../common/shop-suspension';
import { NO_SESSION_META, type SessionMeta } from './session-meta';
import { DIAL_CODES, normalizePhoneToE164 } from '../common/phone';
import { requitalEmailHeaderRow } from '../common/brand-email';

const BCRYPT_ROUNDS = 10;
const ACCESS_TOKEN_LIFETIME = '15m';
const ACCESS_TOKEN_LIFETIME_SECONDS = 15 * 60;
const REFRESH_TOKEN_LIFETIME_DAYS = 30;
// See issueImpersonationTokenForShop's own comment for why this is shorter
// and non-refreshable, unlike a normal merchant session.
const IMPERSONATION_TOKEN_LIFETIME = '1h';
const IMPERSONATION_TOKEN_LIFETIME_SECONDS = 60 * 60;
const RESET_TOKEN_LIFETIME_MINUTES = 30;
const VERIFICATION_TOKEN_LIFETIME_HOURS = 24;
const INVITE_TOKEN_LIFETIME_DAYS = 7;
// Bounds the bcrypt work of one phone login.
const MAX_LOGIN_CANDIDATES = 10;
// Progressive login delay, not a hard lockout — see login()'s own comment
// for the reasoning. No friction for the first few genuine typos; only
// consecutive failures at/above this count start requiring a wait.
const LOGIN_LOCKOUT_THRESHOLD = 5;
const LOGIN_LOCKOUT_BASE_DELAY_SECONDS = 2;
const LOGIN_LOCKOUT_MAX_DELAY_SECONDS = 60;
// Where signup/forgot-password/verify-email links point — the admin app,
// not this API. No equivalent to storefront's STOREFRONT_URL existed yet
// since nothing before this generated a link into the admin frontend.
const ADMIN_URL = process.env.ADMIN_URL ?? 'http://localhost:3001';
// Dev-only escape hatch: with no real email-sending infrastructure wired up
// yet (see common/email.ts), the actual link is only ever visible in the
// stubbed console log — echoing it back in the API response too keeps the
// reset/verify flow testable end-to-end without inbox access. Never do this
// in production: it would let anyone reset anyone else's password by just
// knowing their email address.
const isDev = process.env.NODE_ENV !== 'production';
// A bcrypt hash (cost 10) of a random value nobody holds: compared against when
// there is no account, so an unknown login takes as long as a wrong password.
const UNUSABLE_HASH =
  '$2b$10$Atefw6jvc2VB1VcMXAKegOWDCZ.s0KvWG9gzCdbVd8B5aqnyhE5Sa';
// The two ways a staff invite or a reset link travels. A link the shop hands
// over itself proves nothing about the inbox, so it never verifies the email.
export const INVITE_EMAILED = 'staff_invite';
export const INVITE_HANDED = 'staff_invite_link';

type UserWithRelations = UserRow & {
  outlet?: { id: number; name: string } | null;
  shop?: {
    name: string;
    suspendedAt: Date | null;
    suspensionReason: string | null;
  };
};

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly auditLogService: AuditLogService,
    private readonly jobsService: JobsService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly twoFactor: TwoFactorService,
    private readonly trial: BillingTrialService,
  ) {}

  async signup(dto: SignupDto, meta: SessionMeta = NO_SESSION_META) {
    if (RESERVED_SUBDOMAINS.includes(dto.subdomain)) {
      throw new BadRequestException('This subdomain is reserved');
    }
    const existingRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [dto.subdomain],
    );
    if (existingRows.length > 0) {
      throw new ConflictException('This subdomain is already taken');
    }

    await this.passwordPolicy.assertAcceptable(dto.password, {
      email: dto.email,
      name: dto.name,
      shopName: dto.shopName,
      subdomain: dto.subdomain,
      phone: dto.phone,
    });
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    let userId: number;
    try {
      userId = await this.db.transaction(async (conn) => {
        const [shopResult] = await conn.query(
          `INSERT INTO shop (name, subdomain, businessType, trn, websiteUrl, address, operatingModel, branchCount, productEditorMode, country, countryCode, getReadySince)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            dto.shopName,
            dto.subdomain,
            dto.businessType ?? null,
            dto.trn ?? null,
            dto.websiteUrl ?? null,
            dto.address ?? null,
            dto.operatingModel?.join(',') ?? null,
            dto.branchCount ?? null,
            // Unlike its neighbors here, productEditorMode is NOT NULL (with
            // a DB default of 'simple') — a default only applies when a
            // column is omitted from the INSERT entirely, not when an
            // explicit NULL is passed, so this one needs its own fallback.
            dto.productEditorMode ?? 'simple',
            dto.country ?? null,
            countryCodeFor(dto.country),
            new Date(),
          ],
        );
        const shopId = (shopResult as { insertId: number }).insertId;
        // Every shop starts with one outlet so orders/inventory (both
        // outlet-scoped) are usable immediately after signup, without
        // forcing the merchant through outlet setup first.
        await conn.query(`INSERT INTO outlet (shopId, name) VALUES (?, ?)`, [
          shopId,
          'Main Branch',
        ]);

        // ...and with the same two tax classes migration 20260929120000 gave
        // every existing shop. Without this a shop created AFTER that migration
        // would have none, so a product with no class of its own would have no
        // default to fall back to - the migration seeded history, this seeds the
        // future. `rate` reads the shop's own column default (0), which is what
        // a brand-new shop's taxRate is.
        await conn.query(
          `INSERT INTO taxclass (shopId, name, rate, type, isDefault, updatedAt)
           VALUES (?, 'Standard', (SELECT taxRate FROM shop WHERE id = ?), 'standard', TRUE, ?),
                  (?, 'Zero rated', 0, 'zero', FALSE, ?)`,
          [shopId, shopId, new Date(), shopId, new Date()],
        );
        const [userResult] = await conn.query(
          `INSERT INTO user (shopId, name, email, phone, passwordHash, role, isOwner)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
          [
            shopId,
            dto.name,
            dto.email,
            dto.phone ?? null,
            passwordHash,
            'admin',
          ],
        );
        // The free trial, once Requital charges for plans. Does nothing until then.
        await this.trial.startForNewShop(conn, shopId);
        return (userResult as { insertId: number }).insertId;
      });
    } catch (error) {
      this.handleUserCreateError(error);
    }

    const user = await this.findByIdOrThrow(userId);
    const devVerificationLink = await this.sendVerificationEmail(user);
    return {
      ...(await this.issueTokenPair(user, { meta })),
      ...(devVerificationLink ? { devVerificationLink } : {}),
    };
  }

  // Per-IP brute-force protection is the ThrottlerGuard on this endpoint
  // (5/min/IP, see auth.controller.ts) — this is the complementary
  // per-account layer, since a distributed attacker spread across many IPs
  // is invisible to per-IP throttling. Deliberately a *progressive delay*,
  // not a hard lockout: a real account can never be denied service by
  // someone who merely knows its email and guesses wrong — the correct
  // password always succeeds immediately once the (capped) delay since the
  // last failure has elapsed, and the counter resets to 0 on success. A true
  // lockedUntil-style lockout would let an attacker who knows a merchant's
  // email address indefinitely deny them access to their own shop, which is
  // a worse outcome than the brute-force risk it would prevent.
  //
  // The response is identical (401 "Invalid login or password") whether the
  // account doesn't exist, the password is wrong, or the account is within its
  // cooldown window — bcrypt.compare is skipped in the cooldown case (same
  // as the already-existing no-such-user fast path), so this doesn't add a
  // new distinguishable timing/response class beyond what already existed.
  // The identifier is an email or a phone. An email names one account; a phone
  // may belong to accounts at several shops, so the password is checked against
  // each and only then are the matching shops offered (by name, to someone who
  // has just proved the password). Unknown identifier, wrong password, cooldown
  // and an account that was never activated all answer the same 401.
  async login(dto: LoginDto, meta: SessionMeta = NO_SESSION_META) {
    const identifier = (dto.identifier ?? dto.email ?? '').trim();
    const candidates = await this.findLoginCandidates(identifier);
    const matched: UserWithRelations[] = [];
    const failed: UserWithRelations[] = [];
    let compared = 0;
    for (const user of candidates) {
      if (this.isWithinLoginCooldown(user)) continue;
      compared += 1;
      if (await bcrypt.compare(dto.password, user.passwordHash)) {
        matched.push(user);
      } else failed.push(user);
    }
    // Same work whether or not anyone matched the identifier, so the response
    // time does not say that an account exists.
    const floor = identifier.includes('@') ? 1 : 2;
    for (; compared < floor; compared += 1) {
      await bcrypt.compare(dto.password, UNUSABLE_HASH);
    }

    if (matched.length === 0) {
      if (failed.length) {
        await this.db.execute(
          `UPDATE user SET failedLoginAttempts = failedLoginAttempts + 1, lastFailedLoginAt = ? WHERE id IN (${failed.map(() => '?').join(', ')})`,
          [new Date(), ...failed.map((u) => u.id)],
        );
      }
      throw new UnauthorizedException('Invalid login or password');
    }

    // Checked only after a correct password, deliberately — this is the
    // real "shop offline" enforcement point for merchant login (see
    // AuthGuard's matching per-request check for an already-issued token,
    // and PublicService.resolveShop for the storefront half).
    const usable = matched.filter(
      (u) => maySignIn(u.role, u.shop) && !u.disabledAt,
    );
    if (usable.length === 0) {
      throw new ForbiddenException(
        matched.some((u) => u.disabledAt)
          ? 'This account is switched off. Ask your shop to switch it on.'
          : matched.some((u) => isBillingSuspension(u.shop?.suspensionReason))
            ? BILLING_OFFLINE_MESSAGE
            : 'This shop has been suspended',
      );
    }
    const user =
      dto.shopId !== undefined
        ? usable.find((u) => u.shopId === dto.shopId)
        : usable[0];
    if (!user) throw new UnauthorizedException('Invalid login or password');
    if (usable.length > 1 && dto.shopId === undefined) {
      return {
        chooseShop: true as const,
        shops: usable.map((u) => ({
          shopId: u.shopId,
          name: u.shop?.name ?? '',
          role: u.role,
        })),
      };
    }

    if (user.failedLoginAttempts > 0) {
      await this.db.execute(
        `UPDATE user SET failedLoginAttempts = 0, lastFailedLoginAt = NULL WHERE id = ?`,
        [user.id],
      );
    }
    // A second factor turns the password step into a PARTIAL login: no session
    // (no cookies, no refresh row) exists until POST /auth/login/mfa succeeds.
    // The only thing handed back is a 5 minute pending token that is not
    // accepted anywhere as a session (see TwoFactorService.issueMfaToken).
    if (await this.twoFactor.isEnrolled(user.id)) {
      return {
        mfaRequired: true as const,
        mfaToken: await this.twoFactor.issueMfaToken(user),
      };
    }
    await this.auditLogService.log(
      { shopId: user.shopId, actorUserId: user.id, actorLabel: user.name },
      { action: 'auth.login', entityType: 'auth', entityId: user.id },
    );
    return this.issueTokenPair(user, { meta });
  }

  // Step two of a login for a user with two-factor on: the pending token plus a
  // current TOTP code or an unused recovery code. A wrong code counts toward
  // the per-user lockout inside MfaStore (it also covers password-less guessing
  // of the token, which needs the password first).
  async loginMfa(
    dto: { mfaToken: string; code: string },
    meta: SessionMeta = NO_SESSION_META,
  ) {
    const { userId, pwf } = await this.twoFactor.readMfaToken(dto.mfaToken);
    const user = await this.findById(userId);
    // The pending token is bound to the password it was minted for.
    if (!user || !this.twoFactor.matchesPassword(pwf, user.passwordHash)) {
      throw new UnauthorizedException('Your sign-in expired. Start again.');
    }
    if (user.disabledAt) {
      throw new ForbiddenException('This account is switched off');
    }
    if (!maySignIn(user.role, user.shop)) {
      throw new ForbiddenException(
        isBillingSuspension(user.shop?.suspensionReason)
          ? BILLING_OFFLINE_MESSAGE
          : 'This shop has been suspended',
      );
    }
    const kind = await this.twoFactor.verifyLoginCode(user.id, dto.code);
    await this.auditLogService.log(
      { shopId: user.shopId, actorUserId: user.id, actorLabel: user.name },
      {
        action: 'auth.login',
        entityType: 'auth',
        entityId: user.id,
        metadata: { mfa: kind },
      },
    );
    return this.issueTokenPair(user, { meta });
  }

  private isWithinLoginCooldown(user: {
    failedLoginAttempts: number;
    lastFailedLoginAt: Date | null;
  }): boolean {
    if (
      user.failedLoginAttempts < LOGIN_LOCKOUT_THRESHOLD ||
      !user.lastFailedLoginAt
    ) {
      return false;
    }
    const delaySeconds = Math.min(
      LOGIN_LOCKOUT_MAX_DELAY_SECONDS,
      LOGIN_LOCKOUT_BASE_DELAY_SECONDS **
        (user.failedLoginAttempts - LOGIN_LOCKOUT_THRESHOLD + 1),
    );
    const elapsedMs = Date.now() - user.lastFailedLoginAt.getTime();
    return elapsedMs < delaySeconds * 1000;
  }

  // New access+refresh pair for the same session family — the presented
  // refresh token is consumed (rotated) in the same operation, never left
  // valid for a second use. See the CAS comment below for why a second
  // presentation of the same token — genuine theft or two requests racing
  // the same token — is treated identically.
  async refresh(
    dto: { refreshToken: string },
    meta: SessionMeta = NO_SESSION_META,
  ) {
    const tokenHash = hashToken(dto.refreshToken);
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM refreshtoken WHERE tokenHash = ?`,
      [tokenHash],
    );
    const stored = storedRows[0];
    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if ((stored.expiresAt as Date) < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }
    // Read before the transaction below: nothing inside it may touch the pool.
    const user = await this.findById(stored.userId as number);
    if (!user || user.disabledAt) {
      throw new UnauthorizedException('User no longer exists');
    }

    // CAS, same pattern as the order-status transition in orders.service.ts:
    // the WHERE re-checks revokedAt at the moment this UPDATE takes its row
    // lock, so only one caller can ever "win" rotating a given token even
    // under concurrency. The claim and the INSERT of the successor row are ONE
    // transaction on purpose: AuthGuard rejects an access token whose session
    // (family) has no live refresh row, so a gap between "old row revoked" and
    // "new row inserted" would 401 a concurrent request of a healthy session.
    const rotated = await this.db.transaction(async (conn) => {
      const [claimed] = await conn.query<ResultSetHeader>(
        `UPDATE refreshtoken SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL`,
        [new Date(), stored.id],
      );
      if (claimed.affectedRows === 0) return null;
      return this.issueTokenPair(user, {
        familyId: stored.familyId as string,
        meta,
        conn,
      });
    });
    if (!rotated) {
      // Lost the race, or this token was already rotated earlier — either
      // way, someone is presenting a token that's no longer the live edge
      // of this session's chain. Kill the whole family rather than just
      // this token: a stolen-then-reused token must not be able to keep
      // refreshing from wherever it branched off.
      await this.db.execute(
        `UPDATE refreshtoken SET revokedAt = ? WHERE familyId = ? AND revokedAt IS NULL`,
        [new Date(), stored.familyId],
      );
      throw new UnauthorizedException(
        'Refresh token reuse detected. All sessions revoked, please log in again',
      );
    }
    return rotated;
  }

  // Revokes the whole session family the presented token belongs to (one
  // login = one family, refreshed many times) — not just that one token.
  // Idempotent and never reveals whether the token was valid, unknown, or
  // already revoked: logout always reports success.
  async logout(dto: { refreshToken: string }) {
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT familyId, userId FROM refreshtoken WHERE tokenHash = ?`,
      [hashToken(dto.refreshToken)],
    );
    const stored = storedRows[0];
    if (stored) {
      await this.db.execute(
        `UPDATE refreshtoken SET revokedAt = ? WHERE familyId = ? AND revokedAt IS NULL`,
        [new Date(), stored.familyId],
      );
      // This phone goes quiet, and a rider signed in nowhere is not online.
      await this.db.execute(
        `DELETE FROM pushsubscription WHERE sessionId = ?`,
        [stored.familyId],
      );
      await this.db.execute(
        `UPDATE driver d SET d.isOnline = 0, d.onlineChangedAt = NOW(3)
          WHERE d.userId = ? AND d.isOnline = 1 AND NOT EXISTS (SELECT 1 FROM refreshtoken t
                WHERE t.userId = d.userId AND t.revokedAt IS NULL AND t.expiresAt > NOW(3))`,
        [stored.userId],
      );
    }
    return { success: true };
  }

  async me(ctx: TenantContext) {
    const user = await this.findByIdOrThrow(ctx.userId);
    return {
      ...this.toUserResponse(user),
      // Drives the impersonation banner in the merchant admin UI — see
      // AppChrome/ImpersonationBanner. Absent (not merely false) on a
      // normal session so a stale/older frontend build simply never
      // notices the field, no behavior change.
      impersonating: ctx.impersonatedByPlatformAdminId !== undefined,
      // Drives the Security page and the "set up two-factor to continue"
      // redirect. Never carries a secret.
      twoFactor: await this.twoFactor.meState(ctx),
      // Set only while the shop is offline for its plan: the admin then shows the plan
      // page and the data download, and nothing else.
      ...(user.shop?.suspendedAt &&
      isBillingSuspension(user.shop.suspensionReason)
        ? { billingLocked: user.shop.suspensionReason }
        : {}),
    };
  }

  // Staff member follows the emailed link and sets their own password —
  // also marks the account verified (clicking a link only they could have
  // received from their own inbox is itself a verification) and logs them
  // straight in, same as signup does.
  async acceptInvite(
    dto: AcceptInviteDto,
    meta: SessionMeta = NO_SESSION_META,
  ) {
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM authtoken WHERE tokenHash = ?`,
      [hashToken(dto.token)],
    );
    const stored = storedRows[0];
    if (
      !stored ||
      (stored.purpose !== INVITE_EMAILED && stored.purpose !== INVITE_HANDED) ||
      (stored.expiresAt as Date) < new Date()
    ) {
      throw new BadRequestException(
        'This invite link is invalid or has expired',
      );
    }
    // Policy BEFORE the single-use claim, so a rejected weak password does
    // not burn the invite link.
    await this.assertPasswordForUser(dto.password, stored.userId as number);
    const claimed = await this.db.execute(
      `UPDATE authtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
      [new Date(), stored.id],
    );
    if (claimed.affectedRows === 0) {
      throw new BadRequestException('This invite link has already been used');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    await this.db.execute(
      `UPDATE user SET passwordHash = ?, invitePending = false,
              emailVerified = IF(? = 1, true, emailVerified) WHERE id = ?`,
      [passwordHash, stored.purpose === INVITE_EMAILED ? 1 : 0, stored.userId],
    );
    const user = await this.findByIdOrThrow(stored.userId as number);
    if (user.disabledAt || user.shop?.suspendedAt) {
      throw new ForbiddenException('This account is switched off');
    }
    return this.issueTokenPair(user, { meta });
  }

  async confirmPassword(ctx: TenantContext, password: string) {
    const user = await this.findByIdOrThrow(ctx.userId);
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      // Not a 401: that would look like the session is over.
      throw new BadRequestException('Your password is incorrect');
    }
    return { ok: true };
  }

  async changePassword(ctx: TenantContext, dto: ChangePasswordDto) {
    const user = await this.findByIdOrThrow(ctx.userId);
    if (user.email && !user.emailVerified) {
      throw new ForbiddenException(
        'Verify your email before changing your password',
      );
    }
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    await this.passwordPolicy.assertAcceptable(dto.newPassword, {
      email: user.email,
      name: user.name,
      shopName: user.shop?.name,
    });
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.db.transaction(async (conn) => {
      await conn.query(`UPDATE user SET passwordHash = ? WHERE id = ?`, [
        passwordHash,
        ctx.userId,
      ]);
      // A changed password should end every other session too, not just
      // require re-login on this one device eventually.
      await conn.query(
        `UPDATE refreshtoken SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL`,
        [new Date(), ctx.userId],
      );
      // A password-reset link issued before this change (e.g. an old email
      // still sitting in an inbox) must not still be redeemable afterward —
      // the password it would "reset" no longer matches what the user
      // thinks their account's state is.
      await conn.query(
        `UPDATE authtoken SET usedAt = ? WHERE userId = ? AND purpose = 'password_reset' AND usedAt IS NULL`,
        [new Date(), ctx.userId],
      );
    });
    return { success: true };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const identifier = (dto.identifier ?? dto.email ?? '').trim();
    const candidates = (await this.findLoginCandidates(identifier)).filter(
      (u) => u.email && !u.disabledAt && !u.invitePending,
    );
    // A phone at several shops gets one email per account.
    let last: { success: boolean; devResetLink?: string } = { success: true };
    for (const user of candidates) last = await this.sendResetEmail(user);
    // Same response shape whether or not the email exists — don't let this
    // endpoint be used to enumerate registered accounts.
    return last;
  }

  // Emails a password-reset link to an account that has an email.
  async sendResetEmail(user: {
    id: number;
    shopId: number;
    name: string;
    email: string | null;
  }) {
    if (!user.email) return { success: true };
    // A new request supersedes any still-outstanding one — otherwise
    // multiple valid reset links for the same account could be alive at
    // once (e.g. an old, forgotten email sitting in an inbox next to a
    // freshly requested one).
    const resetLink = await this.issueResetLink(user.id);
    const resetHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
${requitalEmailHeaderRow()}
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">Hi ${escapeHtml(user.name)},</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">We received a request to reset your Requital password. This link expires in ${RESET_TOKEN_LIFETIME_MINUTES} minutes.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${resetLink}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">Reset password</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">Or copy this link into your browser:</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${resetLink}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">This email was sent by Requital. If you didn't request a password reset, you can ignore this email.</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`;
    await this.jobsService.enqueue(
      user.shopId,
      'send_email',
      {
        to: user.email,
        subject: 'Reset your Requital password',
        bodyText: `Reset your password: ${resetLink}\nThis link expires in ${RESET_TOKEN_LIFETIME_MINUTES} minutes.`,
        html: resetHtml,
      },
      `staff-password-reset-email:${user.id}:${hashToken(resetLink)}`,
      { sensitive: true },
    );
    return { success: true, ...(isDev ? { devResetLink: resetLink } : {}) };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM authtoken WHERE tokenHash = ?`,
      [hashToken(dto.token)],
    );
    const stored = storedRows[0];
    if (
      !stored ||
      stored.purpose !== 'password_reset' ||
      (stored.expiresAt as Date) < new Date()
    ) {
      throw new BadRequestException(
        'This reset link is invalid or has expired',
      );
    }
    // Policy BEFORE the single-use claim, so a rejected weak password does
    // not burn the reset link.
    await this.assertPasswordForUser(dto.newPassword, stored.userId as number);
    // CAS on usedAt — a single-use token claimed exactly once even if the
    // reset form is somehow submitted twice concurrently.
    const claimed = await this.db.execute(
      `UPDATE authtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
      [new Date(), stored.id],
    );
    if (claimed.affectedRows === 0) {
      throw new BadRequestException('This reset link has already been used');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    const userId = stored.userId as number;
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE user SET passwordHash = ?, invitePending = false WHERE id = ?`,
        [passwordHash, userId],
      );
      await conn.query(
        `UPDATE refreshtoken SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL`,
        [new Date(), userId],
      );
      // Defense in depth alongside forgotPassword's own supersession call —
      // any other reset token for this user (there normally shouldn't be
      // one, but a race between two forgot-password requests could leave a
      // second live one) dies the moment the password actually changes.
      await conn.query(
        `UPDATE authtoken SET usedAt = ? WHERE userId = ? AND purpose = 'password_reset' AND usedAt IS NULL`,
        [new Date(), userId],
      );
    });
    return { success: true };
  }

  async verifyEmail(dto: VerifyEmailDto) {
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM authtoken WHERE tokenHash = ?`,
      [hashToken(dto.token)],
    );
    const stored = storedRows[0];
    if (
      !stored ||
      stored.purpose !== 'email_verification' ||
      (stored.expiresAt as Date) < new Date()
    ) {
      throw new BadRequestException(
        'This verification link is invalid or has expired',
      );
    }
    const claimed = await this.db.execute(
      `UPDATE authtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
      [new Date(), stored.id],
    );
    if (claimed.affectedRows === 0) {
      // Opened twice, or first by a mail scanner: the address is confirmed, so say so.
      const [user] = await this.db.query<RowDataPacket[]>(
        `SELECT emailVerified FROM user WHERE id = ?`,
        [stored.userId],
      );
      if (user?.emailVerified) return { success: true };
      throw new BadRequestException(
        'This verification link has already been used',
      );
    }
    await this.db.execute(`UPDATE user SET emailVerified = true WHERE id = ?`, [
      stored.userId,
    ]);
    return { success: true };
  }

  async resendVerification(ctx: TenantContext) {
    const user = await this.findByIdOrThrow(ctx.userId);
    if (user.emailVerified) {
      return { success: true, alreadyVerified: true as const };
    }
    const devVerificationLink = await this.sendVerificationEmail(user);
    return {
      success: true,
      alreadyVerified: false as const,
      ...(devVerificationLink ? { devVerificationLink } : {}),
    };
  }

  // The session id (`sid` claim) IS the refresh-token family id: one login =
  // one family, rotated on every refresh. AuthGuard re-checks on every request
  // that the family still has a live refresh row, which is what makes a
  // revoked session (STF-4), a logout and a password change lose access
  // immediately instead of when the 15 minute access token runs out.
  private async issueTokenPair(
    user: UserWithRelations,
    opts: {
      familyId?: string;
      meta?: SessionMeta;
      conn?: PoolConnection;
    } = {},
  ) {
    const familyId = opts.familyId ?? randomUUID();
    const meta = opts.meta ?? NO_SESSION_META;
    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, typ: 'staff', sid: familyId },
      { expiresIn: ACCESS_TOKEN_LIFETIME },
    );
    const rawRefreshToken = generateOpaqueToken();
    const sql = `INSERT INTO refreshtoken (userId, familyId, tokenHash, expiresAt, userAgent, ip) VALUES (?, ?, ?, ?, ?, ?)`;
    const params = [
      user.id,
      familyId,
      hashToken(rawRefreshToken),
      new Date(Date.now() + REFRESH_TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000),
      meta.userAgent,
      meta.ip,
    ];
    if (opts.conn) await opts.conn.query(sql, params);
    else await this.db.execute(sql, params);
    return {
      accessToken,
      accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
      refreshToken: rawRefreshToken,
      user: this.toUserResponse(user),
    };
  }

  // Mints a token for a platform admin to act as a shop's own admin user —
  // called from PlatformAdminService.impersonate, which writes the audit
  // log entry immediately after this returns (before responding to the
  // platform admin), not deferred to whenever the session later "ends" —
  // the record must exist even if the process dies mid-session. Two
  // deliberate departures from a normal login token: capped at a short,
  // fixed lifetime (not the usual 15min-access/30-day-refresh pair) and no
  // refreshtoken row at all, so this session cannot be silently extended
  // past IMPERSONATION_TOKEN_LIFETIME by the normal refresh flow — it must
  // expire on its own like a real login never would.
  async issueImpersonationTokenForShop(
    shopId: number,
    platformAdminId: number,
  ) {
    const user = await this.findFirstAdminForShop(shopId);
    if (!user) {
      throw new NotFoundException(
        `Shop ${shopId} has no admin user to impersonate`,
      );
    }
    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, typ: 'staff', imp: platformAdminId },
      { expiresIn: IMPERSONATION_TOKEN_LIFETIME },
    );
    return {
      accessToken,
      accessTokenExpiresIn: IMPERSONATION_TOKEN_LIFETIME_SECONDS,
      refreshToken: null,
      user: this.toUserResponse(user),
    };
  }

  // Marks every still-live (unused, regardless of expiry) token of the given
  // purpose as used, so an old link can never be redeemed after a newer one
  // superseded it. Reuses the same `usedAt` CAS field single-use redemption
  // already relies on — "invalidated" and "already used" are the same state
  // from resetPassword/verifyEmail's point of view, so no new column/status
  // is needed to represent it.
  private async invalidateOutstandingTokens(
    userId: number,
    purpose:
      | 'password_reset'
      | 'email_verification'
      | typeof INVITE_EMAILED
      | typeof INVITE_HANDED,
  ) {
    await this.db.execute(
      `UPDATE authtoken SET usedAt = ? WHERE userId = ? AND purpose = ? AND usedAt IS NULL`,
      [new Date(), userId, purpose],
    );
  }

  // A single-use reset link, superseding any older one. The caller decides how
  // it travels; it is never logged.
  async issueResetLink(userId: number): Promise<string> {
    await this.invalidateOutstandingTokens(userId, 'password_reset');
    const raw = generateOpaqueToken();
    await this.db.execute(
      `INSERT INTO authtoken (userId, purpose, tokenHash, expiresAt) VALUES (?, ?, ?, ?)`,
      [
        userId,
        'password_reset',
        hashToken(raw),
        new Date(Date.now() + RESET_TOKEN_LIFETIME_MINUTES * 60 * 1000),
      ],
    );
    return `${ADMIN_URL}/reset-password?token=${raw}`;
  }

  // A single-use invite link. A new one kills every older one, so only the last
  // link sent to a person works.
  async issueInviteLink(
    userId: number,
    purpose: typeof INVITE_EMAILED | typeof INVITE_HANDED,
  ): Promise<string> {
    await this.revokeInvites(userId);
    const raw = generateOpaqueToken();
    await this.db.execute(
      `INSERT INTO authtoken (userId, purpose, tokenHash, expiresAt) VALUES (?, ?, ?, ?)`,
      [
        userId,
        purpose,
        hashToken(raw),
        new Date(Date.now() + INVITE_TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000),
      ],
    );
    return `${ADMIN_URL}/accept-invite?token=${raw}`;
  }

  async revokeInvites(userId: number) {
    await this.invalidateOutstandingTokens(userId, INVITE_EMAILED);
    await this.invalidateOutstandingTokens(userId, INVITE_HANDED);
  }

  async sendVerificationEmail(user: {
    id: number;
    email: string | null;
    shopId: number;
    name: string;
  }): Promise<string | undefined> {
    if (!user.email) return undefined;
    // Same supersession rule as forgotPassword above — a resend must kill
    // any still-outstanding verification token rather than leaving multiple
    // valid links alive at once. A no-op on the signup call site (nothing to
    // invalidate yet).
    await this.invalidateOutstandingTokens(user.id, 'email_verification');

    const raw = generateOpaqueToken();
    await this.db.execute(
      `INSERT INTO authtoken (userId, purpose, tokenHash, expiresAt) VALUES (?, ?, ?, ?)`,
      [
        user.id,
        'email_verification',
        hashToken(raw),
        new Date(
          Date.now() + VERIFICATION_TOKEN_LIFETIME_HOURS * 60 * 60 * 1000,
        ),
      ],
    );
    const link = `${ADMIN_URL}/verify-email?token=${raw}`;
    const verifyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
${requitalEmailHeaderRow()}
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">Hi ${escapeHtml(user.name)},</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">Please verify your email address to activate your Requital account.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${link}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">Verify email</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">Or copy this link into your browser:</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${link}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">This email was sent by Requital. If you didn't create an account, you can ignore this email.</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`;
    await this.jobsService.enqueue(
      user.shopId,
      'send_email',
      {
        to: user.email,
        subject: 'Verify your Requital email',
        bodyText: `Verify your email: ${link}`,
        html: verifyHtml,
      },
      `staff-verify-email:${user.id}:${hashToken(raw)}`,
      { sensitive: true },
    );
    return isDev ? link : undefined;
  }

  async sendInviteEmail(user: {
    id: number;
    email: string | null;
    shopId: number;
    name: string;
  }): Promise<string | undefined> {
    if (!user.email) return undefined;
    const link = await this.issueInviteLink(user.id, INVITE_EMAILED);
    const inviteHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
${requitalEmailHeaderRow()}
<tr><td style="padding:40px;">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#111111;">Hi ${escapeHtml(user.name)},</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:#111111;">You've been invited to a Requital staff account. Set your password to activate it. This link expires in ${INVITE_TOKEN_LIFETIME_DAYS} days.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="border-radius:6px;background-color:#0d9488;"><a href="${link}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">Set password</a></td></tr></table>
<p style="margin:0 0 4px;font-size:13px;color:#666666;">Or copy this link into your browser:</p>
<p style="margin:0;font-size:12px;color:#999999;font-family:monospace;word-break:break-all;">${link}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #e5e5e5;margin:0;"></td></tr>
<tr><td style="padding:24px 40px 40px;text-align:center;">
<p style="margin:0 0 8px;font-size:12px;color:#999999;">This email was sent by Requital. If you weren't expecting a staff invite, you can ignore this email.</p>
<p style="margin:0;font-size:12px;color:#999999;">&copy; 2026 Requital</p>
</td></tr>
</table>
</td></tr></table>`;
    await this.jobsService.enqueue(
      user.shopId,
      'send_email',
      {
        to: user.email,
        subject: "You've been invited to a Requital staff account",
        bodyText: `Set your password to activate your account: ${link}\nThis link expires in ${INVITE_TOKEN_LIFETIME_DAYS} days.`,
        html: inviteHtml,
      },
      `staff-invite-email:${user.id}:${hashToken(link)}`,
      { sensitive: true },
    );
    return isDev ? link : undefined;
  }

  toUserResponse(user: UserWithRelations) {
    const {
      id,
      shopId,
      outletId,
      name,
      email,
      phone,
      role,
      isOwner,
      canDeliver,
      emailVerified,
      createdAt,
      outlet,
      shop,
    } = user;
    return {
      id,
      shopId,
      outletId,
      name,
      email,
      phone: phone ?? null,
      role,
      isOwner: Boolean(isOwner),
      canDeliver: role === 'rider' || Boolean(canDeliver),
      emailVerified,
      createdAt,
      outlet,
      shopName: shop?.name,
    };
  }

  private handleUserCreateError(error: unknown): never {
    if (isDuplicateKeyError(error)) {
      throw new ConflictException('A user with this email already exists');
    }
    throw error;
  }

  // Shop name always joined in (matches SHOP_NAME_SELECT's old always-on
  // include); outlet only present when the row actually has one.
  private rowToUser(r: RowDataPacket): UserWithRelations {
    const user = { ...r } as unknown as UserWithRelations;
    user.shop = {
      name: r.shopName as string,
      suspendedAt: r.shopSuspendedAt as Date | null,
      suspensionReason: (r.shopSuspensionReason as string | null) ?? null,
    };
    user.outlet =
      r.outletJoinId != null
        ? { id: r.outletJoinId as number, name: r.outletName as string }
        : null;
    const loose = user as unknown as Record<string, unknown>;
    delete loose.shopName;
    delete loose.shopSuspendedAt;
    delete loose.outletJoinId;
    delete loose.outletName;
    return user;
  }

  async findById(id: number): Promise<UserWithRelations | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT u.*, o.id AS outletJoinId, o.name AS outletName, s.name AS shopName, s.suspendedAt AS shopSuspendedAt, s.suspensionReason AS shopSuspensionReason
       FROM user u
       LEFT JOIN outlet o ON o.id = u.outletId
       JOIN shop s ON s.id = u.shopId
       WHERE u.id = ?`,
      [id],
    );
    return rows[0] ? this.rowToUser(rows[0]) : null;
  }

  async shopNameOf(shopId: number): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT name FROM shop WHERE id = ?`,
      [shopId],
    );
    return (rows[0]?.name as string | undefined) ?? null;
  }

  private async assertPasswordForUser(password: string, userId: number) {
    const user = await this.findById(userId);
    await this.passwordPolicy.assertAcceptable(password, {
      email: user?.email,
      name: user?.name,
      shopName: user?.shop?.name,
    });
  }

  async findByIdOrThrow(id: number): Promise<UserWithRelations> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException(`User ${id} not found`);
    return user;
  }

  // Also used to find the shop's own admin to impersonate — see
  // issueImpersonationTokenForShop below.
  private async findFirstAdminForShop(
    shopId: number,
  ): Promise<UserWithRelations | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT u.*, o.id AS outletJoinId, o.name AS outletName, s.name AS shopName, s.suspendedAt AS shopSuspendedAt, s.suspensionReason AS shopSuspensionReason
       FROM user u
       LEFT JOIN outlet o ON o.id = u.outletId
       JOIN shop s ON s.id = u.shopId
       WHERE u.shopId = ? AND u.role = 'admin'
       ORDER BY u.isOwner DESC, u.id ASC
       LIMIT 1`,
      [shopId],
    );
    return rows[0] ? this.rowToUser(rows[0]) : null;
  }

  // The accounts a login identifier could mean. An email is globally unique. A
  // phone is unique per shop, and a local number ("050 123 4567") is read in the
  // dial code of each country a shop can be in.
  private async findLoginCandidates(
    identifier: string,
  ): Promise<UserWithRelations[]> {
    if (!identifier) return [];
    const byEmail = identifier.includes('@');
    const values = byEmail
      ? [identifier]
      : [
          ...new Set(
            Object.keys(DIAL_CODES)
              .map((country) => normalizePhoneToE164(identifier, country))
              .filter((v): v is string => v !== null),
          ),
        ];
    if (!values.length) return [];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT u.*, o.id AS outletJoinId, o.name AS outletName, s.name AS shopName, s.suspendedAt AS shopSuspendedAt, s.suspensionReason AS shopSuspensionReason
       FROM user u
       LEFT JOIN outlet o ON o.id = u.outletId
       JOIN shop s ON s.id = u.shopId
       WHERE ${byEmail ? 'u.email' : 'u.phone'} IN (${values.map(() => '?').join(', ')})
       ORDER BY u.id ASC
       LIMIT ${MAX_LOGIN_CANDIDATES}`,
      values,
    );
    return rows.map((r) => this.rowToUser(r));
  }
}
