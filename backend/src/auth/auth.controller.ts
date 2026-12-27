import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { LoginMfaDto } from './dto/login-mfa.dto';
import { AllowBillingLocked } from './decorators/allow-billing-locked.decorator';
import { AllowPendingMfa } from './decorators/allow-pending-mfa.decorator';
import { CreateBranchUserDto } from './dto/create-branch-user.dto';
import {
  DeliveryDto,
  TransferOwnershipDto,
  UpdateStaffUserDto,
} from './dto/update-staff-user.dto';
import { StaffAccountsService } from './staff-accounts.service';
import {
  ChangePasswordDto,
  ConfirmPasswordDto,
} from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { AcceptInviteDto } from './dto/accept-invite.dto';
import { RequiresVerifiedEmail } from './decorators/requires-verified-email.decorator';
import { VerifiedEmailGuard } from './guards/verified-email.guard';
import { Public } from './decorators/public.decorator';
import { AnyStaff, Roles } from './decorators/roles.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import {
  STAFF_ACCESS_COOKIE,
  STAFF_ACCESS_COOKIE_MAX_AGE_MS,
  STAFF_REFRESH_COOKIE,
  STAFF_REFRESH_PATH,
  staffCsrf,
} from './auth.constants';
import { sessionCookieOptions } from '../common/cookies';
import { sessionMetaFrom } from './session-meta';

// Session-cookie migration (security audit finding #1), phase 2 — every
// token-issuing method below sets the two staff cookies and mints a CSRF
// cookie instead of returning tokens in the JSON body, same shape as
// PlatformAuthController's own login/logout (phase 1). The one deliberate
// difference: in NODE_ENV=test, the raw tokens are ALSO still returned in
// the body — see AuthGuard.extractToken's own comment for why: this keeps
// ~60 existing e2e specs' `body<AuthResponse>(signup).accessToken`-style
// setup helpers working unchanged, since the token itself doesn't change
// shape, only its transport does. Never true outside Jest.
const isTest = process.env.NODE_ENV === 'test';

