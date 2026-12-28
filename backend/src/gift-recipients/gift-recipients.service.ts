import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { RegionsService } from '../regions/regions.service';
import { generateOpaqueToken } from '../common/token-hash';
import { requestLanguage } from '../common/request-language';
import { shopNameIn } from '../translations/shop-name';
import { msg, say, withoutMarks } from '../common/shopper-text';
import type { CustomerContext } from '../customer-auth/customer-context';
import type { OccasionDto, SaveRecipientDto } from './dto/save-recipient.dto';
import { isRealDay } from './occasion-date';

const MAX_RECIPIENTS = 50;

// In the language of the page, so what is stored is what was read.
export const reminderWording = (shopName: string) =>
  withoutMarks(
    say(requestLanguage())(
      msg(
        'Email me before the dates I choose. {shop} sends one email per date each year, and I can stop them at any time.',
      ),
      { shop: shopName },
    ),
  );

// The people a signed-in customer sends gifts to. They never signed up, so every
// read and write here is scoped to the customer who saved them: shop staff and
// marketing have no way in, and nothing else in the code reads these tables.
@Injectable()
export class GiftRecipientsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly regions: RegionsService,
  ) {}

  private async shopSettings(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT name, displayName, giftOptionsEnabled, occasionRemindersEnabled FROM shop WHERE id = ?`,
      [shopId],
    );
    const s = rows[0];
    return {
      name: await shopNameIn(
        (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
        shopId,
        ((s?.displayName as string | null) || (s?.name as string)) ?? '',
        requestLanguage(),
      ),
      gifts: Boolean(s?.giftOptionsEnabled),
      reminders:
        Boolean(s?.giftOptionsEnabled) && Boolean(s?.occasionRemindersEnabled),
    };
  }

  async list(ctx: CustomerContext) {
    const [shop, recipients] = await Promise.all([
      this.shopSettings(ctx.shopId),
      this.rows(ctx),
    ]);
    return {
      recipients,
      reminders: shop.reminders
        ? { wording: reminderWording(shop.name) }
        : null,
    };
  }

  private async rows(ctx: CustomerContext, id?: number) {
    const only = id === undefined ? '' : 'AND r.id = ?';
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT r.id, r.name, r.phone, r.address, r.regionId, r.area, r.latitude, r.longitude,
              (SELECT lo.id FROM \`order\` lo WHERE lo.id = r.lastOrderId AND lo.shopId = r.shopId AND lo.awaitingPayment = 0) AS lastOrderId,
              g.${requestLanguage() === 'ar' ? 'nameAr' : 'nameEn'} AS regionName
         FROM giftrecipient r LEFT JOIN region g ON g.id = r.regionId
        WHERE r.customerId = ? AND r.shopId = ? ${only}
        ORDER BY r.name, r.id`,
      id === undefined
        ? [ctx.customerId, ctx.shopId]
        : [ctx.customerId, ctx.shopId, id],
    );
    if (rows.length === 0) return [];
    const dates = await this.db.query<RowDataPacket[]>(
      `SELECT id, recipientId, name, month, day, remind, remindDaysBefore FROM giftoccasion
        WHERE shopId = ? AND recipientId IN (${rows.map(() => '?').join(', ')})
        ORDER BY month, day, id`,
      [ctx.shopId, ...rows.map((r) => r.id as number)],
    );
    return rows.map((r) => ({
      id: r.id as number,
      name: r.name as string,
      phone: r.phone as string,
      address: r.address as string | null,
      regionId: r.regionId as number | null,
      regionName: r.regionName as string | null,
      area: r.area as string | null,
      latitude: r.latitude as number | null,
      longitude: r.longitude as number | null,
      hasOrder: r.lastOrderId !== null,
      occasions: dates
        .filter((d) => d.recipientId === r.id)
        .map((d) => ({
          id: d.id as number,
          name: d.name as string,
          month: d.month as number,
          day: d.day as number,
          remind: Boolean(d.remind),
          remindDaysBefore: d.remindDaysBefore as number,
        })),
    }));
  }

  async create(ctx: CustomerContext, dto: SaveRecipientDto) {
    return this.save(ctx, null, dto);
  }

  async update(ctx: CustomerContext, id: number, dto: SaveRecipientDto) {
    return this.save(ctx, id, dto);
  }

  private async save(
    ctx: CustomerContext,
    id: number | null,
    dto: SaveRecipientDto,
  ) {
    const shop = await this.shopSettings(ctx.shopId);
    if (!shop.gifts) {
      throw new BadRequestException('This shop does not keep saved recipients');
    }
    for (const o of dto.occasions ?? []) {
      if (!isRealDay(o.month, o.day)) {
        throw new BadRequestException(`${o.name}: choose a day that exists`);
      }
    }
    const region = await this.regions.resolveForShop(ctx.shopId, dto, {
      required: false,
    });
    const values = [
      dto.name.trim(),
      dto.phone.trim(),
      dto.address?.trim() || null,
      region.regionId,
      dto.area?.trim() || null,
      dto.latitude ?? null,
      dto.longitude ?? null,
    ];
    const savedId = await this.db.transaction(async (conn) => {
      await this.lockCustomer(conn, ctx);
      let recipientId = id;
      if (recipientId === null) {
        const [n] = await conn.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM giftrecipient WHERE customerId = ? AND shopId = ?`,
          [ctx.customerId, ctx.shopId],
        );
        if (Number(n[0].n) >= MAX_RECIPIENTS) {
          throw new BadRequestException(
            `You can save up to ${MAX_RECIPIENTS} people`,
          );
        }
        const [res] = await conn.query(
          `INSERT INTO giftrecipient (name, phone, address, regionId, area, latitude, longitude, customerId, shopId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...values, ctx.customerId, ctx.shopId],
        );
        recipientId = (res as { insertId: number }).insertId;
      } else {
        const [found] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM giftrecipient WHERE id = ? AND customerId = ? AND shopId = ?`,
          [recipientId, ctx.customerId, ctx.shopId],
        );
        if (!found[0]) throw new NotFoundException('Recipient not found');
        await conn.query(
          `UPDATE giftrecipient SET name = ?, phone = ?, address = ?, regionId = ?, area = ?, latitude = ?, longitude = ?, updatedAt = NOW(3)
            WHERE id = ? AND customerId = ? AND shopId = ?`,
          [...values, recipientId, ctx.customerId, ctx.shopId],
        );
      }
      if (dto.occasions) {
        await this.saveOccasions(conn, ctx, recipientId, dto.occasions, shop);
      }
      return recipientId;
    });
    return (await this.rows(ctx, savedId))[0];
  }

  // Two tabs saving at once take turns, so the counts and dates stay right.
  private lockCustomer(conn: PoolConnection, ctx: CustomerContext) {
    return conn.query(
      `SELECT id FROM customer WHERE id = ? AND shopId = ? FOR UPDATE`,
      [ctx.customerId, ctx.shopId],
    );
  }

  private async saveOccasions(
    conn: PoolConnection,
    ctx: CustomerContext,
    recipientId: number,
    list: OccasionDto[],
    shop: { name: string; reminders: boolean },
  ) {
    const [before] = await conn.query<RowDataPacket[]>(
      `SELECT id, month, day, remind FROM giftoccasion WHERE recipientId = ? AND shopId = ?`,
      [recipientId, ctx.shopId],
    );
    const known = new Map(before.map((o) => [o.id as number, o]));
    const keep = new Set(list.map((o) => o.id).filter((x) => known.has(x!)));
    for (const o of before) {
      if (!keep.has(o.id as number)) {
        await conn.query(`DELETE FROM giftoccasion WHERE id = ?`, [o.id]);
      }
    }
    for (const o of list) {
      const old = o.id === undefined ? undefined : known.get(o.id);
      // While the shop has reminders off nobody can ask for one, and nobody
      // loses the answer they gave earlier.
      const remind = shop.reminders ? o.remind : Boolean(old?.remind);
      const row = [
        o.name.trim(),
        o.month,
        o.day,
        remind ? 1 : 0,
        o.remindDaysBefore ?? 7,
      ];
      if (old) {
        const moved = old.month !== o.month || old.day !== o.day;
        await conn.query(
          `UPDATE giftoccasion SET name = ?, month = ?, day = ?, remind = ?, remindDaysBefore = ?
             ${moved ? ', remindedYear = NULL' : ''} WHERE id = ?`,
          [...row, o.id],
        );
      } else {
        await conn.query(
          `INSERT INTO giftoccasion (name, month, day, remind, remindDaysBefore, recipientId, shopId)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [...row, recipientId, ctx.shopId],
        );
      }
    }
    // Asking for a reminder is the consent: when, and in which words.
    if (shop.reminders && list.some((o) => o.remind)) {
      const now = new Date();
      await conn.query(
        `INSERT INTO giftreminderconsent (customerId, shopId, token, wording, grantedAt)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           grantedAt = IF(withdrawnAt IS NULL, grantedAt, VALUES(grantedAt)),
           wording = IF(withdrawnAt IS NULL, wording, VALUES(wording)),
           withdrawnAt = NULL`,
        [
          ctx.customerId,
          ctx.shopId,
          generateOpaqueToken(),
          reminderWording(shop.name).slice(0, 255),
          now,
        ],
      );
    }
  }

  async remove(ctx: CustomerContext, id: number) {
    const res = await this.db.execute(
      `DELETE FROM giftrecipient WHERE id = ? AND customerId = ? AND shopId = ?`,
      [id, ctx.customerId, ctx.shopId],
    );
    if (res.affectedRows === 0) {
      throw new NotFoundException('Recipient not found');
    }
    return { id, deleted: true };
  }

  // The products of the last order sent to them, for "order again".
  async lastOrder(ctx: CustomerContext, id: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.outletId FROM giftrecipient r
         JOIN \`order\` o ON o.id = r.lastOrderId AND o.shopId = r.shopId
        WHERE o.awaitingPayment = 0 AND r.id = ? AND r.customerId = ? AND r.shopId = ?`,
      [id, ctx.customerId, ctx.shopId],
    );
    if (!rows[0]) throw new NotFoundException('No order to repeat');
    const items = await this.db.query<RowDataPacket[]>(
      `SELECT productId, variantId, quantity FROM orderitem WHERE orderId = ? AND productId IS NOT NULL ORDER BY id`,
      [rows[0].id],
    );
    return {
      outletId: rows[0].outletId as number,
      items: items.map((i) => ({
        productId: i.productId as number,
        variantId: i.variantId as number | null,
        quantity: i.quantity as number,
      })),
    };
  }

  // After a gift order: note it on the chosen recipient, and save a new one when
  // the buyer ticked the box. Both statements only match the buyer's own rows.
  async afterOrder(
    ctx: CustomerContext,
    order: { id: number; isPickup: boolean },
    dto: {
      recipientId?: number;
      saveRecipient?: boolean;
      name: string;
      phone: string;
      address: string;
      regionId: number | null;
      area?: string;
      latitude?: number;
      longitude?: number;
    },
  ) {
    let id = dto.recipientId;
    if (!id && dto.saveRecipient) {
      const same = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM giftrecipient WHERE customerId = ? AND shopId = ? AND name = ? AND phone = ? LIMIT 1`,
        [ctx.customerId, ctx.shopId, dto.name, dto.phone],
      );
      id =
        (same[0]?.id as number | undefined) ??
        (
          await this.create(ctx, {
            name: dto.name,
            phone: dto.phone,
            ...(!order.isPickup && {
              address: dto.address.slice(0, 500),
              regionId: dto.regionId ?? undefined,
              area: dto.area?.slice(0, 191),
              latitude: dto.latitude,
              longitude: dto.longitude,
            }),
          })
        ).id;
    }
    if (!id) return;
    await this.db.execute(
      `UPDATE giftrecipient SET lastOrderId = ? WHERE id = ? AND customerId = ? AND shopId = ?`,
      [order.id, id, ctx.customerId, ctx.shopId],
    );
  }

  // The recipients part of a customer's own data export.
  async exportFor(ctx: CustomerContext) {
    const [recipients, consent] = await Promise.all([
      this.rows(ctx),
      this.db.query<RowDataPacket[]>(
        `SELECT wording, grantedAt, withdrawnAt FROM giftreminderconsent WHERE customerId = ? AND shopId = ?`,
        [ctx.customerId, ctx.shopId],
      ),
    ]);
    return { recipients, reminderConsent: consent[0] ?? null };
  }
}
