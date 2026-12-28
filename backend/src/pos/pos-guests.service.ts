import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import {
  isDuplicateKeyError,
  retryOnLockConflict,
} from '../database/mysql-errors';
import type { PosguestorderRow, PostableRow, ShopRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
  minorUnitFactor,
  roundMoney,
  toMinorUnits,
} from '../common/currency-minor-units';
import { isOutletPinned } from '../common/outlet-scope';
import { languageFor, say } from '../common/shopper-text';
import { storefrontUrl } from '../common/storefront-url';
import type { TenantContext } from '../common/tenant-context';
import { generateTrackingToken } from '../common/token-hash';
import { todayIn } from '../fulfilment-limits/day-plan';
import { plainText } from '../merchant-feed/google-feed-xml';
import { PublicService } from '../public/public.service';
import {
  ArabicContentService,
  phraseLabel,
} from '../translations/arabic-content.service';
import { PosAccessService, type PosSettings } from './pos-access.service';
import { PosCatalogueService } from './pos-catalogue.service';
import { PosChoicesService } from './pos-choices.service';
import { PosTablesService } from './pos-tables.service';
import { PosTabsService, posProblem } from './pos-tabs.service';
import type { PosStepDto } from './pos.dto';
import type {
  GuestCallDto,
  GuestItemDto,
  GuestMenuDto,
  GuestOrderDto,
  KioskOrderDto,
} from './pos-guests.dto';

type GuestOrder = PosguestorderRow & RowDataPacket;
type Table = PostableRow & RowDataPacket;

const TOKEN = /^[0-9A-F]{32}$/;
// A phone on the couch at home cannot fill the screen of the staff.
const MAX_WAITING_PER_TABLE = 5;
const MAX_PER_TABLE_AND_HOUR = 40;
const MAX_UNPAID_KIOSK_BILLS = 60;
const MAX_UNITS = 60;
const SHOWN_HOURS = 12;

// What was ordered, as it was shown and priced then. Names in English, for the staff.
interface GuestLine {
  productId: number;
  variantId: number | null;
  name: string;
  variantLabel: string | null;
  quantity: number;
  note: string | null;
  picks: { id: number; quantity: number; name: string }[];
}

const linesOf = (o: Pick<GuestOrder, 'itemsJson'>) =>
  (o.itemsJson as GuestLine[] | null) ?? [];
const lineKey = (id: number, i: number) => `guest-${id}-${i}`;