function setStaffSessionCookies(
  req: Request,
  res: Response,
  session: { accessToken: string; refreshToken: string | null },
) {
  res.cookie(
    STAFF_ACCESS_COOKIE,
    session.accessToken,
    sessionCookieOptions('/', STAFF_ACCESS_COOKIE_MAX_AGE_MS),
  );
  if (session.refreshToken) {
    res.cookie(
      STAFF_REFRESH_COOKIE,
      session.refreshToken,
      sessionCookieOptions(STAFF_REFRESH_PATH),
    );
  }
  staffCsrf.issue(req, res, session.accessToken);
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly staff: StaffAccountsService,
  ) {}

  // Tighter than the global 100/min default on every credential/token-issuing
  // or enumeration-sensitive endpoint below — 5/min/IP is generous for a
  // genuine user (a typo or two) but meaningfully slows down scripted
  // brute-force/credential-stuffing/token-guessing attempts.
  // Two windows, not one: 5/min stops a burst, 20/hour stops a script that
  // stays politely under it all day. Open self-signup means this endpoint is
  // the platform's front door for shop creation.
  @Throttle({
    default: { limit: 5, ttl: 60000 },
    signupHourly: { limit: 20, ttl: 3600000 },
  })
  @Public()
  @Post('signup')
  async signup(
    @Body() dto: SignupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.signup(dto, sessionMetaFrom(req));
    setStaffSessionCookies(req, res, session);
    // devVerificationLink is a sibling field on AuthService.signup's own
    // return, not nested under `user` — dropped here entirely the first
    // time this was written (isTest ? session : {user: session.user}
    // silently discarded it in every non-Jest environment, including a
    // real dev-mode backend), breaking e2e/seed.ts's own verify-email step
    // for real, caught running the Playwright suite locally. Unrelated to
    // the actual security boundary this isTest branch exists for (the raw
    // tokens): devVerificationLink is itself already gated by AuthService's
    // own isDev check (never present against a real production build), so
    // preserving it here unconditionally doesn't reintroduce anything.
    return isTest
      ? session
      : {
          user: session.user,
          ...(session.devVerificationLink
            ? { devVerificationLink: session.devVerificationLink }
            : {}),
        };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.login(dto, sessionMetaFrom(req));
    // Password OK but a second factor is on: NO cookies, only the pending token.
    if ('mfaRequired' in session) return session;
    // One phone, accounts at several shops: ask which, still no cookies.
    if ('chooseShop' in session) return session;
    setStaffSessionCookies(req, res, session);
    return isTest ? session : { user: session.user };
  }

  // Step two of login. A pre-session endpoint exactly like /auth/login (it
  // creates the session a CSRF cookie would be checked against), so it is in
  // createTierCsrf's skipCsrfProtection list; the per-IP throttle here plus the
  // per-user failed-code lockout in MfaStore are what protect it.
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('login/mfa')
  async loginMfa(
    @Body() dto: LoginMfaDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.loginMfa(dto, sessionMetaFrom(req));
    setStaffSessionCookies(req, res, session);
    return isTest ? session : { user: session.user };
  }

  // No access token exists to check yet when this is called (that's the
  // whole point — the old one just expired), so this has to be reachable
  // without one. The refresh token itself is the credential here, read from
  // its own narrowly-scoped cookie (Path=/auth/refresh) rather than a body
  // field — nothing else in the app ever sends that cookie.
  // Far above what one person needs, because a mobile network puts many phones
  // behind one address. The token is random and long, so there is nothing to guess.
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Public()
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken: unknown = req.cookies?.[STAFF_REFRESH_COOKIE];
    if (typeof refreshToken !== 'string' || !refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }
    const session = await this.authService.refresh(
      { refreshToken },
      sessionMetaFrom(req),
    );
    setStaffSessionCookies(req, res, session);
    return isTest ? session : { user: session.user };
  }

  // The refresh cookie is only ever sent under /auth/refresh, so signing out there
  // is what ends the session on the server. A browser calling /auth/logout sends no
  // refresh cookie: that one stays for pages loaded before this route existed.
  @Public()
  @Post(['refresh/logout', 'logout'])
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken: unknown = req.cookies?.[STAFF_REFRESH_COOKIE];
    if (typeof refreshToken === 'string' && refreshToken) {
      await this.authService.logout({ refreshToken });
    }
    res.clearCookie(STAFF_ACCESS_COOKIE, sessionCookieOptions('/'));
    res.clearCookie(
      STAFF_REFRESH_COOKIE,
      sessionCookieOptions(STAFF_REFRESH_PATH),
    );
    return { success: true };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Public()
  @Post('accept-invite')
  async acceptInvite(
    @Body() dto: AcceptInviteDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.acceptInvite(
      dto,
      sessionMetaFrom(req),
    );
    setStaffSessionCookies(req, res, session);
    return isTest ? session : { user: session.user };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @AnyStaff()
  @AllowBillingLocked()
  @Post('resend-verification')
  resendVerification(@CurrentUser() ctx: TenantContext) {
    return this.authService.resendVerification(ctx);
  }

  // Also the bootstrap point for CSRF token distribution (see
  // common/csrf.ts's own top comment) — a fresh page load/new tab has no
  // in-memory CSRF value left over from login, so this hands one back via
  // the response header every time, reusing the existing cookie's value
  // rather than rotating it (a rotation here would silently invalidate the
  // token any other already-open tab is still holding).
  @AnyStaff()
  @AllowPendingMfa()
  @AllowBillingLocked()
  @Get('me')
  async me(
    @CurrentUser() ctx: TenantContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const accessToken: unknown = req.cookies?.[STAFF_ACCESS_COOKIE];
    if (typeof accessToken === 'string' && accessToken) {
      staffCsrf.issue(req, res, accessToken, { reuseExisting: true });
    }
    return this.authService.me(ctx);
  }

  // Opens the phone app's own lock when the finger or face does not work.
  @AnyStaff()
  @Post('confirm-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  confirmPassword(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: ConfirmPasswordDto,
  ) {
    return this.authService.confirmPassword(ctx, dto.currentPassword);
  }

  @AnyStaff()
  @Post('change-password')
  changePassword(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(ctx, dto);
  }

  // ---- the Team page. Who may touch whom is decided per account in
  // StaffAccountsService (a Store manager never reaches an admin or manager
  // account; nobody else reaches the Owner).

  // Verification-gated: this sends a Requital-branded invite email to an
  // address the account holder types in, which is a spam vector from an
  // account that has not proven it controls its own inbox.
  @Roles('admin', 'manager')
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({ action: 'inviting staff' })
  @Post('branch-users')
  createBranchUser(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: CreateBranchUserDto,
  ) {
    return this.staff.create(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Get('users')
  listUsers(@CurrentUser() ctx: TenantContext) {
    return this.staff.list(ctx);
  }

  @Roles('admin', 'manager')
  @Patch('users/:id')
  updateStaffUser(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateStaffUserDto,
  ) {
    return this.staff.update(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Delete('users/:id')
  deleteStaffUser(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.staff.remove(ctx, id);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('users/:id/switch-off')
  switchOff(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.staff.setSwitchedOff(ctx, id, true);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('users/:id/switch-on')
  switchOn(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.staff.setSwitchedOff(ctx, id, false);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('users/:id/sign-out')
  signOutEverywhere(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.staff.signOutEverywhere(ctx, id);
  }

  @Roles('admin', 'manager')
  @UseGuards(VerifiedEmailGuard)
  @RequiresVerifiedEmail({ action: 'inviting staff' })
  @HttpCode(200)
  @Post('users/:id/invite')
  inviteAgain(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DeliveryDto,
  ) {
    return this.staff.invite(ctx, id, dto.delivery);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('users/:id/reset-password')
  resetStaffPassword(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DeliveryDto,
  ) {
    return this.staff.resetPassword(ctx, id, dto.delivery);
  }

  @Roles('admin')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(200)
  @Post('ownership')
  transferOwnership(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.staff.transferOwnership(ctx, dto.userId, dto.currentPassword);
  }
}
