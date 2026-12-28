import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import type { PosbookingRow, ShopRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { createLogger } from '../common/logging/logger';
import { isOutletPinned } from '../common/outlet-scope';
import { normalizePhoneToE164 } from '../common/phone';
import { requestLanguage } from '../common/request-language';
import { languageFor, localeFor, say } from '../common/shopper-text';
import { storefrontUrl } from '../common/storefront-url';
import type { TenantContext } from '../common/tenant-context';
import { generateTrackingToken } from '../common/token-hash';
import { addDays, todayIn } from '../fulfilment-limits/day-plan';
import { SchedulerService } from '../jobs/scheduler.service';
import { dateKeyInTimezone } from '../outlets/outlet-status';
import { PublicService } from '../public/public.service';
import { PushService } from '../push/push.service';
import { ArabicContentService } from '../translations/arabic-content.service';
import { shopNameIn } from '../translations/shop-name';
import { PosAccessService } from './pos-access.service';
import {
  bookingTimes,
  freeTable,
  instantAt,
  type Held,
  type TableForBooking,
} from './pos-booking-times';
import { PosTablesService } from './pos-tables.service';
import { posProblem } from './pos-tabs.service';
import type {
  BookingDayDto,
  BookTableDto,
  SeatBookingDto,
  StaffBookingDto,
  TimesQueryDto,
} from './pos-guests.dto';

type Booking = PosbookingRow & RowDataPacket;
type Outlet = RowDataPacket & {
  id: number;
  name: string;
  nameAr: string | null;
  phone: string | null;
  businessHours: unknown;
};

const logger = createLogger('PosBookings');
const TOKEN = /^[0-9A-F]{32}$/;
const HOLDS = `status IN ('waiting', 'confirmed', 'seated')`;
const MAX_AHEAD_PER_PHONE = 3;
const KEEP_DAYS = 90;
const SOON_HOURS = 3;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// What staff may turn a booking into, and from what.
const STEPS: Record<string, string[]> = {
  confirmed: ['waiting', 'no_show'],
  refused: ['waiting'],
  cancelled: ['waiting', 'confirmed'],
  no_show: ['confirmed', 'waiting'],
};

// Booking a table, on the website or by staff. A booking holds one table for a while; who
// gets the last table is decided under the lock of the branch.
@Injectable()
export class PosBookingsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly publicService: PublicService,
    private readonly access: PosAccessService,
    private readonly tables: PosTablesService,
    private readonly arabic: ArabicContentService,
    private readonly push: PushService,
    private readonly branchRoles: BranchRolesService,
    private readonly scheduler: SchedulerService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ------------------------------------------------------------ the website

  private async open(slug: string) {
    const shop = await this.publicService.resolveShopBySlug(slug);
    const off = new NotFoundException('Tables cannot be booked here online');
    if (!shop.published) throw off;
    await this.access.assertOn(shop.id);
    const settings = await this.access.settings(shop.id);
    if (!settings.bookingOn || settings.mode !== 'restaurant') throw off;
    return { shop, settings };
  }

  async info(slug: string) {
    const { shop, settings } = await this.open(slug);
    // Only branches that have tables to book and opening hours to book in.
    const outlets = await this.db.query<Outlet[]>(
      `SELECT o.id, o.name, o.nameAr, o.phone, o.businessHours, MAX(t.seats) AS most
         FROM outlet o JOIN postable t ON t.outletId = o.id AND t.removedAt IS NULL AND t.bookable = 1
        WHERE o.shopId = ? AND o.active = 1 AND o.businessHours IS NOT NULL GROUP BY o.id ORDER BY o.id`,
      [shop.id],
    );
    const today = todayIn(shop.timezone);
    return {
      today,
      lastDay: addDays(today, settings.bookingDays),
      timezone: shop.timezone,
      minutes: settings.bookingMinutes,
      // Staff look at it first.
      asks: !settings.bookingAuto,
      outlets: outlets.map((o) => ({
        id: o.id,
        name: (requestLanguage() === 'ar' && o.nameAr) || o.name,
        phone: o.phone,
        maxGuests: Math.min(settings.bookingMaxGuests, Number(o.most)),
      })),
    };
  }

  async times(slug: string, query: TimesQueryDto) {
    const { shop, settings } = await this.open(slug);
    const now = new Date();
    const at = await this.timesFor(
      shop,
      settings,
      query.outletId,
      query.day,
      now,
    );
    if (!at.length || query.guests > settings.bookingMaxGuests)
      return { times: [] };
    const tables = await this.bookable(query.outletId, shop.id);
    const length = settings.bookingMinutes * MINUTE;
    const [held, sitting] = await Promise.all([
      this.db.query<Booking[]>(
        `SELECT tableId, startsAt, endsAt FROM posbooking WHERE shopId = ? AND outletId = ? AND ${HOLDS} AND startsAt < ? AND endsAt > ?`,
        [
          shop.id,
          query.outletId,
          new Date(at[at.length - 1].getTime() + length),
          at[0],
        ],
      ),
      this.sitting(shop.id, query.outletId, now, length),
    ]);
    return {
      times: at
        .filter(
          (start) =>
            freeTable(
              tables,
              [...held, ...sitting],
              start,
              new Date(start.getTime() + length),
              query.guests,
            ) !== null,
        )
        .map((d) => d.toISOString()),
    };
  }

  // The times the branch is open for, whoever has booked already.
  private async timesFor(
    shop: ShopRow,
    settings: { bookingDays: number; bookingNoticeMinutes: number },
    outletId: number,
    day: string,
    now: Date,
  ): Promise<Date[]> {
    const today = todayIn(shop.timezone, now);
    if (day < today || day > addDays(today, settings.bookingDays)) return [];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.businessHours, o.closedOverride, o.closedOverrideSetAt,
              EXISTS (SELECT 1 FROM posbookingclosed c WHERE c.outletId = o.id AND c.day = ?) AS closed
         FROM outlet o WHERE o.id = ? AND o.shopId = ? AND o.active = 1`,
      [day, outletId, shop.id],
    );
    const o = rows[0];
    if (!o) throw new NotFoundException('Branch not found');
    // "Closed today" on the branch counts for that day only.
    const shutToday =
      Boolean(o.closedOverride) &&
      o.closedOverrideSetAt &&
      dateKeyInTimezone(o.closedOverrideSetAt as Date, shop.timezone) === today;
    if (Number(o.closed) || (shutToday && day === today)) return [];
    return bookingTimes(
      day,
      o.businessHours,
      shop.timezone,
      new Date(now.getTime() + settings.bookingNoticeMinutes * MINUTE),
    );
  }

  private bookable(outletId: number, shopId: number) {
    return this.db.query<(TableForBooking & RowDataPacket)[]>(
      `SELECT id, seats FROM postable WHERE shopId = ? AND outletId = ? AND removedAt IS NULL AND bookable = 1`,
      [shopId, outletId],
    );
  }

  // Tables with people at them now, as if they stay for one more visit.
  private async sitting(
    shopId: number,
    outletId: number,
    now: Date,
    length: number,
    conn?: PoolConnection,
  ): Promise<Held[]> {
    const sql = `SELECT x.tableId, t.createdAt FROM postabtable x JOIN postab t ON t.id = x.tabId
                  WHERE t.shopId = ? AND t.outletId = ? AND t.status IN ('open', 'closing')`;
    const rows = conn
      ? (await conn.query<RowDataPacket[]>(sql, [shopId, outletId]))[0]
      : await this.db.query<RowDataPacket[]>(sql, [shopId, outletId]);
    return rows.map((r) => ({
      tableId: r.tableId as number,
      startsAt: r.createdAt as Date,
      endsAt: new Date(
        Math.max(
          (r.createdAt as Date).getTime() + length,
          now.getTime() + 30 * MINUTE,
        ),
      ),
    }));
  }

  async book(slug: string, dto: BookTableDto) {
    const { shop, settings } = await this.open(slug);
    const known = await this.byKey(shop.id, dto.key);
    if (known) return { token: known.token };
    const phone = normalizePhoneToE164(dto.phone, shop.countryCode);
    if (!phone) throw new BadRequestException('Enter a valid phone number');
    if (dto.guests > settings.bookingMaxGuests)
      throw new BadRequestException('Please call us for a group of this size');
    const now = new Date();
    const startsAt = new Date(dto.startsAt);
    const taken = () =>
      new ConflictException({
        statusCode: 409,
        code: 'booking_taken',
        message: 'This time has just been taken. Please choose another one.',
      });
    // A time after midnight belongs to the evening before.
    const day = dateKeyInTimezone(startsAt, shop.timezone);
    const allowed = [
      ...(await this.timesFor(shop, settings, dto.outletId, day, now)),
      ...(await this.timesFor(
        shop,
        settings,
        dto.outletId,
        addDays(day, -1),
        now,
      )),
    ];
    if (!allowed.some((t) => t.getTime() === startsAt.getTime())) throw taken();
    const tables = await this.bookable(dto.outletId, shop.id);
    const length = settings.bookingMinutes * MINUTE;
    const endsAt = new Date(startsAt.getTime() + length);
    const token = generateTrackingToken();
    try {
      await retryOnLockConflict(() =>
        this.db.transaction(async (conn) => {
          await this.lockBranch(conn, shop.id, dto.outletId);
          const [[mine]] = await conn.query<RowDataPacket[]>(
            `SELECT COUNT(*) AS n FROM posbooking WHERE shopId = ? AND phone = ? AND startsAt > ? AND status IN ('waiting', 'confirmed')`,
            [shop.id, phone, now],
          );
          if (Number(mine.n) >= MAX_AHEAD_PER_PHONE)
            throw new ConflictException(
              'There are already bookings with this phone number. Please call us.',
            );
          const tableId = freeTable(
            tables,
            [
              ...(await this.held(
                conn,
                shop.id,
                dto.outletId,
                startsAt,
                endsAt,
              )),
              ...(await this.sitting(shop.id, dto.outletId, now, length, conn)),
            ],
            startsAt,
            endsAt,
            dto.guests,
          );
          if (tableId === null) throw taken();
          await conn.query(
            `INSERT INTO posbooking (shopId, outletId, tableId, clientKey, token, startsAt, endsAt, guests, name, phone, note, status, language)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              shop.id,
              dto.outletId,
              tableId,
              dto.key,
              token,
              startsAt,
              endsAt,
              dto.guests,
              dto.name.trim(),
              phone,
              dto.note?.trim() || null,
              settings.bookingAuto ? 'confirmed' : 'waiting',
              requestLanguage(),
            ],
          );
        }),
      );
    } catch (err) {
      const twin = isDuplicateKeyError(err)
        ? await this.byKey(shop.id, dto.key)
        : null;
      if (!twin) throw err;
      return { token: twin.token };
    }
    void this.tellStaff(shop, dto.outletId, startsAt, dto.guests).catch(
      (err: unknown) =>
        logger.warn('booking alert failed', {
          error: err instanceof Error ? err.name : 'unknown',
        }),
    );
    return { token };
  }

  async mine(slug: string, token?: string) {
    const { shop, booking } = await this.byToken(slug, token);
    const [outlet] = await this.db.query<Outlet[]>(
      `SELECT name, nameAr, phone FROM outlet WHERE id = ? AND shopId = ?`,
      [booking.outletId, shop.id],
    );
    return {
      startsAt: booking.startsAt,
      timezone: shop.timezone,
      guests: booking.guests,
      status: booking.status,
      over: booking.endsAt < new Date(),
      outlet: (requestLanguage() === 'ar' && outlet.nameAr) || outlet.name,
      phone: outlet.phone,
    };
  }

  async cancelMine(slug: string, token?: string) {
    const { shop, booking } = await this.byToken(slug, token);
    await this.db.execute(
      `UPDATE posbooking SET status = 'cancelled', handledAt = NOW(3)
        WHERE id = ? AND shopId = ? AND status IN ('waiting', 'confirmed') AND startsAt > ?`,
      [booking.id, shop.id, new Date()],
    );
    return this.mine(slug, token);
  }

  // Works after the owner switched booking off: a guest who has a booking must still be
  // able to cancel it.
  private async byToken(slug: string, token?: string) {
    const gone = new NotFoundException('Booking not found');
    const shop = await this.publicService.resolveShopBySlug(slug);
    if (!token || !TOKEN.test(token)) throw gone;
    const rows = await this.db.query<Booking[]>(
      `SELECT * FROM posbooking WHERE shopId = ? AND token = ? AND startsAt > ?`,
      [shop.id, token, new Date(Date.now() - KEEP_DAYS * DAY)],
    );
    if (!rows[0]) throw gone;
    return { shop, booking: rows[0] };
  }

  // On the phones of the people who take orders. No name: it shows on a locked screen.
  private async tellStaff(
    shop: ShopRow,
    outletId: number,
    startsAt: Date,
    guests: number,
  ) {
    const people = await this.db.query<RowDataPacket[]>(
      `SELECT id, role, outletId FROM user WHERE shopId = ? AND disabledAt IS NULL
          AND role IN ('admin', 'manager', 'branch', 'order_manager', 'cashier')
          AND (role IN ('admin', 'manager', 'order_manager') OR outletId = ?)`,
      [shop.id, outletId],
    );
    const to: number[] = [];
    for (const p of people)
      if (
        await this.branchRoles
          .assertPermission(
            {
              userId: p.id as number,
              shopId: shop.id,
              role: p.role as TenantContext['role'],
              outletId: p.outletId as number | null,
            },
            outletId,
            'orders.create',
          )
          .then(() => true)
          .catch(() => false)
      )
        to.push(p.id as number);
    const when = new Intl.DateTimeFormat('en-GB', {
      timeZone: shop.timezone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(startsAt);
    await this.push.send(shop.id, to, {
      topic: 'orders',
      title: 'New table booking',
      body: `${guests} ${guests === 1 ? 'guest' : 'guests'}, ${when}`,
      url: '/pos/bookings',
      tag: 'table-booking',
      ttlSeconds: 3600,
    });
  }

  // ------------------------------------------------------------ the staff

  async day(ctx: TenantContext, requestedOutletId?: number, wanted?: string) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const shop = await this.shop(ctx.shopId);
    const day = wanted ?? todayIn(shop.timezone);
    const from = instantAt(day, 0, shop.timezone);
    const to = instantAt(day, 24 * 60, shop.timezone);
    const [rows, [closed], [hours], [ahead]] = await Promise.all([
      this.db.query<Booking[]>(
        `SELECT b.*, t.name AS tableName FROM posbooking b LEFT JOIN postable t ON t.id = b.tableId
          WHERE b.shopId = ? AND b.outletId = ? AND b.startsAt >= ? AND b.startsAt < ? ORDER BY b.startsAt, b.id`,
        [ctx.shopId, outletId, from, to],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT 1 FROM posbookingclosed WHERE outletId = ? AND shopId = ? AND day = ?`,
        [outletId, ctx.shopId, day],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT businessHours IS NOT NULL AS has FROM outlet WHERE id = ? AND shopId = ?`,
        [outletId, ctx.shopId],
      ),
      // Days that still wait for an answer, so none is found too late.
      this.db.query<RowDataPacket[]>(
        `SELECT MIN(startsAt) AS first, COUNT(*) AS n FROM posbooking
          WHERE shopId = ? AND outletId = ? AND status = 'waiting' AND endsAt > ?`,
        [ctx.shopId, outletId, new Date()],
      ),
    ]);
    return {
      day,
      today: todayIn(shop.timezone),
      timezone: shop.timezone,
      closed: Boolean(closed),
      hours: Boolean(Number(hours.has)),
      waiting: {
        count: Number(ahead.n),
        firstDay: ahead.first
          ? dateKeyInTimezone(ahead.first as Date, shop.timezone)
          : null,
      },
      bookings: await Promise.all(rows.map((b) => this.forStaff(shop, b))),
    };
  }

  private async forStaff(shop: ShopRow, b: Booking) {
    return {
      id: b.id,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      guests: b.guests,
      name: b.name,
      phone: b.phone,
      note: b.note,
      status: b.status,
      source: b.source,
      table: b.tableId ? { id: b.tableId, name: b.tableName as string } : null,
      // Opened by staff in their own WhatsApp. Nothing is sent by itself.
      message:
        b.phone && b.startsAt > new Date() ? await this.message(shop, b) : null,
    };
  }

  private async message(shop: ShopRow, b: Booking): Promise<string | null> {
    const language = languageFor(shop, b.language);
    const t = say(language);
    const when = new Intl.DateTimeFormat(localeFor(language), {
      timeZone: shop.timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: 'numeric',
      minute: '2-digit',
    }).format(b.startsAt);
    const values = {
      name: b.name ?? '',
      shop: await shopNameIn(
        (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
        shop.id,
        shop.name,
        language,
      ),
      when,
      n: b.guests,
    };
    const said =
      b.status === 'confirmed'
        ? t(
            'Hi {name}, your table at {shop} is booked: {when}, guests: {n}.',
            values,
          )
        : b.status === 'refused'
          ? t(
              'Hi {name}, sorry, we have no table at {shop} for {when}.',
              values,
            )
          : b.status === 'cancelled'
            ? t(
                'Hi {name}, your booking at {shop} for {when} is cancelled.',
                values,
              )
            : null;
    if (!said) return null;
    const link = storefrontUrl(
      shop,
      `${language === 'ar' ? '/ar' : ''}/book-a-table?token=${b.token}`,
    );
    return b.status === 'confirmed'
      ? `${said}\n\n${t('See or cancel your booking')}: ${link}`
      : said;
  }

  async add(ctx: TenantContext, dto: StaffBookingDto) {
    const outletId = await this.access.outlet(ctx, dto.outletId);
    const shop = await this.shop(ctx.shopId);
    const known = await this.byKey(ctx.shopId, dto.key);
    if (known) return this.day(ctx, outletId, dto.day);
    const settings = await this.access.settings(ctx.shopId);
    const phone = dto.phone
      ? normalizePhoneToE164(dto.phone, shop.countryCode)
      : null;
    if (dto.phone && !phone)
      throw new BadRequestException('Enter a valid phone number');
    const [h, m] = dto.time.split(':').map(Number);
    const startsAt = instantAt(dto.day, h * 60 + m, shop.timezone);
    if (startsAt.getTime() < Date.now() - 60 * MINUTE)
      throw new BadRequestException('This time has passed');
    const endsAt = new Date(
      startsAt.getTime() + settings.bookingMinutes * MINUTE,
    );
    if (dto.tableId) await this.tableHere(ctx, outletId, dto.tableId);
    const tables = await this.bookable(outletId, ctx.shopId);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.lockBranch(conn, ctx.shopId, outletId);
        const held = await this.held(
          conn,
          ctx.shopId,
          outletId,
          startsAt,
          endsAt,
        );
        if (dto.tableId && held.some((x) => x.tableId === dto.tableId))
          throw posProblem(
            'pos_table_booked',
            'That table is booked at this time. Choose another one.',
          );
        // None free: staff may still take it, and find a place later.
        const tableId =
          dto.tableId ?? freeTable(tables, held, startsAt, endsAt, dto.guests);
        await conn.query(
          `INSERT INTO posbooking (shopId, outletId, tableId, clientKey, token, startsAt, endsAt, guests, name, phone, note, status, source, createdByUserId, handledByUserId, handledAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'staff', ?, ?, NOW(3))`,
          [
            ctx.shopId,
            outletId,
            tableId,
            dto.key,
            generateTrackingToken(),
            startsAt,
            endsAt,
            dto.guests,
            dto.name.trim(),
            phone,
            dto.note?.trim() || null,
            ctx.userId,
            ctx.userId,
          ],
        );
      }),
    ).catch((err: unknown) => {
      if (!isDuplicateKeyError(err)) throw err;
    });
    return this.day(ctx, outletId, dto.day);
  }

  async setStatus(ctx: TenantContext, id: number, status: string) {
    const b = await this.one(ctx, id);
    if (b.status === status) return { ok: true };
    const from = STEPS[status];
    const res = await this.db.execute(
      `UPDATE posbooking SET status = ?, handledByUserId = ?, handledAt = NOW(3)
        WHERE id = ? AND shopId = ? AND status IN (${from.map(() => '?').join(', ')})`,
      [status, ctx.userId, id, ctx.shopId, ...from],
    );
    if (!res.affectedRows)
      throw posProblem(
        'pos_booking_changed',
        'This booking has changed. Look again.',
      );
    await this.log(ctx, b, { status });
    return { ok: true };
  }

  async setTable(ctx: TenantContext, id: number, tableId: number) {
    const b = await this.one(ctx, id);
    await this.tableHere(ctx, b.outletId, tableId);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.lockBranch(conn, ctx.shopId, b.outletId);
        const held = await this.held(
          conn,
          ctx.shopId,
          b.outletId,
          b.startsAt,
          b.endsAt,
          id,
        );
        if (held.some((x) => x.tableId === tableId))
          throw posProblem(
            'pos_table_booked',
            'That table is booked at this time. Choose another one.',
          );
        const [res] = await conn.query<ResultSetHeader>(
          `UPDATE posbooking SET tableId = ? WHERE id = ? AND shopId = ? AND status IN ('waiting', 'confirmed')`,
          [tableId, id, ctx.shopId],
        );
        if (!res.affectedRows)
          throw posProblem(
            'pos_booking_changed',
            'This booking has changed. Look again.',
          );
      }),
    );
    await this.log(ctx, b, { tableId });
    return { ok: true };
  }

  // They are here: the table opens with their name and number of guests.
  async seat(ctx: TenantContext, id: number, dto: SeatBookingDto) {
    const b = await this.one(ctx, id);
    const tab = await this.tables.openTable(
      ctx,
      dto.tableId,
      { key: dto.key, guests: b.guests },
      async (conn, tabId) => {
        const [res] = await conn.query<ResultSetHeader>(
          `UPDATE posbooking SET status = 'seated', tabId = ?, tableId = ?, handledByUserId = ?, handledAt = NOW(3)
            WHERE id = ? AND shopId = ? AND outletId = ? AND status IN ('waiting', 'confirmed', 'no_show')`,
          [tabId, dto.tableId, ctx.userId, id, ctx.shopId, b.outletId],
        );
        if (!res.affectedRows)
          throw posProblem(
            'pos_booking_changed',
            'These guests are already seated.',
          );
        await conn.query(
          `UPDATE postab SET label = ? WHERE id = ? AND shopId = ?`,
          [b.name, tabId, ctx.shopId],
        );
      },
    );
    await this.log(ctx, b, { status: 'seated', tableId: dto.tableId });
    return tab;
  }

  async closeDay(ctx: TenantContext, dto: BookingDayDto) {
    const outletId = await this.access.outlet(ctx, dto.outletId);
    if (dto.closed)
      await this.db.execute(
        `INSERT INTO posbookingclosed (outletId, day, shopId) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE day = day`,
        [outletId, dto.day, ctx.shopId],
      );
    else
      await this.db.execute(
        `DELETE FROM posbookingclosed WHERE outletId = ? AND shopId = ? AND day = ?`,
        [outletId, ctx.shopId, dto.day],
      );
    await this.auditLog.logCtx(ctx, {
      action: 'pos.booking_day',
      entityType: 'outlet',
      entityId: outletId,
      after: { day: dto.day, closed: dto.closed },
    });
    return this.day(ctx, outletId, dto.day);
  }

  // For the floor plan: who comes to which table soon. No phone number: a waiter sees this.
  async soon(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const settings = await this.access.settings(ctx.shopId);
    const now = Date.now();
    const rows = await this.db.query<Booking[]>(
      `SELECT id, tableId, startsAt, guests, name, status FROM posbooking
        WHERE shopId = ? AND outletId = ? AND status IN ('waiting', 'confirmed') AND startsAt > ? AND startsAt < ?
        ORDER BY startsAt, id LIMIT 60`,
      [
        ctx.shopId,
        outletId,
        new Date(now - settings.bookingMinutes * MINUTE),
        new Date(now + SOON_HOURS * 60 * MINUTE),
      ],
    );
    const [n] = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM posbooking WHERE shopId = ? AND outletId = ? AND status = 'waiting' AND endsAt > ?`,
      [ctx.shopId, outletId, new Date(now)],
    );
    return {
      waiting: Number(n.n),
      soon: rows.map((b) => ({
        id: b.id,
        tableId: b.tableId,
        at: b.startsAt,
        guests: b.guests,
        name: b.name,
        sure: b.status === 'confirmed',
      })),
    };
  }

  // ------------------------------------------------------------ shared pieces

  private async lockBranch(
    conn: PoolConnection,
    shopId: number,
    outletId: number,
  ) {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ? FOR UPDATE`,
      [outletId, shopId],
    );
    if (!rows.length) throw new NotFoundException('Branch not found');
  }

  private async held(
    conn: PoolConnection,
    shopId: number,
    outletId: number,
    startsAt: Date,
    endsAt: Date,
    except = 0,
  ): Promise<Held[]> {
    const [rows] = await conn.query<Booking[]>(
      `SELECT tableId, startsAt, endsAt FROM posbooking
        WHERE shopId = ? AND outletId = ? AND ${HOLDS} AND startsAt < ? AND endsAt > ? AND id <> ?`,
      [shopId, outletId, endsAt, startsAt, except],
    );
    return rows;
  }

  private async tableHere(
    ctx: TenantContext,
    outletId: number,
    tableId: number,
  ) {
    const table = await this.tables.table(ctx, tableId);
    if (table.outletId !== outletId)
      throw new NotFoundException('Table not found');
  }

  private async shop(shopId: number): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE id = ?`,
      [shopId],
    );
    return rows[0];
  }

  private async byKey(shopId: number, key: string) {
    const rows = await this.db.query<Booking[]>(
      `SELECT * FROM posbooking WHERE shopId = ? AND clientKey = ?`,
      [shopId, key],
    );
    return rows[0] ?? null;
  }

  private async one(ctx: TenantContext, id: number): Promise<Booking> {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<Booking[]>(
      `SELECT * FROM posbooking WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!rows[0] || (isOutletPinned(ctx) && rows[0].outletId !== ctx.outletId))
      throw new NotFoundException('Booking not found');
    await this.access.outlet(ctx, rows[0].outletId);
    return rows[0];
  }

  private log(ctx: TenantContext, b: Booking, after: Record<string, unknown>) {
    return this.auditLog.logCtx(ctx, {
      action: 'pos.booking_changed',
      entityType: 'pos_booking',
      entityId: b.id,
      before: { status: b.status, tableId: b.tableId },
      after,
    });
  }

  // Names, phone numbers and notes are not kept for longer than they are useful.
  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async forget() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('pos-guest-retention', 600, () =>
      this.forgetOld(),
    );
  }

  async forgetOld() {
    const before = new Date(Date.now() - KEEP_DAYS * DAY);
    await this.db.execute(
      `UPDATE posbooking SET name = NULL, phone = NULL, note = NULL
        WHERE startsAt < ? AND (name IS NOT NULL OR phone IS NOT NULL OR note IS NOT NULL)`,
      [before],
    );
    await this.db.execute(`DELETE FROM posguestorder WHERE createdAt < ?`, [
      before,
    ]);
  }
}
