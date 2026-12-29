import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { retryOnLockConflict } from '../database/mysql-errors';
import type { PospaymentRow, PostablineRow, PostabRow } from '../db/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { CustomersService } from '../customers/customers.service';
import { DiscountsService } from '../discounts/discounts.service';
import { DraftPricingService } from '../draft-orders/draft-pricing.service';
import { ProductsService } from '../products/products.service';
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  MAX_ORDER_UNITS,
} from '../common/order-limits';
import { roundMoney, toMinorUnits } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import {
  discountShare,
  goodsTotal,
  listSaved,
  makeBill,
  serviceAmount,
  staffDiscount,
  sumMinor,
  withPriceList,
  type Bill,
  type BillDiscount,
  type BillLineInput,
} from './pos-bill';
import { PosAccessService } from './pos-access.service';
import { PosKitchenService } from './pos-kitchen.service';
import { PosChoicesService, type ChoiceRow } from './pos-choices.service';
import { PosPriceListsService } from './pos-price-lists.service';
import type { PosStepDto, PosStepsDto } from './pos.dto';

type Tab = PostabRow & RowDataPacket;
type Line = PostablineRow & RowDataPacket;
type Payment = PospaymentRow & RowDataPacket;

interface Priced {
  productId: number;
  variantId: number | null;
  customName: string | null;
  name: string;
  variantLabel: string | null;
  unitPrice: string;
  autoDiscountAmount: string | null;
  autoCombinable: boolean | null;
  taxClassId: number | null;
  taxRate: number;
  // What was chosen with it, and how many for each one.
  picks?: { priced: Priced; each: number }[];
}

export interface PersonOnBill {
  id: number;
  name: string;
  phone: string;
}

export interface GuestApply {
  send: boolean;
  // Runs in the same transaction, with the keys of the steps that could not be applied.
  claim: (
    conn: PoolConnection,
    tabId: number,
    refused: ReadonlySet<string>,
  ) => Promise<void>;
}

export const posProblem = (code: string, message: string, extra = {}) =>
  new ConflictException({ statusCode: 409, code, message, ...extra });

