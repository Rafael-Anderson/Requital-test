import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { buildSetClause } from '../database/update.util';
import { AuditLogService } from '../audit-log/audit-log.service';
import { FeaturesService } from '../features/features.service';
import { PasswordPolicyService } from '../common/password-policy/password-policy.service';
import { normalizePhoneToE164 } from '../common/phone';
import type { TenantContext, UserRole } from '../common/tenant-context';
import type { UserRow } from '../db/types';
import {
  deactivateDriverOfUser,
  linkDriverToUser,
  writeDriverProfile,
  type DriverProfile,
} from '../drivers/driver-profile';
import { AuthService, INVITE_HANDED } from './auth.service';
import type { CreateBranchUserDto } from './dto/create-branch-user.dto';
import type { UpdateStaffUserDto } from './dto/update-staff-user.dto';
import {
  canAssignRole,
  canManageAccount,
  ONE_OUTLET_ROLES,
  PHONE_ONLY_ROLES,
  POS_ROLES,
} from './staff-roles';

const BCRYPT_ROUNDS = 10;
const isDev = process.env.NODE_ENV !== 'production';

// The Team page: every staff account of a shop, riders included. Every statement
// is scoped by ctx.shopId; another shop's account is the same 404 as a missing
// one. The Owner can be changed by nobody but themselves.
@Injectable()
export class StaffAccountsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly audit: AuditLogService,
    private readonly features: FeaturesService,
    private readonly passwordPolicy: PasswordPolicyService,
  ) {}

  async list(ctx: TenantContext) {
    const [rows, outlets, regions, zones] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT u.id, u.shopId, u.outletId, u.name, u.email, u.phone, u.role, u.isOwner, u.canDeliver,
                u.emailVerified, u.invitePending, u.disabledAt, u.createdAt,
                o.name AS outletName, d.id AS driverId,
                (SELECT MAX(r.createdAt) FROM refreshtoken r WHERE r.userId = u.id) AS lastActiveAt,
                EXISTS(SELECT 1 FROM usertotp t WHERE t.userId = u.id AND t.confirmedAt IS NOT NULL) AS twoFactorOn
           FROM user u
           LEFT JOIN outlet o ON o.id = u.outletId
           LEFT JOIN driver d ON d.userId = u.id AND d.shopId = u.shopId
          WHERE u.shopId = ?
          ORDER BY u.isOwner DESC, u.id ASC`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT x.driverId, x.outletId AS id FROM driveroutlet x JOIN driver d ON d.id = x.driverId WHERE d.shopId = ? ORDER BY x.outletId`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT x.driverId, x.regionId AS id FROM driverregion x JOIN driver d ON d.id = x.driverId WHERE d.shopId = ? ORDER BY x.regionId`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT x.driverId, x.zoneId AS id FROM driverzone x JOIN driver d ON d.id = x.driverId WHERE d.shopId = ? ORDER BY x.zoneId`,
        [ctx.shopId],
      ),
    ]);
    const idsFor = (list: RowDataPacket[], driverId: number) =>
      list.filter((x) => x.driverId === driverId).map((x) => x.id as number);
    return rows.map((r) => {
      const delivers = r.role === 'rider' || Boolean(r.canDeliver);
      const driverId = r.driverId as number | null;
      return {
        id: r.id as number,
        shopId: r.shopId as number,
        name: r.name as string,
        email: r.email as string | null,
        phone: r.phone as string | null,
        role: r.role as UserRole,
        isOwner: Boolean(r.isOwner),
        outletId: r.outletId as number | null,
        outlet:
          r.outletName != null
            ? { id: r.outletId as number, name: r.outletName as string }
            : null,
        emailVerified: Boolean(r.emailVerified),
        twoFactorOn: Boolean(r.twoFactorOn),
        createdAt: r.createdAt as Date,
        lastActiveAt: r.lastActiveAt as Date | null,
        switchedOff: r.disabledAt !== null,
        invitePending: Boolean(r.invitePending),
        canDeliver: delivers,
        rider:
          delivers && driverId !== null
            ? {
                driverId,
                outletIds: idsFor(outlets, driverId),
                regionIds: idsFor(regions, driverId),
                zoneIds: idsFor(zones, driverId),
              }
            : null,
        // What this viewer may do with the row, so the page never offers an
        // action the API refuses.
        canManage: canManageAccount(ctx, {
          id: r.id as number,
          role: r.role as string,
          isOwner: r.isOwner as number | null,
        }),
      };
    });
  }

  async create(ctx: TenantContext, dto: CreateBranchUserDto) {
    const role = dto.role ?? 'branch';
    if (!canAssignRole(ctx, role)) {
      throw new ForbiddenException(
        'Only an admin can add this kind of account',
      );
    }
    const email = dto.email?.trim() || null;
    if (!email && !PHONE_ONLY_ROLES.has(role)) {
      throw new BadRequestException('An email is needed for this account');
    }
    const phone = await this.normalisePhone(ctx.shopId, dto.phone);
    const delivers = role === 'rider' || dto.canDeliver === true;
    if (delivers) await this.assertRiderFeature(ctx.shopId);
    await this.assertPosRole(ctx.shopId, role);
    if (delivers && !phone) {
      throw new BadRequestException('A phone number is needed for a rider');
    }
    const outletId = ONE_OUTLET_ROLES.has(role)
      ? await this.outletInShop(ctx.shopId, dto.outletId)
      : null;
    const profile = delivers
      ? await this.profileFor(ctx.shopId, dto, outletId)
      : null;

    if (dto.password) {
      await this.passwordPolicy.assertAcceptable(dto.password, {
        email,
        name: dto.name,
        phone,
        shopName: await this.auth.shopNameOf(ctx.shopId),
      });
    }
    // No password supplied (the normal admin-UI path): the account is created
    // locked with an unguessable random hash and becomes usable only through the
    // invite link.
    const passwordHash = await bcrypt.hash(
      dto.password ?? randomUUID() + randomUUID(),
      BCRYPT_ROUNDS,
    );
    const userId = await this.write(async (conn) => {
      const [result] = await conn.query<ResultSetHeader>(
        `INSERT INTO user (shopId, outletId, name, email, phone, passwordHash, role, canDeliver, invitePending)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          outletId,
          dto.name.trim(),
          email,
          phone,
          passwordHash,
          role,
          delivers && role !== 'rider' ? 1 : 0,
          dto.password ? 0 : 1,
        ],
      );
      if (profile) {
        const driverId = await linkDriverToUser(
          conn,
          ctx.shopId,
          { id: result.insertId, name: dto.name.trim(), phone: phone! },
          { driverId: dto.driverId, outletId: profile.outletIds[0] },
        );
        await writeDriverProfile(conn, ctx.shopId, driverId, profile);
      }
      return result.insertId;
    });
    await this.log(ctx, 'staff.created', userId, { role, name: dto.name });

    const user = await this.auth.findByIdOrThrow(userId);
    const base = this.auth.toUserResponse(user);
    if (dto.password) {
      const devVerificationLink = await this.auth.sendVerificationEmail(user);
      return {
        ...base,
        ...(devVerificationLink ? { devVerificationLink } : {}),
      };
    }
    return { ...base, ...(await this.sendInvite(user, dto.delivery)) };
  }

  async update(ctx: TenantContext, id: number, dto: UpdateStaffUserDto) {
    const existing = await this.load(ctx, id);
    const self = id === ctx.userId;
    if (self) {
      // Your own login and role are changed elsewhere (profile, another admin):
      // this cannot lock an admin out. Name, phone and delivering are fine.
      if (
        dto.role !== undefined ||
        dto.outletId !== undefined ||
        dto.email !== undefined
      ) {
        throw new BadRequestException(
          'Use your profile settings to change your own account',
        );
      }
    } else this.assertManages(ctx, existing);
    const role: UserRole = dto.role ?? (existing.role as UserRole);
    if (dto.role !== undefined && !canAssignRole(ctx, dto.role)) {
      throw new ForbiddenException(
        'Only an admin can give this kind of access',
      );
    }
    if (dto.role !== undefined && dto.role !== existing.role)
      await this.assertPosRole(ctx.shopId, dto.role);
    if (existing.role === 'admin' && role !== 'admin') {
      await this.assertNotLastAdmin(ctx, id);
    }

    let email = existing.email;
    if (dto.email !== undefined && dto.email !== existing.email) {
      if (existing.email && !existing.invitePending) {
        throw new BadRequestException(
          'This email is already in use by the account and cannot be changed',
        );
      }
      email = dto.email.trim();
    }
    if (!email && !PHONE_ONLY_ROLES.has(role)) {
      throw new BadRequestException('An email is needed for this account');
    }
    const phone =
      dto.phone === undefined
        ? existing.phone
        : await this.normalisePhone(ctx.shopId, dto.phone ?? undefined);
    if (!email && !phone) {
      throw new BadRequestException('Keep an email or a phone to log in with');
    }

    const outletId = ONE_OUTLET_ROLES.has(role)
      ? await this.outletInShop(ctx.shopId, dto.outletId ?? existing.outletId)
      : null;

    const delivered = existing.role === 'rider' || Boolean(existing.canDeliver);
    const extra =
      role === 'rider'
        ? false
        : (dto.canDeliver ??
          (existing.role === 'rider' ? false : Boolean(existing.canDeliver)));
    const delivers = role === 'rider' || extra;
    if (delivers && !delivered) await this.assertRiderFeature(ctx.shopId);
    if (delivers && !phone) {
      throw new BadRequestException('A phone number is needed for a rider');
    }
    const profileGiven =
      dto.outletIds !== undefined ||
      dto.regionIds !== undefined ||
      dto.zoneIds !== undefined;
    const profile: DriverProfile | null =
      delivers && !delivered
        ? await this.profileFor(ctx.shopId, dto, outletId)
        : delivers && profileGiven
          ? dto
          : null;
    const home = delivers
      ? (profile?.outletIds?.[0] ??
        (await this.firstOutlet(ctx.shopId, outletId)))
      : null;

    const set = buildSetClause({
      name: dto.name?.trim(),
      role: dto.role,
      outletId: self ? undefined : outletId,
      email: email !== existing.email ? email : undefined,
      phone: phone !== existing.phone ? phone : undefined,
      canDeliver: extra ? 1 : 0,
    });
    await this.write(async (conn) => {
      if (set) {
        await conn.query(
          `UPDATE user SET ${set.setClause} WHERE id = ? AND shopId = ?`,
          [...set.params, id, ctx.shopId],
        );
      }
      if (delivers) {
        const driverId = await linkDriverToUser(
          conn,
          ctx.shopId,
          { id, name: dto.name?.trim() ?? existing.name, phone: phone! },
          { outletId: home! },
        );
        if (existing.disabledAt) {
          await deactivateDriverOfUser(conn, ctx.shopId, id);
        }
        if (profile) {
          await writeDriverProfile(conn, ctx.shopId, driverId, profile);
        }
      } else if (delivered) {
        await deactivateDriverOfUser(conn, ctx.shopId, id);
      }
      // A changed email means the old invite went to the wrong inbox.
      if (email !== existing.email) {
        await conn.query(
          `UPDATE authtoken SET usedAt = NOW(3) WHERE userId = ? AND usedAt IS NULL`,
          [id],
        );
      }
    });
    await this.audit.logCtx(ctx, {
      action: 'staff.updated',
      entityType: 'user',
      entityId: id,
      before: {
        name: existing.name,
        role: existing.role,
        outletId: existing.outletId,
        canDeliver: delivered,
      },
      after: { name: dto.name, role, outletId, canDeliver: delivers },
    });
    return this.auth.toUserResponse(await this.auth.findByIdOrThrow(id));
  }

  // Off ends every session, open invite, reset link and driver link at once.
  // AuthGuard also re-reads disabledAt on every request.
  async setSwitchedOff(ctx: TenantContext, id: number, off: boolean) {
    const user = await this.load(ctx, id);
    this.assertManages(ctx, user);
    if (off && user.role === 'admin') await this.assertNotLastAdmin(ctx, id);
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE user SET disabledAt = ${off ? 'COALESCE(disabledAt, NOW(3))' : 'NULL'} WHERE id = ? AND shopId = ?`,
        [id, ctx.shopId],
      );
      if (off) {
        await this.endSessions(conn, id);
        await conn.query(
          `UPDATE authtoken SET usedAt = NOW(3) WHERE userId = ? AND usedAt IS NULL`,
          [id],
        );
        await deactivateDriverOfUser(conn, ctx.shopId, id);
      } else if (user.role === 'rider' || user.canDeliver) {
        await conn.query(
          `UPDATE driver SET active = 1, updatedAt = NOW(3) WHERE userId = ? AND shopId = ?`,
          [id, ctx.shopId],
        );
      }
    });
    await this.log(ctx, off ? 'staff.switched_off' : 'staff.switched_on', id);
    return { success: true };
  }

  async signOutEverywhere(ctx: TenantContext, id: number) {
    const user = await this.load(ctx, id);
    this.assertManages(ctx, user);
    await this.db.transaction((conn) => this.endSessions(conn, id));
    await this.log(ctx, 'staff.signed_out', id);
    return { success: true };
  }

  async invite(ctx: TenantContext, id: number, delivery: 'email' | 'link') {
    const user = await this.load(ctx, id);
    this.assertManages(ctx, user);
    if (!user.invitePending) {
      throw new BadRequestException(
        'This person has already joined. Use Reset password instead.',
      );
    }
    this.assertOn(user);
    const sent = await this.sendInvite(user, delivery);
    await this.log(ctx, 'staff.invited', id, { delivery });
    return { success: true, ...sent };
  }

  // The person sets the new password themselves. A handed-over link is only for
  // accounts below admin: an admin's reset always goes to their own inbox.
  async resetPassword(
    ctx: TenantContext,
    id: number,
    delivery: 'email' | 'link',
  ) {
    const user = await this.load(ctx, id);
    this.assertManages(ctx, user);
    if (user.invitePending) {
      throw new BadRequestException(
        'This person has not joined yet. Send the invite again.',
      );
    }
    this.assertOn(user);
    if (delivery === 'email') {
      if (!user.email) {
        throw new BadRequestException(
          'This account has no email. Copy the link instead.',
        );
      }
      const res = await this.auth.sendResetEmail(user);
      await this.log(ctx, 'staff.password_reset_sent', id, { delivery });
      return res;
    }
    if (user.role === 'admin') {
      throw new ForbiddenException(
        'An admin password can only be reset by email',
      );
    }
    const link = await this.auth.issueResetLink(id);
    await this.log(ctx, 'staff.password_reset_sent', id, { delivery });
    return { success: true, link };
  }

  // Historical records (audit log, order notes, returns, stock movements,
  // scan batches) reference this user's id without ON DELETE CASCADE —
  // deliberately, so a staff departure never silently rewrites who did
  // what. Pre-checking here turns that into a clear, actionable error
  // instead of a raw FK constraint failure surfacing from the DB.
  async remove(ctx: TenantContext, id: number) {
    if (id === ctx.userId) {
      throw new BadRequestException(
        'Use your profile settings to manage your own account',
      );
    }
    const existing = await this.load(ctx, id);
    this.assertManages(ctx, existing);
    if (existing.role === 'admin') await this.assertNotLastAdmin(ctx, id);

    const counts = await Promise.all([
      this.countWhere('ordernote', 'authorUserId', id),
      this.countWhere('auditlog', 'actorUserId', id),
      this.countWhere('scanbatch', 'actorUserId', id),
      this.countWhere('stockmovement', 'actorUserId', id),
      this.countWhere('orderreturn', 'staffUserId', id),
    ]);
    if (counts.some((n) => n > 0)) {
      throw new ConflictException(
        'Cannot delete this account: it has existing activity history (notes, audit log, stock movements, or returns). Switch it off instead.',
      );
    }
    await this.db.transaction(async (conn) => {
      await deactivateDriverOfUser(conn, ctx.shopId, id);
      await conn.query(`DELETE FROM user WHERE id = ? AND shopId = ?`, [
        id,
        ctx.shopId,
      ]);
    });
    await this.log(ctx, 'staff.deleted', id, { name: existing.name });
    return { id, deleted: true };
  }

  // Only the Owner, with their own password, to a joined and switched-on admin.
  // Both writes are one transaction; the unique key allows one Owner per shop.
  async transferOwnership(
    ctx: TenantContext,
    targetId: number,
    currentPassword: string,
  ) {
    if (!ctx.isOwner || ctx.impersonatedByPlatformAdminId !== undefined) {
      throw new ForbiddenException('Only the Owner can hand over the shop');
    }
    if (targetId === ctx.userId) {
      throw new BadRequestException('You are already the Owner');
    }
    const [me, target] = await Promise.all([
      this.load(ctx, ctx.userId),
      this.load(ctx, targetId),
    ]);
    if (!(await bcrypt.compare(currentPassword, me.passwordHash))) {
      throw new BadRequestException('Your password is incorrect');
    }
    if (target.role !== 'admin' || target.invitePending || target.disabledAt) {
      throw new BadRequestException(
        'The new Owner must be an admin who has joined and is switched on',
      );
    }
    await this.db.transaction(async (conn) => {
      const [released] = await conn.query<ResultSetHeader>(
        `UPDATE user SET isOwner = NULL WHERE id = ? AND shopId = ? AND isOwner = 1`,
        [ctx.userId, ctx.shopId],
      );
      const [taken] = await conn.query<ResultSetHeader>(
        `UPDATE user SET isOwner = 1
          WHERE id = ? AND shopId = ? AND role = 'admin' AND disabledAt IS NULL AND invitePending = 0`,
        [targetId, ctx.shopId],
      );
      if (released.affectedRows !== 1 || taken.affectedRows !== 1) {
        throw new ConflictException('The Owner just changed. Reload the page.');
      }
    });
    await this.log(ctx, 'staff.ownership_transferred', targetId, {
      from: ctx.userId,
    });
    return { success: true };
  }

  // ---------------------------------------------------------------- helpers

  private async sendInvite(
    user: { id: number; shopId: number; name: string; email: string | null },
    delivery: 'email' | 'link' | undefined,
  ): Promise<{ inviteLink?: string; devInviteLink?: string }> {
    if (delivery === 'link' || !user.email) {
      return {
        inviteLink: await this.auth.issueInviteLink(user.id, INVITE_HANDED),
      };
    }
    const link = await this.auth.sendInviteEmail(user);
    return isDev && link ? { devInviteLink: link } : {};
  }

  private async endSessions(conn: PoolConnection, userId: number) {
    await conn.query(
      `UPDATE refreshtoken SET revokedAt = NOW(3) WHERE userId = ? AND revokedAt IS NULL`,
      [userId],
    );
  }

  // The one scoped lookup every by-id operation goes through.
  private async load(ctx: TenantContext, id: number): Promise<UserRow> {
    const rows = await this.db.query<(UserRow & RowDataPacket)[]>(
      `SELECT * FROM user WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!rows[0]) throw new NotFoundException(`User ${id} not found`);
    return rows[0];
  }

  private assertManages(ctx: TenantContext, target: UserRow) {
    if (target.id === ctx.userId) {
      throw new BadRequestException(
        'Use your profile settings to manage your own account',
      );
    }
    if (canManageAccount(ctx, target)) return;
    throw new ForbiddenException(
      target.isOwner
        ? 'The Owner account can only be changed by the Owner'
        : 'Only an admin can change this account',
    );
  }

  private assertOn(user: UserRow) {
    if (user.disabledAt) {
      throw new BadRequestException('Switch the account on first');
    }
  }

  private async assertPosRole(shopId: number, role: string) {
    if (
      POS_ROLES.has(role) &&
      !(await this.features.isEnabled(shopId, 'point_of_sale'))
    )
      throw new BadRequestException(
        'This kind of account is for shops that use the point of sale',
      );
  }

  private async assertRiderFeature(shopId: number) {
    if (!(await this.features.isEnabled(shopId, 'rider_accounts'))) {
      throw new ForbiddenException(
        'Rider accounts are not switched on for this shop yet',
      );
    }
  }

  private async assertNotLastAdmin(ctx: TenantContext, excludingId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM user
        WHERE shopId = ? AND role = 'admin' AND disabledAt IS NULL AND id != ?`,
      [ctx.shopId, excludingId],
    );
    if (Number(rows[0].c) === 0) {
      throw new BadRequestException(
        "Cannot remove the shop's only remaining admin",
      );
    }
  }

  private async normalisePhone(
    shopId: number,
    raw: string | undefined,
  ): Promise<string | null> {
    if (!raw?.trim()) return null;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT countryCode FROM shop WHERE id = ?`,
      [shopId],
    );
    const phone = normalizePhoneToE164(
      raw,
      rows[0]?.countryCode as string | null,
    );
    if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new BadRequestException('Enter a valid phone number');
    }
    return phone;
  }

  private async outletInShop(
    shopId: number,
    outletId: number | null | undefined,
  ): Promise<number> {
    if (!outletId) {
      throw new BadRequestException('Choose the branch for this account');
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, shopId],
    );
    if (!rows[0]) {
      throw new BadRequestException('Outlet does not belong to this shop');
    }
    return rows[0].id as number;
  }

  private async firstOutlet(shopId: number, preferred: number | null) {
    if (preferred) return preferred;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE shopId = ? ORDER BY id ASC LIMIT 1`,
      [shopId],
    );
    if (!rows[0]) throw new BadRequestException('Add a branch first');
    return rows[0].id as number;
  }

  // Branches default to the account's own branch, else the shop's only branch.
  private async profileFor(
    shopId: number,
    dto: DriverProfile,
    outletId: number | null,
  ) {
    let outletIds = dto.outletIds ?? [];
    if (!outletIds.length) {
      if (outletId) outletIds = [outletId];
      else {
        const rows = await this.db.query<RowDataPacket[]>(
          `SELECT id FROM outlet WHERE shopId = ? LIMIT 2`,
          [shopId],
        );
        if (rows.length !== 1) {
          throw new BadRequestException(
            'Choose at least one branch for the rider',
          );
        }
        outletIds = [rows[0].id as number];
      }
    }
    return {
      outletIds,
      regionIds: dto.regionIds ?? [],
      zoneIds: dto.zoneIds ?? [],
    };
  }

  private async countWhere(table: string, column: string, value: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM \`${table}\` WHERE \`${column}\` = ?`,
      [value],
    );
    return Number(rows[0].c);
  }

  private log(
    ctx: TenantContext,
    action: string,
    entityId: number,
    after?: Record<string, unknown>,
  ) {
    return this.audit.logCtx(ctx, {
      action,
      entityType: 'user',
      entityId,
      ...(after ? { after } : {}),
    });
  }

  private async write<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(fn);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const text = error instanceof Error ? error.message : '';
        throw new ConflictException(
          text.includes('phone')
            ? 'Someone in your team already uses this phone number'
            : 'A user with this email already exists',
        );
      }
      throw error;
    }
  }
}