// Guests who order themselves: on their own phone with the QR code of the table, or at the
// kiosk. What they send is a request. It becomes lines on a bill through the same door as
// everything a waiter types, so the prices, stock and kitchen rules are the same ones.
@Injectable()
export class PosGuestsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly publicService: PublicService,
    private readonly access: PosAccessService,
    private readonly catalogue: PosCatalogueService,
    private readonly choices: PosChoicesService,
    private readonly tabs: PosTabsService,
    private readonly tables: PosTablesService,
    private readonly arabic: ArabicContentService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ------------------------------------------------------------ a phone at a table

  private async atTable(slug: string, token?: string) {
    const gone = new NotFoundException('This code does not work any more');
    const shop = await this.publicService.resolveShopBySlug(slug);
    if (!token || !TOKEN.test(token)) throw gone;
    await this.access.assertOn(shop.id);
    const rows = await this.db.query<Table[]>(
      `SELECT t.* FROM postable t JOIN outlet o ON o.id = t.outletId AND o.active = 1
        WHERE t.shopId = ? AND t.guestToken = ? AND t.removedAt IS NULL`,
      [shop.id, token],
    );
    const settings = await this.access.settings(shop.id);
    if (
      !rows[0] ||
      settings.mode !== 'restaurant' ||
      settings.guestOrders === 'off'
    )
      throw gone;
    return { shop, table: rows[0], settings };
  }

  async tableMenu(slug: string, token?: string) {
    const { shop, table, settings } = await this.atTable(slug, token);
    return {
      ...(await this.menu(shop, table.outletId, settings)),
      table: table.name,
      ordering: settings.guestOrders !== 'menu',
      // Staff look at an order first.
      asks: settings.guestOrders === 'ask',
    };
  }

  // How the orders this phone sent are doing. Only what it can name the key of: the phone
  // of somebody who sat here before learns nothing about these guests, or they about it.
  async tableOrders(slug: string, token?: string, keys = '') {
    const { shop, table } = await this.atTable(slug, token);
    const wanted = [...new Set(keys.split(',').filter(Boolean))].slice(0, 20);
    if (!wanted.length) return [];
    const rows = await this.db.query<GuestOrder[]>(
      `SELECT clientKey, kind, status, leftOutJson, reason FROM posguestorder
        WHERE shopId = ? AND tableId = ? AND createdAt > NOW(3) - INTERVAL ${SHOWN_HOURS} HOUR
          AND clientKey IN (${wanted.map(() => '?').join(', ')})`,
      [shop.id, table.id, ...wanted],
    );
    return rows.map((o) => ({
      key: o.clientKey,
      kind: o.kind,
      status: o.status,
      leftOut: (o.leftOutJson as number[] | null) ?? [],
      reason: o.reason,
    }));
  }

  async tableOrder(
    slug: string,
    token: string | undefined,
    dto: GuestOrderDto,
  ) {
    const { shop, table, settings } = await this.atTable(slug, token);
    if (settings.guestOrders === 'menu')
      throw new BadRequestException('Please order with the staff');
    const known = await this.byKey(shop.id, dto.key);
    const order = known ?? (await this.newFromTable(shop, table, dto));
    if (order.tableId !== table.id)
      throw new NotFoundException('This code does not work any more');
    // Straight to the bill only where staff already seated people. A code that somebody
    // photographed cannot open a table.
    if (order.status === 'waiting' && settings.guestOrders === 'direct') {
      const bill = await this.billFor(shop.id, table.id);
      if (bill.key)
        await this.accept(
          this.asGuest(shop.id, `guest at table ${table.name}`),
          order.id,
          bill.key,
        ).catch((err: unknown) => {
          // Staff decide then.
          if (!(err instanceof ConflictException)) throw err;
        });
    }
    return this.stateOf(shop.id, dto.key);
  }

  async call(slug: string, token: string | undefined, dto: GuestCallDto) {
    const { shop, table } = await this.atTable(slug, token);
    const [same] = await this.db.query<GuestOrder[]>(
      `SELECT clientKey FROM posguestorder WHERE shopId = ? AND tableId = ? AND kind = ? AND status = 'waiting'
        AND createdAt > NOW(3) - INTERVAL ${SHOWN_HOURS} HOUR LIMIT 1`,
      [shop.id, table.id, dto.kind],
    );
    // Pressed again, or by somebody else at the table: one call is enough.
    if (same) return this.stateOf(shop.id, same.clientKey);
    await this.insert(shop, table, dto.key, dto.kind, null, null);
    return this.stateOf(shop.id, dto.key);
  }

  private async newFromTable(shop: ShopRow, table: Table, dto: GuestOrderDto) {
    const { lines, total } = await this.check(shop, table.outletId, dto);
    await this.insert(shop, table, dto.key, 'order', lines, total);
    return await this.byKey(shop.id, dto.key);
  }

  private async insert(
    shop: ShopRow,
    table: Table,
    key: string,
    kind: string,
    lines: GuestLine[] | null,
    total: number | null,
  ) {
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await this.tables.lockTables(conn, shop.id, table.outletId, [table.id]);
        const [[n]] = await conn.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS hour, SUM(status = 'waiting' AND kind = 'order') AS waiting FROM posguestorder
            WHERE tableId = ? AND createdAt > NOW(3) - INTERVAL 1 HOUR`,
          [table.id],
        );
        if (
          Number(n.waiting) >= MAX_WAITING_PER_TABLE ||
          Number(n.hour) >= MAX_PER_TABLE_AND_HOUR
        )
          throw new ConflictException(
            'The staff are still looking at your last orders. Please ask them.',
          );
        await conn.query(
          `INSERT INTO posguestorder (shopId, outletId, source, tableId, clientKey, kind, itemsJson, total, currency)
           VALUES (?, ?, 'table', ?, ?, ?, ?, ?, ?)`,
          [
            shop.id,
            table.outletId,
            table.id,
            key,
            kind,
            lines && JSON.stringify(lines),
            total,
            shop.currency,
          ],
        );
      }),
    ).catch((err: unknown) => {
      // The same order, sent twice at the same moment.
      if (!isDuplicateKeyError(err)) throw err;
    });
  }

  // ------------------------------------------------------------ the kiosk

  private async atKiosk(slug: string, token?: string) {
    const gone = new NotFoundException('This kiosk is switched off');
    const shop = await this.publicService.resolveShopBySlug(slug);
    if (!token || !TOKEN.test(token)) throw gone;
    await this.access.assertOn(shop.id);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT k.outletId, o.name FROM poskiosk k JOIN outlet o ON o.id = k.outletId AND o.active = 1
        WHERE k.shopId = ? AND k.token = ?`,
      [shop.id, token],
    );
    const settings = await this.access.settings(shop.id);
    if (!rows[0] || !settings.kioskOn) throw gone;
    return {
      shop,
      settings,
      outletId: rows[0].outletId as number,
    };
  }

  async kioskMenu(slug: string, token?: string) {
    const { shop, outletId, settings } = await this.atKiosk(slug, token);
    return {
      ...(await this.menu(shop, outletId, settings)),
      // A shop without tables has nobody to bring anything to.
      eatHere: settings.mode === 'restaurant',
    };
  }

  // Becomes a bill at the till at once, to be paid there. The kitchen starts when it is
  // paid, like every counter sale, so a joke at the kiosk costs nothing.
  async kioskOrder(
    slug: string,
    token: string | undefined,
    dto: KioskOrderDto,
  ) {
    const { shop, outletId } = await this.atKiosk(slug, token);
    let order = await this.byKey(shop.id, dto.key);
    if (!order) {
      const { lines, total } = await this.check(shop, outletId, dto);
      await this.numberFor(shop, outletId, dto, lines, total);
      order = (await this.byKey(shop.id, dto.key))!;
    }
    if (order.source !== 'kiosk' || order.outletId !== outletId)
      throw new NotFoundException('This kiosk is switched off');
    if (order.status === 'waiting') {
      const label = [
        `Kiosk ${order.number}`,
        order.takeAway ? 'takeaway' : null,
        order.place ? `stand ${order.place}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      try {
        await this.put(this.asGuest(shop.id, 'kiosk'), order, dto.key, {
          label,
          outletId,
          send: false,
        });
      } catch (err) {
        // Sent twice at the same moment: the other one did it.
        if ((await this.byKey(shop.id, dto.key))?.status !== 'accepted')
          throw err;
      }
    }
    const [now, bill] = await Promise.all([
      this.byKey(shop.id, dto.key),
      this.tabs.view(this.asGuest(shop.id, 'kiosk'), dto.key),
    ]);
    return {
      number: now.number,
      total: bill.total,
      currency: bill.currency,
      leftOut: (now.leftOutJson as number[] | null) ?? [],
    };
  }

  // 1, 2, 3 … per branch and day, counted under the lock of the branch.
  private async numberFor(
    shop: ShopRow,
    outletId: number,
    dto: KioskOrderDto,
    lines: GuestLine[],
    total: number,
  ) {
    const day = todayIn(shop.timezone);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await conn.query(
          `SELECT id FROM outlet WHERE id = ? AND shopId = ? FOR UPDATE`,
          [outletId, shop.id],
        );
        const [[n]] = await conn.query<RowDataPacket[]>(
          `SELECT (SELECT COALESCE(MAX(number), 0) FROM posguestorder WHERE outletId = ? AND day = ?) AS last,
                  (SELECT COUNT(*) FROM posguestorder g JOIN postab t ON t.id = g.tabId
                    WHERE g.outletId = ? AND g.source = 'kiosk' AND t.status = 'open') AS unpaid`,
          [outletId, day, outletId],
        );
        if (Number(n.unpaid) >= MAX_UNPAID_KIOSK_BILLS)
          throw new ConflictException('Please order at the counter');
        await conn.query(
          `INSERT INTO posguestorder (shopId, outletId, source, clientKey, kind, itemsJson, total, currency, day, number, place, takeAway)
           VALUES (?, ?, 'kiosk', ?, 'order', ?, ?, ?, ?, ?, ?, ?)`,
          [
            shop.id,
            outletId,
            dto.key,
            JSON.stringify(lines),
            total,
            shop.currency,
            day,
            Number(n.last) + 1,
            dto.takeAway ? null : (dto.place ?? null),
            dto.takeAway,
          ],
        );
      }),
    ).catch((err: unknown) => {
      if (!isDuplicateKeyError(err)) throw err;
    });
  }

  // ------------------------------------------------------------ the menu guests see

  private async menu(shop: ShopRow, outletId: number, settings: PosSettings) {
    const [all, shown, phrase] = await Promise.all([
      this.catalogue.build(shop.id, outletId),
      this.shownCollections(shop.id),
      this.arabic.forRequest(shop.id),
    ]);
    const products = all.products.filter(
      (p) => !shown.length || p.categories.some((c) => shown.includes(c)),
    );
    const ids = products.map((p) => p.id);
    const texts = ids.length
      ? await this.db.query<RowDataPacket[]>(
          `SELECT id, shortSummary, description FROM product WHERE shopId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
          [shop.id, ...ids],
        )
      : [];
    const about = new Map(texts.map((t) => [t.id as number, t]));
    const none = new Map<number, Record<string, string>>();
    const [inArabic, categoriesInArabic] = phrase
      ? await Promise.all([
          this.arabic.entities(shop.id, 'product', ids),
          this.arabic.entities(
            shop.id,
            'collection',
            all.categories.map((c) => c.id),
          ),
        ])
      : [none, none];
    const said = (text: string) => (phrase ? phrase(text) : text);
    const usedGroups = new Set(products.flatMap((p) => p.choices));
    const used = new Set(products.flatMap((p) => p.categories));
    return {
      currency: shop.currency,
      taxInclusive: Boolean(shop.taxInclusive),
      serviceChargePercent: settings.serviceChargePercent,
      categories: all.categories
        .filter(
          (c) => used.has(c.id) && (!shown.length || shown.includes(c.id)),
        )
        .map((c) => ({
          id: c.id,
          name: categoriesInArabic.get(c.id)?.name ?? c.name,
        })),
      choices: all.choices
        .filter((g) => usedGroups.has(g.id))
        .map((g) => ({
          id: g.id,
          name: said(g.name),
          min: g.min,
          max: g.max,
          choices: g.choices.map((c) => ({
            id: c.id,
            name: said(c.name),
            price: c.price,
          })),
        })),
      // Named one by one: codes and stock numbers are not for guests.
      products: products.map((p) => {
        const ar = inArabic.get(p.id);
        const t = about.get(p.id);
        const out = (stock: number | null) => stock !== null && stock <= 0;
        return {
          id: p.id,
          name: ar?.name ?? p.name,
          about:
            plainText(
              ar?.shortSummary ??
                ar?.description ??
                ((t?.shortSummary as string | null) ||
                  (t?.description as string | null)),
              180,
            ) || null,
          image: p.image,
          categories: p.categories,
          price: p.price,
          wasPrice: p.wasPrice,
          soldOut: p.variants.length
            ? p.variants.every((v) => out(v.stock))
            : out(p.stock),
          variants: p.variants.map((v) => ({
            id: v.id,
            label: phrase && v.label ? phraseLabel(phrase, v.label) : v.label,
            price: v.price,
            wasPrice: v.wasPrice,
            soldOut: out(v.stock),
          })),
          choices: p.choices,
        };
      }),
    };
  }

  // Everything a guest sent, against the menu as it is now.
  private async check(shop: ShopRow, outletId: number, dto: GuestOrderDto) {
    if (dto.items.reduce((n, i) => n + i.quantity, 0) > MAX_UNITS)
      throw new BadRequestException(
        'That is a lot. Please order with the staff.',
      );
    const [menu, shown] = await Promise.all([
      this.catalogue.build(shop.id, outletId, [
        ...new Set(dto.items.map((i) => i.productId)),
      ]),
      this.shownCollections(shop.id),
    ]);
    const changed = () =>
      new ConflictException({
        statusCode: 409,
        code: 'guest_menu_changed',
        message: 'The menu has just changed. Please look at your order again.',
      });
    const currency = shop.currency;
    let minor = 0;
    const lines: GuestLine[] = [];
    for (const item of dto.items) {
      const p = menu.products.find((x) => x.id === item.productId);
      if (!p || (shown.length && !p.categories.some((c) => shown.includes(c))))
        throw changed();
      const v = p.variants.find((x) => x.id === item.variantId);
      if (p.variants.length ? !v : item.variantId !== undefined)
        throw changed();
      const { price, stock } = v ?? p;
      if (
        price === null ||
        (stock !== null && stock < this.wanted(dto.items, item))
      )
        throw changed();
      const picks = await this.choices.answer(shop.id, p.id, item.picks ?? []);
      const each =
        toMinorUnits(Number(price), currency) +
        picks.reduce(
          (n, x) =>
            n +
            toMinorUnits(Number(x.choice.extraPrice), currency) * x.quantity,
          0,
        );
      minor += each * item.quantity;
      const names = new Map(
        menu.choices.flatMap((g) => g.choices.map((c) => [c.id, c.name])),
      );
      lines.push({
        productId: p.id,
        variantId: v?.id ?? null,
        name: p.name,
        variantLabel: v?.label ?? null,
        quantity: item.quantity,
        note: item.note?.trim() || null,
        picks: picks.map((x) => ({
          id: x.choice.id,
          quantity: x.quantity,
          name: names.get(x.choice.id) ?? '',
        })),
      });
    }
    if (minor !== toMinorUnits(dto.expectedTotal, currency)) throw changed();
    return {
      lines,
      total: roundMoney(minor / minorUnitFactor(currency), currency),
    };
  }

  // The same thing on two lines, with another note, comes from one shelf.
  private wanted(items: GuestItemDto[], item: GuestItemDto) {
    return items
      .filter(
        (i) => i.productId === item.productId && i.variantId === item.variantId,
      )
      .reduce((n, i) => n + i.quantity, 0);
  }

  private async shownCollections(shopId: number): Promise<number[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT collectionId FROM posguestcollection WHERE shopId = ?`,
      [shopId],
    );
    return rows.map((r) => r.collectionId as number);
  }

  // ------------------------------------------------------------ onto the bill

  // The server's own hand: no user, and named so in the activity log.
  private asGuest(shopId: number, who: string): TenantContext {
    return {
      userId: 0,
      shopId,
      role: 'admin',
      outletId: null,
      systemActorLabel: who,
    };
  }

  // The bill new items of this table go to: the oldest that nobody started paying.
  private async billFor(shopId: number, tableId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT t.clientKey, t.billJson IS NOT NULL OR t.status <> 'open' AS paying FROM postabtable x JOIN postab t ON t.id = x.tabId
        WHERE x.tableId = ? AND t.shopId = ? AND t.status IN ('open', 'closing') ORDER BY t.id`,
      [tableId, shopId],
    );
    const free = rows.find((r) => !Number(r.paying));
    return {
      key: (free?.clientKey as string | undefined) ?? null,
      busy: rows.length > 0,
    };
  }

  async accept(ctx: TenantContext, id: number, billKey?: string) {
    const order = await this.one(ctx, id);
    if (order.status === 'accepted') return { ok: true };
    if (order.status !== 'waiting' || order.kind !== 'order' || !order.tableId)
      throw posProblem(
        'pos_guest_done',
        'Somebody else has already answered this.',
      );
    let key = billKey;
    if (!key) {
      const bill = await this.billFor(ctx.shopId, order.tableId);
      if (!bill.key && bill.busy)
        throw posProblem(
          'pos_part_paid',
          'This table has started paying. Finish that bill first.',
        );
      key =
        bill.key ??
        (
          await this.tables.openTable(ctx, order.tableId, {
            key: `guest-order-${order.id}`,
          })
        ).key;
    }
    await this.put(ctx, order, key, { send: true });
    return { ok: true };
  }

  // Its steps have keys made from the order, so running this again adds nothing twice.
  private async put(
    ctx: TenantContext,
    order: GuestOrder,
    billKey: string,
    how: { send: boolean; label?: string; outletId?: number },
  ) {
    const lines = linesOf(order);
    const steps: PosStepDto[] = lines.map((l, i) => ({
      key: lineKey(order.id, i),
      line: lineKey(order.id, i),
      type: 'add',
      productId: l.productId,
      variantId: l.variantId ?? undefined,
      quantity: l.quantity,
      picks: l.picks.map(({ id, quantity }) => ({ id, quantity })),
      text: l.note ?? undefined,
    }));
    if (how.label)
      steps.push({
        key: `guest-${order.id}-label`,
        type: 'label',
        text: how.label,
      });
    await this.tabs.apply(
      ctx,
      billKey,
      { steps, outletId: how.outletId },
      {
        send: how.send,
        claim: async (conn, tabId, refused) => {
          const out = lines.flatMap((_, i) =>
            refused.has(lineKey(order.id, i)) ? [i] : [],
          );
          if (out.length === lines.length)
            throw posProblem(
              'pos_guest_nothing',
              'None of this can be sold now, or the bill is already being paid.',
            );
          const [res] = await conn.query<ResultSetHeader>(
            `UPDATE posguestorder SET status = 'accepted', tabId = ?, leftOutJson = ?, handledByUserId = ?, handledAt = NOW(3)
              WHERE id = ? AND shopId = ? AND status = 'waiting'`,
            [
              tabId,
              out.length ? JSON.stringify(out) : null,
              ctx.userId || null,
              order.id,
              ctx.shopId,
            ],
          );
          if (!res.affectedRows)
            throw posProblem(
              'pos_guest_done',
              'Somebody else has already answered this.',
            );
        },
      },
    );
    await this.auditLog.logCtx(ctx, {
      action: 'pos.guest_order_accepted',
      entityType: 'pos_guest_order',
      entityId: order.id,
      after: {
        items: lines.map((l) => `${l.quantity} x ${l.name}`),
        total: String(Number(order.total)),
        currency: order.currency,
      },
    });
  }

  // ------------------------------------------------------------ for the staff

  async waiting(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const rows = await this.db.query<GuestOrder[]>(
      `SELECT g.*, t.name AS tableName FROM posguestorder g JOIN postable t ON t.id = g.tableId
        WHERE g.shopId = ? AND g.outletId = ? AND g.status = 'waiting' AND g.source = 'table'
          AND g.createdAt > NOW(3) - INTERVAL ${SHOWN_HOURS} HOUR
        ORDER BY g.id LIMIT 100`,
      [ctx.shopId, outletId],
    );
    return rows.map((g) => ({
      id: g.id,
      kind: g.kind as 'order' | 'bill' | 'help',
      table: { id: g.tableId as number, name: g.tableName as string },
      at: g.createdAt,
      total: g.total === null ? null : String(Number(g.total)),
      items: linesOf(g).map(
        ({ name, variantLabel, quantity, note, picks }) => ({
          name,
          variantLabel,
          quantity,
          note,
          picks: picks.map((p) => ({ name: p.name, quantity: p.quantity })),
        }),
      ),
    }));
  }

  async refuse(ctx: TenantContext, id: number, reason?: string) {
    const order = await this.one(ctx, id);
    await this.settle(ctx, order, 'refused', reason?.trim() || null);
    await this.auditLog.logCtx(ctx, {
      action: 'pos.guest_order_refused',
      entityType: 'pos_guest_order',
      entityId: id,
      after: {
        items: linesOf(order).map((l) => `${l.quantity} x ${l.name}`),
        reason: reason?.trim() || null,
      },
    });
    return { ok: true };
  }

  // Somebody went to the table.
  async done(ctx: TenantContext, id: number) {
    const order = await this.one(ctx, id);
    if (order.kind === 'order')
      throw new BadRequestException('Accept or refuse it');
    if (order.status === 'waiting') await this.settle(ctx, order, 'done', null);
    return { ok: true };
  }

  private async settle(
    ctx: TenantContext,
    order: GuestOrder,
    status: string,
    reason: string | null,
  ) {
    const res = await this.db.execute(
      `UPDATE posguestorder SET status = ?, reason = ?, handledByUserId = ?, handledAt = NOW(3)
        WHERE id = ? AND shopId = ? AND status = 'waiting'`,
      [status, reason, ctx.userId || null, order.id, ctx.shopId],
    );
    if (!res.affectedRows)
      throw posProblem(
        'pos_guest_done',
        'Somebody else has already answered this.',
      );
  }

  private async one(ctx: TenantContext, id: number): Promise<GuestOrder> {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<GuestOrder[]>(
      `SELECT * FROM posguestorder WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!rows[0] || (isOutletPinned(ctx) && rows[0].outletId !== ctx.outletId))
      throw new NotFoundException('Order not found');
    await this.access.outlet(ctx, rows[0].outletId);
    return rows[0];
  }

  private async byKey(shopId: number, key: string) {
    const rows = await this.db.query<GuestOrder[]>(
      `SELECT * FROM posguestorder WHERE shopId = ? AND clientKey = ?`,
      [shopId, key],
    );
    return rows[0] ?? null;
  }

  private async stateOf(shopId: number, key: string) {
    const o = await this.byKey(shopId, key);
    return {
      key: o.clientKey,
      kind: o.kind,
      status: o.status,
      leftOut: (o.leftOutJson as number[] | null) ?? [],
      reason: o.reason,
    };
  }

  // ------------------------------------------------------------ codes and settings

  // Every table's address, made the first time somebody asks for it.
  async codes(ctx: TenantContext, requestedOutletId: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const [shops, tables, kiosks] = await Promise.all([
      this.db.query<(ShopRow & RowDataPacket)[]>(
        `SELECT * FROM shop WHERE id = ?`,
        [ctx.shopId],
      ),
      this.db.query<Table[]>(
        `SELECT t.id, t.name, t.guestToken FROM postable t JOIN posfloor f ON f.id = t.floorId
          WHERE t.shopId = ? AND t.outletId = ? AND t.removedAt IS NULL ORDER BY f.sortOrder, f.id, t.y, t.x`,
        [ctx.shopId, outletId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT token FROM poskiosk WHERE shopId = ? AND outletId = ?`,
        [ctx.shopId, outletId],
      ),
    ]);
    const url = (page: string, token: string | null) =>
      token && storefrontUrl(shops[0], `/${page}?token=${token}`);
    const settings = await this.access.settings(ctx.shopId);
    const ordering =
      settings.guestOrders === 'ask' || settings.guestOrders === 'direct';
    // Under the printed code, in the languages of the shop.
    const languages = [
      ...new Set([languageFor(shops[0], 'en'), languageFor(shops[0], 'ar')]),
    ];
    return {
      says: languages.map((l) => {
        const t = say(l);
        return ordering
          ? t('Scan to see the menu and order')
          : t('Scan to see the menu');
      }),
      tables: tables.map((t) => ({
        id: t.id,
        name: t.name,
        url: url('table', t.guestToken),
      })),
      kiosk: url('kiosk', (kiosks[0]?.token as string | undefined) ?? null),
      booking: storefrontUrl(shops[0], '/book-a-table'),
    };
  }

  async makeCodes(ctx: TenantContext, requestedOutletId: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const missing = await this.db.query<Table[]>(
      `SELECT id FROM postable WHERE shopId = ? AND outletId = ? AND removedAt IS NULL AND guestToken IS NULL`,
      [ctx.shopId, outletId],
    );
    for (const t of missing)
      await this.db.execute(
        `UPDATE postable SET guestToken = ? WHERE id = ? AND shopId = ? AND guestToken IS NULL`,
        [generateTrackingToken(), t.id, ctx.shopId],
      );
    await this.db.execute(
      `INSERT INTO poskiosk (outletId, shopId, token) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE outletId = outletId`,
      [outletId, ctx.shopId, generateTrackingToken()],
    );
    return this.codes(ctx, outletId);
  }

  // The old code stops working at once.
  async newTableCode(ctx: TenantContext, tableId: number) {
    const table = await this.tables.table(ctx, tableId);
    await this.db.execute(
      `UPDATE postable SET guestToken = ? WHERE id = ? AND shopId = ?`,
      [generateTrackingToken(), tableId, ctx.shopId],
    );
    await this.logCode(ctx, { table: table.name });
    return this.codes(ctx, table.outletId);
  }

  async newKioskCode(ctx: TenantContext, requestedOutletId: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    await this.db.execute(
      `INSERT INTO poskiosk (outletId, shopId, token) VALUES (?, ?, ?) AS n ON DUPLICATE KEY UPDATE token = n.token`,
      [outletId, ctx.shopId, generateTrackingToken()],
    );
    await this.logCode(ctx, { kiosk: true });
    return this.codes(ctx, outletId);
  }

  private logCode(ctx: TenantContext, after: Record<string, unknown>) {
    return this.auditLog.logCtx(ctx, {
      action: 'pos.guest_code_replaced',
      entityType: 'shop',
      entityId: ctx.shopId,
      after,
    });
  }

  async guestMenu(ctx: TenantContext) {
    await this.access.assertOn(ctx.shopId);
    return { collectionIds: await this.shownCollections(ctx.shopId) };
  }

  async saveGuestMenu(ctx: TenantContext, dto: GuestMenuDto) {
    await this.access.assertOn(ctx.shopId);
    const ids = [...new Set(dto.collectionIds)];
    if (ids.length) {
      const mine = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM collection WHERE shopId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
        [ctx.shopId, ...ids],
      );
      if (mine.length !== ids.length)
        throw new NotFoundException('Category not found');
    }
    await this.db.transaction(async (conn) => {
      await conn.query(`DELETE FROM posguestcollection WHERE shopId = ?`, [
        ctx.shopId,
      ]);
      if (ids.length)
        await conn.query(
          `INSERT INTO posguestcollection (shopId, collectionId) VALUES ?`,
          [ids.map((id) => [ctx.shopId, id])],
        );
    });
    await this.auditLog.logCtx(ctx, {
      action: 'pos.settings_changed',
      entityType: 'shop',
      entityId: ctx.shopId,
      after: { guestCategories: ids },
    });
    return { collectionIds: ids };
  }
}
