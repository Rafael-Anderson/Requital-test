import { languageOfRequest, say } from '../common/shopper-text';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { requestLanguage } from '../common/request-language';
import { DatabaseService } from '../database/database.service';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { isLockConflict } from '../database/mysql-errors';
import type { CustomerRow, ShopRow } from '../db/types';
import { generateOpaqueToken, hashToken } from '../common/token-hash';
import { JobsService } from '../jobs/jobs.service';
import { RegisterCustomerDto } from './dto/register-customer.dto';
import { LoginCustomerDto } from './dto/login-customer.dto';
import { ForgotCustomerPasswordDto } from './dto/forgot-customer-password.dto';
import { ResetCustomerPasswordDto } from './dto/reset-customer-password.dto';
import { storefrontUrl } from '../common/storefront-url';
import { PasswordPolicyService } from '../common/password-policy/password-policy.service';
import { CustomerEmailVerificationService } from './customer-email-verification.service';
import { renderCustomerLinkEmail } from './customer-link-email';
import { isWithinLoginCooldown } from './login-lockout';
import { isEmailVerified } from './email-verified';
import { PhoneOtpService } from './phone-otp.service';
import { normalizePhoneToE164 } from '../common/phone';

const BCRYPT_ROUNDS = 10;
// Accounts one sign-in may be checked against.
const LOGIN_CANDIDATES = 8;
const ACCESS_TOKEN_LIFETIME = '15m';
const ACCESS_TOKEN_LIFETIME_SECONDS = 15 * 60;
const REFRESH_TOKEN_LIFETIME_DAYS = 30;
const RESET_TOKEN_LIFETIME_MINUTES = 30;
// Where the reset link points — the storefront app, not this API. Same
// pattern as AuthService's ADMIN_URL, just the other frontend.
// Same dev-only echo-the-link-back convenience as AuthService — see its
// comment for why this must never happen in production.
const isDev = process.env.NODE_ENV !== 'production';

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly jobsService: JobsService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly emailVerification: CustomerEmailVerificationService,
    private readonly phoneOtp: PhoneOtpService,
  ) {}

  // Registering creates a NEW account and shows nothing that existed before it. A
  // phone number is not a credential: anyone can type one, so earlier guest orders
  // stay on the guest record until the person proves each is theirs
  // (CustomerOrderClaimService). The one exception is a shop with the phone code
  // on, where control of the number was just proven.
  //
  // A number (or an unconfirmed email) another account typed never blocks the
  // person it belongs to: they are told an account exists, and can open their own
  // with `separateAccount` and an email address.
  async register(shopSlug: string, dto: RegisterCustomerDto) {
    const shop = await this.resolveShop(shopSlug);

    // Phone OTP (flag per shop, off by default). When on, EVERY registration needs
    // a proof of control of this phone. Checked first so an unproven caller learns
    // nothing from the conflicts below.
    const otpRequired = await this.phoneOtp.isRequired(shop.id);
    const proofPhone = otpRequired
      ? normalizePhoneToE164(dto.phone, shop.countryCode)
      : null;
    if (otpRequired) {
      await this.phoneOtp.assertProofValid(shop.id, proofPhone, dto.phoneProof);
    }

    await this.assertCanRegister(shop.id, dto, otpRequired);
    await this.passwordPolicy.assertAcceptable(dto.password, {
      email: dto.email,
      name: dto.name,
      shopName: shop.name,
      subdomain: shop.subdomain,
      phone: dto.phone,
    });
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    if (otpRequired) {
      // Single use: the compare-and-swap decides between concurrent registers.
      await this.phoneOtp.consumeProof(shop.id, proofPhone, dto.phoneProof);
    }

    const customerId = await this.createAccount(
      shop.id,
      dto,
      passwordHash,
      otpRequired,
    );
    const customer = await this.findCustomerByIdOrThrow(customerId);
    // A send problem must not fail the registration that already succeeded.
    await this.emailVerification
      .sendForCustomer(shop, customer)
      .catch(() => undefined);
    return this.issueTokenPair(customer);
  }

  // The refusals a person sees while registering. `conn` re-checks them under lock.
  private async assertCanRegister(
    shopId: number,
    dto: RegisterCustomerDto,
    phoneProven: boolean,
    conn?: PoolConnection,
  ) {
    const read = async (sql: string, params: string[]) =>
      conn
        ? (await conn.query<RowDataPacket[]>(`${sql} FOR UPDATE`, [shopId, ...params]))[0]
        : await this.db.query<RowDataPacket[]>(sql, [shopId, ...params]);
    if (dto.email) {
      const confirmed = await read(
        `SELECT id FROM customer WHERE shopId = ? AND verifiedEmail = ? AND passwordHash IS NOT NULL`,
        [dto.email],
      );
      // Whoever confirmed it can read that inbox, so this is the person's own
      // account and "forgot password" gets them back in.
      if (confirmed.length > 0) {
        throw new ConflictException('An account with this email already exists');
      }
    }
    const samePhone = await read(
      `SELECT id, phoneVerifiedAt FROM customer WHERE shopId = ? AND phone = ? AND passwordHash IS NOT NULL`,
      [dto.phone],
    );
    if (phoneProven) {
      if (samePhone.some((c) => c.phoneVerifiedAt != null)) {
        throw new ConflictException(
          'An account with this phone number already exists',
        );
      }
      return;
    }
    if (dto.separateAccount) {
      if (samePhone.length > 0 && !dto.email) {
        throw new BadRequestException(
          'Add your email address to open a separate account',
        );
      }
      return;
    }
    if (samePhone.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'account_exists',
        message: 'An account with this phone number already exists',
      });
    }
    if (dto.email && !conn) {
      const sameEmail = await read(
        `SELECT id FROM customer WHERE shopId = ? AND email = ? AND passwordHash IS NOT NULL LIMIT 1`,
        [dto.email],
      );
      if (sameEmail.length > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'account_exists',
          message: 'An account with this email already exists',
        });
      }
    }
  }

  // Two submits of the same form both pass the first check. Here the second one
  // either sees the first account or loses the lock race and looks again.
  private async createAccount(
    shopId: number,
    dto: RegisterCustomerDto,
    passwordHash: string,
    phoneProven: boolean,
  ): Promise<number> {
    const now = new Date();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.db.transaction(async (conn) => {
          await this.assertCanRegister(shopId, dto, phoneProven, conn);
          if (phoneProven) {
            // The number is proven, so its guest record becomes the account. The
            // email is unproven either way: nothing inherits trust.
            const [guest] = await conn.query<RowDataPacket[]>(
              `SELECT id, email FROM customer WHERE shopId = ? AND phone = ? AND passwordHash IS NULL FOR UPDATE`,
              [shopId, dto.phone],
            );
            if (guest[0]) {
              await conn.query(
                `UPDATE customer SET passwordHash = ?, registeredAt = ?, phoneVerifiedAt = ?, name = ?, email = ?, verifiedEmail = NULL, emailVerifiedAt = NULL
                  WHERE id = ? AND passwordHash IS NULL`,
                [passwordHash, now, now, dto.name, dto.email ?? guest[0].email, guest[0].id],
              );
              return guest[0].id as number;
            }
          }
          const [created] = await conn.query<ResultSetHeader>(
            `INSERT INTO customer (shopId, name, phone, email, passwordHash, registeredAt, phoneVerifiedAt, language)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              shopId,
              dto.name,
              dto.phone,
              dto.email ?? null,
              passwordHash,
              now,
              phoneProven ? now : null,
              requestLanguage(),
            ],
          );
          return created.insertId;
        });
      } catch (error) {
        if (!isLockConflict(error) || attempt === 3) throw error;
      }
    }
  }

  // Per-account progressive login delay, mirroring AuthService.login's own
  // mechanism (see its comment for the full DoS-safety reasoning, it applies
  // identically here). Guest records are never looked at.
  //
  // Several accounts can carry the same phone number, or the same unconfirmed
  // email, so the password decides which one this is. The confirmed ones come
  // first and the list is short, so accounts opened with someone else's number can
  // neither crowd theirs out nor turn one sign-in into many password checks.
  async login(shopSlug: string, dto: LoginCustomerDto) {
    const shop = await this.resolveShop(shopSlug);
    const id = dto.identifier;
    const candidates = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer
        WHERE shopId = ? AND passwordHash IS NOT NULL
          AND (phone = ? OR email = ? OR verifiedEmail = ?)
        ORDER BY (verifiedEmail = ?) DESC, (phone = ? AND phoneVerifiedAt IS NOT NULL) DESC,
                 (verifiedEmail IS NOT NULL) DESC, id ASC
        LIMIT ${LOGIN_CANDIDATES}`,
      [shop.id, id, id, id, id, id],
    );

    let customer: (CustomerRow & RowDataPacket) | undefined;
    const failed: number[] = [];
    for (const candidate of candidates) {
      if (isWithinLoginCooldown(candidate)) continue;
      if (await bcrypt.compare(dto.password, candidate.passwordHash!)) {
        customer = candidate;
        break;
      }
      failed.push(candidate.id);
    }
    if (!customer) {
      if (failed.length > 0) {
        await this.db.execute(
          `UPDATE customer SET failedLoginAttempts = failedLoginAttempts + 1, lastFailedLoginAt = ? WHERE id IN (${failed.map(() => '?').join(', ')})`,
          [new Date(), ...failed],
        );
      }
      throw new UnauthorizedException('Invalid phone/email or password');
    }

    if (customer.failedLoginAttempts > 0) {
      await this.db.execute(
        `UPDATE customer SET failedLoginAttempts = 0, lastFailedLoginAt = NULL WHERE id = ?`,
        [customer.id],
      );
    }
    // Which language to write to them in, for an email no request of theirs starts.
    if (customer.language !== requestLanguage()) {
      await this.db.execute(
        `UPDATE customer SET language = ? WHERE id = ? AND shopId = ?`,
        [requestLanguage(), customer.id, customer.shopId],
      );
    }
    return this.issueTokenPair(customer);
  }

  async refresh(shopSlug: string, dto: { refreshToken: string }) {
    const shop = await this.resolveShop(shopSlug);
    const tokenHash = hashToken(dto.refreshToken);
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM customerrefreshtoken WHERE tokenHash = ?`,
      [tokenHash],
    );
    const stored = storedRows[0];
    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if ((stored.expiresAt as Date) < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    // Same rotate-via-CAS + kill-the-family-on-reuse pattern as
    // AuthService.refresh — see its comment for the full reasoning.
    const claimed = await this.db.execute(
      `UPDATE customerrefreshtoken SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL`,
      [new Date(), stored.id],
    );
    if (claimed.affectedRows === 0) {
      await this.db.execute(
        `UPDATE customerrefreshtoken SET revokedAt = ? WHERE familyId = ? AND revokedAt IS NULL`,
        [new Date(), stored.familyId],
      );
      throw new UnauthorizedException(
        'Refresh token reuse detected. All sessions revoked, please log in again',
      );
    }

    const customer = await this.findCustomerById(stored.customerId as number);
    if (!customer?.passwordHash || customer.shopId !== shop.id) {
      throw new UnauthorizedException('Account no longer exists');
    }
    return this.issueTokenPair(customer, stored.familyId as string);
  }

  async logout(dto: { refreshToken: string }) {
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT familyId FROM customerrefreshtoken WHERE tokenHash = ?`,
      [hashToken(dto.refreshToken)],
    );
    const stored = storedRows[0];
    if (stored) {
      await this.db.execute(
        `UPDATE customerrefreshtoken SET revokedAt = ? WHERE familyId = ? AND revokedAt IS NULL`,
        [new Date(), stored.familyId],
      );
    }
    return { success: true };
  }

  // A reset link goes ONLY to an address the account owner proved by clicking a
  // verification link (customer.verifiedEmail). customer.email is whatever was
  // last typed (checkout, import, an old guest order) and proves nothing, so it
  // is never a destination. Unknown address, unverified address and verified
  // address all answer the same `{ success: true }` (the dev-only devResetLink
  // echo aside, which production never sends); nothing here reveals which one it
  // was. A phone-only or never-verified account has no reset path until it logs
  // in and verifies an address: there is no phone channel to fall back to.
  async forgotPassword(shopSlug: string, dto: ForgotCustomerPasswordDto) {
    const shop = await this.resolveShop(shopSlug);
    const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer WHERE shopId = ? AND verifiedEmail = ? AND passwordHash IS NOT NULL`,
      [shop.id, dto.email],
    );
    const customer = rows[0];
    if (!customer?.verifiedEmail) {
      return { success: true };
    }
    // One link a minute per account, so the endpoint cannot be used to flood a
    // customer's inbox; the answer is the same.
    const recent = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM customerauthtoken WHERE customerId = ? AND purpose = 'password_reset' AND createdAt > ? LIMIT 1`,
      [customer.id, new Date(Date.now() - 60 * 1000)],
    );
    if (recent.length > 0) {
      return { success: true };
    }

    const raw = generateOpaqueToken();
    const inserted = await this.db.execute(
      `INSERT INTO customerauthtoken (customerId, purpose, tokenHash, expiresAt, targetEmail) VALUES (?, ?, ?, ?, ?)`,
      [
        customer.id,
        'password_reset',
        hashToken(raw),
        new Date(Date.now() + RESET_TOKEN_LIFETIME_MINUTES * 60 * 1000),
        customer.verifiedEmail,
      ],
    );
    const lang = languageOfRequest(shop);
    const t = say(lang);
    const minutes = RESET_TOKEN_LIFETIME_MINUTES;
    const resetLink = storefrontUrl(
      shop,
      `/account/reset-password?token=${raw}`,
      lang,
    );
    const shopDisplayName = shop.displayName ?? shop.name;
    const resetHtml = renderCustomerLinkEmail({
      greetingName: customer.name,
      shopDisplayName,
      lang,
      intro: t(
        'We received a request to reset your {shop} account password. This link expires in {minutes} minutes.',
        { shop: shopDisplayName, minutes },
      ),
      buttonLabel: t('Reset password'),
      link: resetLink,
      ignoreNote: t(
        "If you didn't request a password reset, you can ignore this email.",
      ),
    });
    await this.jobsService.enqueue(
      shop.id,
      'send_email',
      {
        to: customer.verifiedEmail,
        subject: t('Reset your password'),
        bodyText: `${t('Reset your password')}: ${resetLink}\n${t('This link expires in {minutes} minutes.', { minutes })}`,
        html: resetHtml,
        fromName: shopDisplayName,
      },
      // The token row's id, not the raw token: the key is stored in clear.
      `customer-password-reset-email:${customer.id}:${inserted.insertId}`,
      { sensitive: true },
    );
    return { success: true, ...(isDev ? { devResetLink: resetLink } : {}) };
  }

  async resetPassword(dto: ResetCustomerPasswordDto) {
    const invalid = () =>
      new BadRequestException('This reset link is invalid or has expired');
    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM customerauthtoken WHERE tokenHash = ?`,
      [hashToken(dto.token)],
    );
    const stored = storedRows[0];
    if (
      !stored ||
      stored.purpose !== 'password_reset' ||
      (stored.expiresAt as Date) < new Date()
    ) {
      throw invalid();
    }
    // Policy BEFORE the single-use claim, so a rejected weak password does
    // not burn the reset link.
    const custRows = await this.db.query<RowDataPacket[]>(
      `SELECT name, email, verifiedEmail, phone, shopId FROM customer WHERE id = ?`,
      [stored.customerId],
    );
    const cust = custRows[0];
    // The link is honoured only while the address it was sent to is still the
    // account's verified one. A link issued before verification existed has no
    // targetEmail and never passes; neither does one for an address that has
    // since been replaced.
    if (
      !cust ||
      !stored.targetEmail ||
      !cust.verifiedEmail ||
      String(stored.targetEmail).toLowerCase() !==
        String(cust.verifiedEmail).toLowerCase()
    ) {
      throw invalid();
    }
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT name, subdomain FROM shop WHERE id = ?`,
      [cust.shopId],
    );
    await this.passwordPolicy.assertAcceptable(dto.newPassword, {
      email: cust.email as string | null | undefined,
      name: cust.name as string | null | undefined,
      phone: cust.phone as string | null | undefined,
      shopName: shopRows[0]?.name as string | undefined,
      subdomain: shopRows[0]?.subdomain as string | undefined,
    });

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    const customerId = stored.customerId as number;
    await this.db.transaction(async (conn) => {
      const [claimed] = await conn.query<ResultSetHeader>(
        `UPDATE customerauthtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
        [new Date(), stored.id],
      );
      if (claimed.affectedRows === 0) {
        throw new BadRequestException('This reset link has already been used');
      }
      // Re-checked in the write itself: the verified address must still be the
      // one the link was sent to, and the account must still be live (an
      // anonymised row has no password and must not get one back).
      const [updated] = await conn.query<ResultSetHeader>(
        `UPDATE customer SET passwordHash = ?
          WHERE id = ? AND verifiedEmail = ? AND passwordHash IS NOT NULL`,
        [passwordHash, customerId, stored.targetEmail],
      );
      if (updated.affectedRows === 0) throw invalid();
      await conn.query(
        `UPDATE customerrefreshtoken SET revokedAt = ? WHERE customerId = ? AND revokedAt IS NULL`,
        [new Date(), customerId],
      );
    });
    return { success: true };
  }

  verifyEmail(token: string) {
    return this.emailVerification.confirm(token);
  }

  private async resolveShop(shopSlug: string): Promise<ShopRow & RowDataPacket> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE subdomain = ?`,
      [shopSlug],
    );
    if (!rows[0]) {
      throw new NotFoundException(`Shop '${shopSlug}' not found`);
    }
    return rows[0];
  }

  private async findCustomerById(
    id: number,
  ): Promise<(CustomerRow & RowDataPacket) | undefined> {
    const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  private async findCustomerByIdOrThrow(id: number) {
    const customer = await this.findCustomerById(id);
    if (!customer) throw new NotFoundException(`Customer ${id} not found`);
    return customer;
  }

  private async issueTokenPair(
    customer: CustomerRow & { id: number },
    familyId?: string,
  ) {
    const accessToken = await this.jwtService.signAsync(
      { sub: customer.id, typ: 'customer' },
      { expiresIn: ACCESS_TOKEN_LIFETIME },
    );
    const rawRefreshToken = generateOpaqueToken();
    await this.db.execute(
      `INSERT INTO customerrefreshtoken (customerId, familyId, tokenHash, expiresAt) VALUES (?, ?, ?, ?)`,
      [
        customer.id,
        familyId ?? randomUUID(),
        hashToken(rawRefreshToken),
        new Date(Date.now() + REFRESH_TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000),
      ],
    );
    return {
      accessToken,
      accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
      refreshToken: rawRefreshToken,
      customer: this.toCustomerResponse(customer),
    };
  }

  private toCustomerResponse(customer: CustomerRow) {
    const {
      id,
      shopId,
      name,
      phone,
      email,
      verifiedEmail,
      registeredAt,
      createdAt,
    } = customer;
    return {
      id,
      shopId,
      name,
      phone,
      email,
      emailVerified: isEmailVerified({ email, verifiedEmail }),
      registeredAt,
      createdAt,
    };
  }
}