// Bills that are still open. The till sends steps, never a whole bill, and every step has
// its own key: applied once, in order, under a lock on the bill. That is what lets two
// people work on one bill without losing or doubling an item.
@Injectable()
export class PosTabsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly products: ProductsService,
    private readonly draftPricing: DraftPricingService,
    private readonly discounts: DiscountsService,
    private readonly customers: CustomersService,
    private readonly choices: PosChoicesService,
    private readonly kitchen: PosKitchenService,
    private readonly priceLists: PosPriceListsService,
    private readonly auditLog: AuditLogService,
  ) {}

  async open(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const tabs = await this.db.query<Tab[]>(
      `SELECT * FROM postab WHERE shopId = ? AND outletId = ? AND status IN ('open', 'closing')
        ORDER BY createdAt, id`,
      [ctx.shopId, outletId],
    );
    return (await this.views(tabs)).map((t) => forRole(ctx, t));
  }

  async view(ctx: TenantContext, key: string) {
    const tab = await this.access.tab(ctx, key);
    return forRole(ctx, (await this.views([tab as Tab]))[0]);
  }

  // Applies what one till did. Steps the server has already seen are skipped; a step it
  // cannot accept is refused on its own and the rest still count.
  // `guest`: the items come from a table's phone or the kiosk.
  async apply(
    ctx: TenantContext,
    key: string,
    dto: PosStepsDto,
    guest?: GuestApply,
  ) {
    const existing = await this.access.findTab(ctx, key);
    const outletId = existing
      ? existing.outletId
      : await this.access.outlet(ctx, dto.outletId);
    if (existing && dto.outletId && dto.outletId !== outletId)
      throw new NotFoundException('Bill not found');
    const refused: { key: string; message: string }[] = [];
    // Prices, customers and limits are read here: inside the lock only `conn` is used.
    const settings = await this.access.settings(ctx.shopId);
    const can = this.access.can(ctx, settings);
    const ready: {
      step: PosStepDto;
      priced?: Priced;
      customer?: PersonOnBill | null;
      // The list to use from now on; NULL is the normal prices.
      list?: { id: number; name: string } | null;
    }[] = [];
    for (const step of dto.steps) {
      try {
        if (step.type === 'add')
          ready.push({
            step,
            priced: await this.price(ctx.shopId, step, can.customItems),
          });
        else if (step.type === 'customer' && !can.customers)
          throw new BadRequestException('Ask the till to add a customer');
        else if (step.type === 'service' && !can.service)
          throw new BadRequestException(
            'Ask a manager to change the service charge',
          );
        else if (step.type === 'customer') {
          const customer = await this.customerFor(ctx.shopId, step);
          ready.push({
            step,
            customer,
            list: customer
              ? await this.priceLists.ofCustomer(ctx.shopId, customer.id)
              : null,
          });
        } else if (step.type === 'prices')
          ready.push({
            step,
            list: await this.priceLists.choose(ctx, step.priceListId ?? null),
          });
        else {
          if (step.type === 'discount' && !can.discount)
            throw new BadRequestException(tooMuch(0));
          if (step.type === 'discount')
            await this.checkDiscount(ctx.shopId, step, can.discountMaxPercent);
          ready.push({ step });
        }
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        refused.push({ key: step.key, message: messageOf(err) });
      }
    }
    const shop = await this.shopTax(ctx.shopId);
    const routes = guest?.send
      ? await this.kitchen.routes(
          ctx.shopId,
          ready.flatMap(({ priced }) =>
            priced
              ? [
                  priced.productId,
                  ...(priced.picks ?? []).map((p) => p.priced.productId),
                ]
              : [],
          ),
        )
      : null;
    let takenOff: string[] = [];
    let toldKitchen: string[] = [];
    const late = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        // Only for a new bill: this insert also locks the gap beside it, so other
        // bills that open at that moment would wait for it.
        if (!existing)
          await conn.query(
            `INSERT INTO postab (shopId, outletId, clientKey, currency, createdByUserId) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE id = id`,
            [ctx.shopId, outletId, key, shop.currency, ctx.userId || null],
          );
        const tab = await this.lock(conn, ctx.shopId, key);
        // A second till that made the same bill at another branch at this very moment.
        if (tab.outletId !== outletId)
          throw new NotFoundException('Bill not found');
        const turnedAway: { key: string; message: string }[] = [];
        takenOff = [];
        toldKitchen = [];
        let changed = false;
        for (const item of ready) {
          const [seen] = await conn.query<RowDataPacket[]>(
            `SELECT 1 FROM posstep WHERE tabId = ? AND stepKey = ?`,
            [tab.id, item.step.key],
          );
          if (seen.length) continue;
          if (tab.status !== 'open' || tab.billJson) {
            turnedAway.push({
              key: item.step.key,
              message:
                tab.status === 'open'
                  ? 'Part of this bill is already paid. Take that payment off first.'
                  : 'This bill is already closed.',
            });
            continue;
          }
          const problem = await this.applyOne(
            conn,
            ctx,
            tab,
            item,
            can,
            takenOff,
          );
          if (problem) {
            turnedAway.push({ key: item.step.key, message: problem });
            continue;
          }
          await conn.query(
            `INSERT INTO posstep (tabId, stepKey, userId) VALUES (?, ?, ?)`,
            [tab.id, item.step.key, ctx.userId || null],
          );
          changed = true;
        }
        if (guest) {
          // Throws when this was handled by somebody else: then nothing above happened.
          await guest.claim(
            conn,
            tab.id,
            new Set([...refused, ...turnedAway].map((r) => r.key)),
          );
          if (routes)
            await this.kitchen.sendIn(
              conn,
              tab,
              routes,
              ctx.userId || null,
              false,
              new Set(dto.steps.flatMap((s) => (s.line ? [s.line] : []))),
            );
        }
        if (changed) {
          toldKitchen = await this.kitchen.trimIn(conn, ctx.shopId, tab.id);
          await conn.query(
            `UPDATE postab SET version = version + 1 WHERE id = ? AND shopId = ?`,
            [tab.id, ctx.shopId],
          );
        }
        return turnedAway;
      }),
    );
    refused.push(...late);
    await this.logSteps(ctx, key, ready, refused);
    if (takenOff.length)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.item_removed',
        entityType: 'pos_bill',
        entityId: await this.idOf(ctx.shopId, key),
        after: { items: takenOff },
      });
    if (toldKitchen.length)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.sent_item_removed',
        entityType: 'pos_bill',
        entityId: await this.idOf(ctx.shopId, key),
        after: { items: toldKitchen },
      });
    return { tab: await this.view(ctx, key), refused };
  }

  private async applyOne(
    conn: PoolConnection,
    ctx: TenantContext,
    tab: Tab,
    item: {
      step: PosStepDto;
      priced?: Priced;
      customer?: PersonOnBill | null;
      list?: { id: number; name: string } | null;
    },
    can: { discountMaxPercent: number | null },
    takenOff: string[],
  ): Promise<string | null> {
    const { step } = item;
    const lines = async () =>
      (
        await conn.query<Line[]>(
          `SELECT * FROM postabline WHERE tabId = ? AND removedAt IS NULL`,
          [tab.id],
        )
      )[0];
    if (step.type === 'add') {
      // The same line sent under another step: it is on the bill already, or was
      // taken off since. The bill is locked, so looking first is enough. (An
      // affected-rows count cannot tell: the pool counts rows found.)
      const [[known]] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM postabline WHERE tabId = ? AND clientKey = ?`,
        [tab.id, step.line!],
      );
      if (known) return null;
      const p = item.priced!;
      const quantity = step.quantity ?? 1;
      const now = await lines();
      const picks = p.picks ?? [];
      const units = quantity * (1 + picks.reduce((n, x) => n + x.each, 0));
      if (now.length + picks.length >= MAX_ORDER_LINES)
        return `A bill can have ${MAX_ORDER_LINES} lines`;
      if (now.reduce((n, l) => n + l.quantity, units) > MAX_ORDER_UNITS)
        return `A bill can have ${MAX_ORDER_UNITS} items`;
      const [added] = await conn.query<ResultSetHeader>(
        `INSERT INTO postabline (tabId, clientKey, productId, variantId, customName, name, variantLabel, quantity,
                unitPrice, autoDiscountAmount, autoCombinable, taxClassId, taxRate, note, course, createdByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tab.id,
          step.line!,
          p.productId,
          p.variantId,
          p.customName,
          p.name,
          p.variantLabel,
          quantity,
          p.unitPrice,
          p.autoDiscountAmount,
          p.autoCombinable,
          p.taxClassId,
          p.taxRate,
          step.text?.trim() || null,
          step.course ?? null,
          ctx.userId || null,
        ],
      );
      for (const pick of picks)
        await conn.query(
          `INSERT INTO postabline (tabId, clientKey, productId, variantId, customName, name, variantLabel, quantity,
                  unitPrice, autoDiscountAmount, autoCombinable, taxClassId, taxRate, course, parentId, perParent, createdByUserId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
          [
            tab.id,
            randomUUID(),
            pick.priced.productId,
            pick.priced.variantId,
            pick.priced.customName,
            pick.priced.name,
            pick.priced.variantLabel,
            quantity * pick.each,
            pick.priced.unitPrice,
            pick.priced.taxClassId,
            pick.priced.taxRate,
            step.course ?? null,
            added.insertId,
            pick.each,
            ctx.userId || null,
          ],
        );
    } else if (step.type === 'change') {
      const now = await lines();
      const line = now.find((l) => l.clientKey === step.line);
      // Somebody else took it off meanwhile: nothing left to change.
      if (!line)
        return step.by && step.by > 0
          ? 'That item was taken off the bill'
          : null;
      if (line.parentId !== null) return 'Change the item it belongs to';
      const picks = now.filter((l) => l.parentId === line.id);
      const each = picks.reduce((n, l) => n + (l.perParent ?? 0), 1);
      const quantity = line.quantity + (step.by ?? 0);
      if (quantity > MAX_LINE_QUANTITY)
        return `One line can have ${MAX_LINE_QUANTITY} items`;
      if (
        now.reduce((n, l) => n + l.quantity, (step.by ?? 0) * each) >
        MAX_ORDER_UNITS
      )
        return `A bill can have ${MAX_ORDER_UNITS} items`;
      if (quantity <= 0) {
        await conn.query(
          `UPDATE postabline SET removedAt = NOW(3), removedByUserId = ? WHERE id = ? OR (parentId = ? AND removedAt IS NULL)`,
          [ctx.userId, line.id, line.id],
        );
        takenOff.push(`${line.quantity} x ${line.name}`);
      } else
        await conn.query(
          `UPDATE postabline SET quantity = IF(id = ?, ?, perParent * ?) WHERE id = ? OR (parentId = ? AND removedAt IS NULL)`,
          [line.id, quantity, quantity, line.id, line.id],
        );
    } else if (step.type === 'note') {
      const line = (await lines()).find((l) => l.clientKey === step.line);
      if (line?.sentQuantity)
        await this.kitchen.noteIn(
          conn,
          ctx.shopId,
          line.rootId ?? line.id,
          step.text?.trim() || null,
        );
      await conn.query(
        `UPDATE postabline SET note = ? WHERE tabId = ? AND clientKey = ? AND removedAt IS NULL`,
        [step.text?.trim() || null, tab.id, step.line ?? ''],
      );
    } else if (step.type === 'course') {
      const now = await lines();
      const line = now.find((l) => l.clientKey === step.line);
      if (line) {
        await conn.query(
          `UPDATE postabline SET course = ? WHERE id = ? OR parentId = ?`,
          [step.course ?? null, line.id, line.id],
        );
        await this.kitchen.courseIn(
          conn,
          ctx.shopId,
          now
            .filter((l) => l.id === line.id || l.parentId === line.id)
            .map((l) => l.rootId ?? l.id),
          step.course ?? null,
          tab.calledCourse,
        );
      }
    } else if (step.type === 'guests') {
      await conn.query(
        `UPDATE postab SET guests = ? WHERE id = ? AND shopId = ?`,
        [step.guests ?? null, tab.id, ctx.shopId],
      );
    } else if (step.type === 'service') {
      await conn.query(
        `UPDATE postab SET serviceOff = ? WHERE id = ? AND shopId = ?`,
        [step.on === false ? 1 : 0, tab.id, ctx.shopId],
      );
    } else if (step.type === 'label') {
      await conn.query(
        `UPDATE postab SET label = ? WHERE id = ? AND shopId = ?`,
        [step.text?.trim().slice(0, 80) || null, tab.id, ctx.shopId],
      );
    } else if (step.type === 'customer') {
      await conn.query(
        `UPDATE postab SET customerId = ? WHERE id = ? AND shopId = ?`,
        [item.customer?.id ?? null, tab.id, ctx.shopId],
      );
      // Their prices come and go with them, unless somebody chose prices by hand.
      const next = item.list?.id ?? null;
      if (tab.priceListBy !== 'staff' && tab.priceListId !== next)
        await this.setPrices(conn, tab, next, next ? 'customer' : null);
    } else if (step.type === 'prices') {
      await this.setPrices(conn, tab, item.list?.id ?? null, 'staff');
    } else if (step.type === 'discount') {
      const kind = step.discountKind ?? null;
      if (kind === 'fixed' && can.discountMaxPercent !== null) {
        const goods = goodsTotal(await lines());
        if (
          discountShare(step.discountValue ?? 0, goods) >
          can.discountMaxPercent + 1e-9
        )
          return tooMuch(can.discountMaxPercent);
      }
      await conn.query(
        `UPDATE postab SET discountKind = ?, discountValue = ?, discountCode = ?, discountReason = ?,
                discountCapPercent = ?
          WHERE id = ? AND shopId = ?`,
        [
          kind,
          kind && kind !== 'code' ? (step.discountValue ?? 0) : null,
          kind === 'code' ? step.discountCode!.trim() : null,
          kind && kind !== 'code' ? step.text!.trim() : null,
          kind && kind !== 'code' ? can.discountMaxPercent : null,
          tab.id,
          ctx.shopId,
        ],
      );
    }
    return null;
  }

  private async setPrices(
    conn: PoolConnection,
    tab: Tab,
    id: number | null,
    by: 'customer' | 'staff' | null,
  ) {
    await conn.query(
      `UPDATE postab SET priceListId = ?, priceListBy = ? WHERE id = ? AND shopId = ?`,
      [id, by, tab.id, tab.shopId],
    );
    tab.priceListId = id;
    tab.priceListBy = by;
  }

  private async price(
    shopId: number,
    step: PosStepDto,
    customItems: boolean,
  ): Promise<Priced> {
    if (!step.line) throw new BadRequestException('line is required');
    const customName = step.customName?.trim() || null;
    let productId = step.productId;
    if (customName) {
      if (productId !== undefined)
        throw new BadRequestException('Choose a product or type a name');
      if (step.customPrice === undefined)
        throw new BadRequestException('Enter a price');
      if (!customItems)
        throw new BadRequestException(
          'Ask a manager to add an item that is not in the list',
        );
      productId = await this.draftPricing.ensureCarrier(shopId, true);
    }
    if (productId === undefined)
      throw new BadRequestException('Choose a product');
    const [r] = await this.products.resolveOrderItems(shopId, [
      {
        productId,
        variantId: step.variantId,
        quantity: step.quantity ?? 1,
        priceOverride: customName ? step.customPrice : undefined,
      },
    ]);
    if (
      !customName &&
      (r.product.status !== 'Available' ||
        r.product.isGiftCard ||
        r.product.systemRole)
    )
      throw new BadRequestException(
        `${r.product.name as string} cannot be sold here`,
      );
    const picks = customName
      ? []
      : await this.choices.answer(shopId, productId, step.picks ?? []);
    return {
      picks: await Promise.all(
        picks.map(async ({ choice, quantity }) => ({
          each: quantity,
          priced: await this.pricePick(shopId, choice),
        })),
      ),
      productId,
      variantId: (r.variant?.id as number | undefined) ?? null,
      customName,
      name: customName ?? (r.product.name as string),
      variantLabel: r.variantLabel,
      unitPrice: r.price,
      autoDiscountAmount: r.autoDiscountAmount,
      autoCombinable: r.autoCombinable,
      taxClassId: r.taxClassId,
      taxRate: r.taxRate,
    };
  }

  // Something chosen with a product: its own stock and tax, at the price of the choice.
  private async pricePick(shopId: number, c: ChoiceRow): Promise<Priced> {
    const productId =
      c.productId ?? (await this.draftPricing.ensureCarrier(shopId, true));
    const [r] = await this.products.resolveOrderItems(shopId, [
      {
        productId,
        variantId: c.variantId ?? undefined,
        quantity: 1,
        priceOverride: Number(c.extraPrice),
      },
    ]);
    if (c.productId && r.product.status !== 'Available')
      throw new BadRequestException(
        `${r.product.name as string} cannot be sold now. Choose something else.`,
      );
    return {
      productId,
      variantId: c.variantId,
      customName: c.productId ? null : c.name,
      name: c.productId ? (r.product.name as string) : c.name!,
      variantLabel: r.variantLabel,
      unitPrice: r.price,
      autoDiscountAmount: null,
      autoCombinable: null,
      taxClassId: r.taxClassId,
      taxRate: r.taxRate,
    };
  }

  private async customerFor(
    shopId: number,
    step: PosStepDto,
  ): Promise<PersonOnBill | null> {
    if (step.customerId !== undefined) {
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT id, name, phone FROM customer WHERE id = ? AND shopId = ?`,
        [step.customerId, shopId],
      );
      if (!rows[0]) throw new NotFoundException('Customer not found');
      return rows[0] as unknown as PersonOnBill;
    }
    const name = step.customerName?.trim();
    const phone = step.customerPhone?.trim();
    if (!name && !phone) return null;
    if (!name || !phone)
      throw new BadRequestException('Enter a name and a phone number');
    return this.customers.findOrCreateForOrder(shopId, { name, phone });
  }

  private async checkDiscount(
    shopId: number,
    step: PosStepDto,
    maxPercent: number | null,
  ) {
    const kind = step.discountKind;
    if (!kind) return;
    if (kind === 'code') {
      if (!step.discountCode?.trim())
        throw new BadRequestException('Enter the code');
      if (!(await this.discounts.resolveByCode(shopId, step.discountCode)))
        throw new BadRequestException('This code does not exist');
      return;
    }
    if (!step.discountValue)
      throw new BadRequestException('Enter the discount');
    if (kind === 'percent' && step.discountValue > 100)
      throw new BadRequestException(
        'A discount cannot be more than 100 percent',
      );
    if (!step.text?.trim())
      throw new BadRequestException('Give a reason for the discount');
    if (
      maxPercent !== null &&
      (maxPercent === 0 ||
        (kind === 'percent' && step.discountValue > maxPercent))
    )
      throw new BadRequestException(tooMuch(maxPercent));
  }

  private async logSteps(
    ctx: TenantContext,
    key: string,
    ready: { step: PosStepDto; list?: { name: string } | null }[],
    refused: { key: string }[],
  ) {
    const not = new Set(refused.map((r) => r.key));
    for (const { step, list } of ready) {
      if (not.has(step.key)) continue;
      if (step.type === 'prices' || (step.type === 'customer' && list))
        await this.auditLog.logCtx(ctx, {
          action: 'pos.prices_chosen',
          entityType: 'pos_bill',
          entityId: await this.idOf(ctx.shopId, key),
          after: {
            prices: list?.name ?? 'Normal prices',
            withCustomer: step.type === 'customer',
          },
        });
      if (step.type === 'discount')
        await this.auditLog.logCtx(ctx, {
          action: step.discountKind
            ? 'pos.discount_given'
            : 'pos.discount_removed',
          entityType: 'pos_bill',
          entityId: await this.idOf(ctx.shopId, key),
          after: step.discountKind
            ? {
                kind: step.discountKind,
                value: step.discountValue ?? null,
                code: step.discountCode ?? null,
                reason: step.text ?? null,
              }
            : undefined,
        });
      if (step.type === 'service')
        await this.auditLog.logCtx(ctx, {
          action: 'pos.service_changed',
          entityType: 'pos_bill',
          entityId: await this.idOf(ctx.shopId, key),
          after: { charged: step.on !== false },
        });
    }
  }

  private async idOf(shopId: number, key: string): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM postab WHERE shopId = ? AND clientKey = ?`,
      [shopId, key],
    );
    return rows[0].id as number;
  }

  // Throws a bill away. Only while nothing is paid on it.
  async cancel(ctx: TenantContext, key: string, reason?: string) {
    const tab = await this.access.tab(ctx, key);
    const before = (await this.views([tab as Tab]))[0];
    const done = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const locked = await this.lock(conn, ctx.shopId, key);
        if (locked.status === 'cancelled') return false;
        if (locked.status !== 'open')
          throw posProblem('pos_closed', 'This bill is already closed.');
        if (locked.billJson)
          throw posProblem(
            'pos_part_paid',
            'Part of this bill is already paid. Take that payment off first.',
          );
        await conn.query(
          `UPDATE postab SET status = 'cancelled', closedAt = NOW(3), closedByUserId = ?, cancelReason = ?, version = version + 1
          WHERE id = ? AND shopId = ? AND status = 'open'`,
          [ctx.userId, reason?.trim() || null, locked.id, ctx.shopId],
        );
        await this.kitchen.trimIn(conn, ctx.shopId, locked.id, true);
        return true;
      }),
    );
    if (done && before.lines.length)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.bill_cancelled',
        entityType: 'pos_bill',
        entityId: tab.id,
        after: {
          total: before.total,
          currency: before.currency,
          items: before.lines.map((l) => `${l.quantity} x ${l.name}`),
          reason: reason?.trim() || null,
        },
      });
    return this.view(ctx, key);
  }

  // Everything on the bill that the kitchen does not know yet.
  async send(ctx: TenantContext, key: string) {
    const tab = await this.access.tab(ctx, key);
    const lines = (await this.linesOf([tab.id])).get(tab.id)!;
    const routes = await this.kitchen.routes(
      ctx.shopId,
      lines.map((l) => l.productId),
    );
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const locked = await this.lock(conn, ctx.shopId, key);
        if (locked.status === 'cancelled')
          throw posProblem('pos_closed', 'This bill is already closed.');
        await this.kitchen.sendIn(conn, locked, routes, ctx.userId);
        await conn.query(
          `UPDATE postab SET version = version + 1 WHERE id = ? AND shopId = ?`,
          [locked.id, ctx.shopId],
        );
      }),
    );
    return this.view(ctx, key);
  }

  // "Mains now": the kitchen starts what was waiting.
  async callCourse(ctx: TenantContext, key: string, course: number) {
    await this.access.tab(ctx, key);
    await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const locked = await this.lock(conn, ctx.shopId, key);
        await this.kitchen.callIn(conn, locked, course);
        await conn.query(
          `UPDATE postab SET version = version + 1 WHERE id = ? AND shopId = ?`,
          [locked.id, ctx.shopId],
        );
      }),
    );
    return this.view(ctx, key);
  }

  // ------------------------------------------------------------ shared pieces

  async lock(conn: PoolConnection, shopId: number, key: string): Promise<Tab> {
    const [rows] = await conn.query<Tab[]>(
      `SELECT * FROM postab WHERE shopId = ? AND clientKey = ? FOR UPDATE`,
      [shopId, key],
    );
    if (!rows[0]) throw new NotFoundException('Bill not found');
    return rows[0];
  }

  async shopTax(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.currency, s.taxInclusive, COALESCE(p.serviceChargePercent, 0) AS service
         FROM shop s LEFT JOIN possetting p ON p.shopId = s.id WHERE s.id = ?`,
      [shopId],
    );
    return {
      currency: rows[0].currency as string,
      taxInclusive: Boolean(rows[0].taxInclusive),
      service: Number(rows[0].service),
    };
  }

  // The bill as it stands: the locked copy once a payment was taken, else added up now.
  async bill(tab: PostabRow, plain: BillLineInput[]): Promise<Bill> {
    if (tab.billJson)
      return (
        typeof tab.billJson === 'string'
          ? JSON.parse(tab.billJson)
          : tab.billJson
      ) as Bill;
    const shop = await this.shopTax(tab.shopId);
    const settings = {
      currency: tab.currency,
      taxInclusive: shop.taxInclusive,
    };
    const list = tab.priceListId
      ? await this.priceLists.pricesFor(
          tab.shopId,
          tab.priceListId,
          plain.map((l) => l.productId),
        )
      : null;
    const lines = list ? withPriceList(plain, list, tab.currency) : plain;
    const priceList = list && {
      id: list.id,
      name: list.name,
      saved: String(listSaved(plain, lines, tab.currency)),
    };
    const discount = await this.discountOn(tab, lines);
    const percent = tab.atTable && !tab.serviceOff ? shop.service : 0;
    const amount = serviceAmount(
      percent,
      goodsTotal(lines),
      Number(discount?.amount ?? 0),
      tab.currency,
    );
    if (!amount) return { ...makeBill(lines, settings, discount), priceList };
    // Its own line on the order, on the shop's normal tax, so every report adds up.
    const productId = await this.draftPricing.ensureCarrier(tab.shopId, true);
    const [r] = await this.products.resolveOrderItems(tab.shopId, [
      { productId, quantity: 1, priceOverride: amount },
    ]);
    const name = `Service charge ${percent}%`;
    const bill = makeBill(lines, settings, discount, {
      percent,
      line: {
        id: 0,
        productId,
        variantId: null,
        customName: name,
        name,
        variantLabel: null,
        quantity: 1,
        unitPrice: r.price,
        autoDiscountAmount: null,
        autoCombinable: null,
        taxClassId: r.taxClassId,
        taxRate: r.taxRate,
        note: null,
      },
    });
    return { ...bill, priceList };
  }

  private async discountOn(
    tab: PostabRow,
    lines: BillLineInput[],
  ): Promise<BillDiscount | null> {
    if (!tab.discountKind) return null;
    const goods = goodsTotal(lines);
    if (tab.discountKind !== 'code') {
      const kind = tab.discountKind as 'percent' | 'fixed';
      const given = staffDiscount(
        kind,
        Number(tab.discountValue),
        goods,
        tab.currency,
      );
      const most =
        tab.discountCapPercent === null
          ? given
          : staffDiscount(
              'percent',
              Number(tab.discountCapPercent),
              goods,
              tab.currency,
            );
      return {
        kind,
        value: String(Number(tab.discountValue)),
        amount: String(Math.min(given, most)),
        code: null,
        discountId: null,
        reason: tab.discountReason,
        problem: null,
      };
    }
    const none = {
      kind: 'code' as const,
      value: null,
      amount: '0',
      code: tab.discountCode,
      discountId: null,
      reason: null,
    };
    const found = await this.discounts.resolveByCode(
      tab.shopId,
      tab.discountCode!,
    );
    if (!lines.length) return { ...none, problem: null };
    const result = await this.discounts.evaluate(found, {
      lines: await this.discounts.buildLines(
        tab.shopId,
        lines.map((l) => ({
          productId: l.productId,
          price: l.unitPrice,
          quantity: l.quantity,
          autoCombinable: l.autoCombinable,
        })),
      ),
      customerId: tab.customerId ?? undefined,
      currency: tab.currency,
    });
    if (!result.valid || !found)
      return {
        ...none,
        problem: result.message ?? 'This code cannot be used here',
      };
    return {
      ...none,
      discountId: found.id,
      code: result.code ?? tab.discountCode,
      amount: String(roundMoney(result.discountAmount ?? 0, tab.currency)),
      problem: null,
    };
  }

  async linesOf(tabIds: number[]): Promise<Map<number, Line[]>> {
    const rows = tabIds.length
      ? await this.db.query<Line[]>(
          `SELECT * FROM postabline WHERE tabId IN (${tabIds.map(() => '?').join(', ')}) AND removedAt IS NULL ORDER BY id`,
          tabIds,
        )
      : [];
    const by = new Map<number, Line[]>(tabIds.map((id) => [id, []]));
    rows.forEach((r) => by.get(r.tabId)!.push(r));
    return by;
  }

  async views(tabs: Tab[]) {
    const ids = tabs.map((t) => t.id);
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(', ');
    const [lines, payments, people, orders, tables] = await Promise.all([
      this.linesOf(ids),
      this.db.query<(Payment & { by: string | null })[]>(
        `SELECT p.*, u.name AS \`by\` FROM pospayment p LEFT JOIN user u ON u.id = p.userId
          WHERE p.tabId IN (${marks}) AND p.removedAt IS NULL ORDER BY p.id`,
        ids,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT t.id AS tabId, c.id, c.name, c.phone, u.name AS staff FROM postab t
           LEFT JOIN customer c ON c.id = t.customerId AND c.shopId = t.shopId
           LEFT JOIN user u ON u.id = t.createdByUserId
          WHERE t.id IN (${marks})`,
        ids,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, shopOrderNumber, posTabId FROM \`order\` WHERE posTabId IN (${marks}) AND awaitingPayment = 0`,
        ids,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT x.tabId, t.id, t.name FROM postabtable x JOIN postable t ON t.id = x.tableId
          WHERE x.tabId IN (${marks}) ORDER BY t.id`,
        ids,
      ),
    ]);
    const cooked = await this.kitchen.progress(
      tabs[0].shopId,
      [...lines.values()]
        .flat()
        .filter((l) => l.sentQuantity > 0)
        .map((l) => l.rootId ?? l.id),
    );
    const out: PosTabView[] = [];
    for (const tab of tabs) {
      const own = lines.get(tab.id)!;
      const bill = await this.bill(tab, own.map(toBillLine));
      const taken = payments.filter(
        (p) => p.tabId === tab.id && p.kind === 'payment',
      );
      const paid = sumMinor(
        taken.map((p) => p.amount),
        tab.currency,
      );
      const total = toMinorUnits(Number(bill.total), tab.currency);
      const back = (minor: number) =>
        String(roundMoney(minor / minorFactor(tab.currency), tab.currency));
      const person = people.find((p) => p.tabId === tab.id)!;
      const order = orders.find((o) => o.posTabId === tab.id);
      const billed = new Map(bill.lines.map((l) => [l.id, l]));
      out.push({
        key: tab.clientKey,
        outletId: tab.outletId,
        status: tab.status,
        label: tab.label,
        version: tab.version,
        currency: tab.currency,
        customer: person.id
          ? {
              id: person.id as number,
              name: person.name as string,
              phone: person.phone as string,
            }
          : null,
        staff: (person.staff as string | null) ?? null,
        tables: tables
          .filter((t) => t.tabId === tab.id)
          .map((t) => ({ id: t.id as number, name: t.name as string })),
        atTable: Boolean(tab.atTable),
        guests: tab.guests,
        serviceOff: Boolean(tab.serviceOff),
        createdAt: tab.createdAt,
        updatedAt: tab.updatedAt,
        lines: own.map((l) => ({
          key: l.clientKey,
          productId: l.productId,
          variantId: l.variantId,
          custom: l.customName !== null,
          name: l.name,
          variantLabel: l.variantLabel,
          quantity: l.quantity,
          unitPrice: String(Number(billed.get(l.id)?.unitPrice ?? l.unitPrice)),
          // What it costs everybody: today, and without a sale. For a till that shows
          // the prices of another list before the server has answered.
          today: String(Number(l.unitPrice)),
          full: String(
            roundMoney(
              Number(l.unitPrice) + Number(l.autoDiscountAmount ?? 0),
              tab.currency,
            ),
          ),
          wasPrice:
            billed.get(l.id)?.listFrom ??
            (l.autoDiscountAmount === null
              ? null
              : String(
                  roundMoney(
                    Number(l.unitPrice) + Number(l.autoDiscountAmount),
                    tab.currency,
                  ),
                )),
          lineTotal: billed.get(l.id)?.lineTotal ?? '0',
          note: l.note,
          course: l.course,
          parent: own.find((p) => p.id === l.parentId)?.clientKey ?? null,
          sent: l.sentQuantity,
          ready: Math.min(
            l.sentQuantity,
            cooked.get(l.rootId ?? l.id)?.ready ?? 0,
          ),
          served: Math.min(
            l.sentQuantity,
            cooked.get(l.rootId ?? l.id)?.served ?? 0,
          ),
          later: cooked.get(l.rootId ?? l.id)?.later ?? false,
        })),
        subtotal: bill.subtotal,
        priceList: bill.priceList ?? null,
        service: bill.service ?? null,
        discount: bill.discount,
        tax: bill.tax,
        taxInclusive: bill.taxInclusive,
        total: bill.total,
        paid: back(paid),
        due: back(Math.max(0, total - paid)),
        payments: taken.map((p) => ({
          key: p.clientKey,
          method: p.method,
          amount: String(Number(p.amount)),
          tendered: p.tendered === null ? null : String(Number(p.tendered)),
          change: p.changeGiven === null ? null : String(Number(p.changeGiven)),
          rounding:
            p.roundingAmount === null ? null : String(Number(p.roundingAmount)),
          reference: p.reference,
          by: p.by,
          at: p.createdAt,
        })),
        order: order
          ? {
              id: order.id as number,
              number: order.shopOrderNumber as number,
            }
          : null,
      });
    }
    return out;
  }
}

export interface PosTabView {
  key: string;
  outletId: number;
  status: string;
  label: string | null;
  version: number;
  currency: string;
  customer: PersonOnBill | null;
  staff: string | null;
  tables: { id: number; name: string }[];
  atTable: boolean;
  guests: number | null;
  serviceOff: boolean;
  createdAt: Date;
  updatedAt: Date;
  lines: {
    key: string;
    productId: number;
    variantId: number | null;
    custom: boolean;
    name: string;
    variantLabel: string | null;
    quantity: number;
    unitPrice: string;
    wasPrice: string | null;
    today: string;
    full: string;
    lineTotal: string;
    note: string | null;
    course: number | null;
    parent: string | null;
    // How many the kitchen knows, has ready, has seen go out.
    sent: number;
    ready: number;
    served: number;
    // Sent, for a course nobody asked for yet.
    later: boolean;
  }[];
  subtotal: string;
  priceList: { id: number; name: string; saved: string } | null;
  service: Bill['service'];
  discount: BillDiscount | null;
  tax: string;
  taxInclusive: boolean;
  total: string;
  paid: string;
  due: string;
  payments: {
    key: string;
    method: string;
    amount: string;
    tendered: string | null;
    change: string | null;
    // What rounding to the smallest coin added to the cash of `amount`.
    rounding: string | null;
    reference: string | null;
    by: string | null;
    at: Date;
  }[];
  order: { id: number; number: number } | null;
}

// A waiter needs to know whose table it is, not how to call them.
const forRole = (ctx: TenantContext, t: PosTabView): PosTabView =>
  ctx.role === 'waiter' && t.customer
    ? { ...t, customer: { ...t.customer, phone: '' } }
    : t;

const minorFactor = (currency: string) => toMinorUnits(1, currency);

const tooMuch = (max: number) =>
  max === 0
    ? 'Ask a manager to give a discount'
    : `You can give up to ${max}%. Ask a manager for more.`;

export function toBillLine(l: PostablineRow): BillLineInput {
  return {
    id: l.id,
    productId: l.productId,
    variantId: l.variantId,
    customName: l.customName,
    name: l.name,
    variantLabel: l.variantLabel,
    quantity: l.quantity,
    unitPrice: String(Number(l.unitPrice)),
    autoDiscountAmount:
      l.autoDiscountAmount === null
        ? null
        : String(Number(l.autoDiscountAmount)),
    autoCombinable:
      l.autoCombinable === null ? null : Boolean(l.autoCombinable),
    taxClassId: l.taxClassId,
    taxRate: Number(l.taxRate),
    note: l.note,
    parentId: l.parentId,
  };
}

export function messageOf(err: HttpException): string {
  const body = err.getResponse();
  const message =
    typeof body === 'string' ? body : (body as { message?: unknown }).message;
  return Array.isArray(message)
    ? String(message[0])
    : typeof message === 'string'
      ? message
      : err.message;
}
