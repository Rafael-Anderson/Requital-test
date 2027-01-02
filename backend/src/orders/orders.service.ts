import { again, noteForBooks } from '../books/book-note';
import {
  attributionAdminView,
  stripAttribution,
} from '../shop-analytics/attribution';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import {
  assertOrderWithinLimits,
  loadStoredOrderSize,
  type OrderSize,
} from '../common/order-limits';
import { DatabaseService } from '../database/database.service';
import { retryOnLockConflict } from '../database/mysql-errors';
import type { QueryParam } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import { trimDecimal } from '../database/decimal.util';
import type { OrderRow, OrderitemRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import { shopOrderNumberLabel, withShopOrderNumber } from './order-number';
import {
  assertPaidOnline,
  NEEDS_PAYMENT,
  ORDER_UNPAID,
  waitsForMoneySql,
} from './unpaid-online';
import type { AllowUnpaidDto } from './dto/allow-unpaid.dto';
import { requestNoonCancel } from '../noon/noon-cancel-queue';
import {
  isImportedOrderChannel,
  isMarketplaceChannel,
  isReservedChannelValue,
  SHOPIFY_ORDER_CHANNEL,
  UDORA_ORDER_CHANNEL,
  NOON_ORDER_CHANNEL,
} from '../channels/marketplace-channels';
import { queueShopifyWriteback } from '../shopify/shopify-writeback-queue';
import {
  loadDeliveryAssignments,
  type DeliveryAssignment,
} from './delivery-assignment';
import {
  loadMarketplaceWaiting,
  pastAcceptBySql,
  type MarketplaceWaiting,
} from './marketplace-waiting';
import {
  markUdoraLinkState,
  queueUdoraWriteback,
  udoraWriteBackOnForOrder,
} from '../udora/udora-writeback-queue';
import { withTrackingToken } from '../common/token-hash';
import { giftColumns } from '../common/order-gift';
import { resolveOrderReceiver } from '../common/order-receiver';
import { CustomersService } from '../customers/customers.service';
import { AffiliateService } from '../affiliate/affiliate.service';
import { ProductsService } from '../products/products.service';
import type { ConsumedRow } from '../products/product-order-items.service';
import { DiscountsService } from '../discounts/discounts.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { BulkUpdateOrderStatusDto } from './dto/bulk-update-order-status.dto';
import { CreateOrderNoteDto } from './dto/create-order-note.dto';
import { AuditLogService } from '../audit-log/audit-log.service';
import { OrderNotificationsService } from './order-notifications.service';
import { createLogger } from '../common/logging/logger';

const logger = createLogger('OrdersService');
import { UpdateDeliveryFeeDto } from './dto/update-delivery-fee.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { UpdateOrderItemsDto } from './dto/update-order-items.dto';
import {
  EDITABLE_ORDER_STATUSES,
  IMMEDIATE_STOCK_RESERVATION_CHANNELS,
  isValidStatusTransition,
  OrderStatus,
} from './constants';
import { releaseDiscountRedemption } from '../discounts/release-redemption';
import { markInvoicesSuperseded } from '../invoices/invoice-superseded';
import { computeOrderTotals } from '../public/order-pricing';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { FulfilmentLimitsService } from '../fulfilment-limits/fulfilment-limits.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { StoreCreditService } from '../store-credit/store-credit.service';
import { RegionsService, attachRegion } from '../regions/regions.service';
import {
  minorUnitFactor,
  roundMoney,
  toMinorUnits,
} from '../common/currency-minor-units';
import { FREEZE_PAID_AMOUNT_SQL } from '../common/paid-amount';
import { decimalToMinor, minorToDecimal } from '../drivers/cash';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { assertNotInvoiced } from '../company-sales/company-order-guard';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { NotifySubscriptionsService } from '../notify-subscriptions/notify-subscriptions.service';
import {
  effectiveOrderSourceSql,
  orderSourceSortSql,
  type OrderSource,
} from './order-sources';

interface AssembledOrderItem extends OrderitemRow {
  product?: { thumbnail: string };
}

interface AssembledOrder extends OrderRow {
  orderitem: AssembledOrderItem[];
  paymenttransaction: RowDataPacket[];
  cashCollectedByName: string | null;
  // Admin custom orders: the staff user who created the draft.
  createdByName?: string | null;
  // Slider rider or in-house driver taking it out (null: neither).
  deliveryAssignment?: DeliveryAssignment | null;
  marketplace?: MarketplaceWaiting | null;
}

export interface AssembledOrderNote {
  id: number;
  orderId: number;
  authorUserId: number;
  note: string;
  createdAt: Date;
  author: { id: number; name: string };
}

interface AssembledOrderDetail extends AssembledOrder {
  externaldelivery: RowDataPacket | null;
  ordernote: AssembledOrderNote[];
  surveyresponse: RowDataPacket | null;
}

// How an admin custom order (a converted draft) is recorded. See
// DraftOrdersService; never accepted from a request body.
export interface DraftConversionOptions {
  draftOrderId: number;
  createdByUserId: number | null;
  adminSource: 'payment_link' | 'cod' | 'marked_paid' | 'company';
  paymentMethod: string | null;
  manualPaymentMethod?: string | null;
  manualPaymentReference?: string | null;
  markPaid?: boolean;
  // A fixed staff discount amount (replaces a discount code).
  manualDiscountAmount?: number;
  // What the buyer of a gift was promised (common/order-gift.ts).
  gift?: { isGift: boolean; giftHidePrices: boolean; giftHideSender: boolean };
  // Per line, the custom item's own name (undefined = the product's name).
  lineNames?: (string | undefined)[];
  // Card link: the order is announced after its payment session exists.
  deferNotifications?: boolean;
  // Card link: the order-level link token the existing pay path charges.
  paymentLinkToken?: string;
  paymentLinkExpiresAt?: Date;
  // An order of a company: written in the same transaction as the order itself.
  after?: (conn: PoolConnection, orderId: number) => Promise<void>;
}

// A till bill that has been paid in full (pos/pos-payments.service.ts). Its lines,
// prices, tax and discount were fixed when the first payment was taken, so nothing is
// priced again here: the order must come to exactly what was paid.
export interface PosSaleOptions {
  tabId: number;
  createdByUserId: number | null;
  manualPaymentMethod: string;
  currency: string;
  taxInclusive: boolean;
  total: string;
  customer: { id: number; name: string; phone: string } | null;
  discount: { id: number | null; code: string | null; amount: number } | null;
  lines: {
    name: string;
    unitPrice: string;
    autoDiscountAmount: string | null;
    taxClassId: number | null;
    taxRate: number;
    note: string | null;
  }[];
  // Inside the order's transaction: lock the bill and check it is still waiting, then
  // tie it to its order.
  before: (conn: PoolConnection) => Promise<void>;
  after: (conn: PoolConnection, orderId: number) => Promise<void>;
}

// The JSON object the order loaders select as udoraShopJson (mysql2 returns a
// JSON value already parsed; a string is parsed defensively).
function udoraShopOf(
  order: object,
): { udoraShopId: number; name: string; managedInUdora: boolean } | null {
  const raw = (order as { udoraShopJson?: unknown }).udoraShopJson;
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as {
    udoraShopId?: unknown;
    name?: unknown;
    managedInUdora?: unknown;
  };
  return typeof o.udoraShopId === 'number' && typeof o.name === 'string'
    ? {
        udoraShopId: o.udoraShopId,
        name: o.name,
        // Write-back off (or the shop unlinked): accepted in Udora, not here.
        managedInUdora: o.managedInUdora !== false && o.managedInUdora !== 0,
      }
    : null;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly customersService: CustomersService,
    private readonly affiliateService: AffiliateService,
    private readonly productsService: ProductsService,
    private readonly discountsService: DiscountsService,
    private readonly auditLogService: AuditLogService,
    private readonly orderNotificationsService: OrderNotificationsService,
    private readonly branchRolesService: BranchRolesService,
    private readonly notifySubscriptionsService: NotifySubscriptionsService,
    private readonly currencyRatesService: CurrencyRatesService,
    private readonly regionsService: RegionsService,
    private readonly storeCreditService: StoreCreditService,
    private readonly giftCardsService: GiftCardsService,
    private readonly loyaltyService: LoyaltyService,
    private readonly fulfilmentLimits: FulfilmentLimitsService,
  ) {}

  async findAll(ctx: TenantContext, query: ListOrdersQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const searchTerm = query.search?.trim();
    const searchAsId =
      searchTerm && /^\d+$/.test(searchTerm) ? Number(searchTerm) : undefined;
    const outletId = resolveOutletFilter(ctx, query.outletId);
    if (outletId !== undefined) {
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'orders.view',
      );
    }

    // An online order nobody has paid for yet is not an order: it lives in Abandoned carts.
    const conditions = ['o.shopId = ?', 'o.awaitingPayment = 0'];
    const params: QueryParam[] = [ctx.shopId];
    if (outletId !== undefined) {
      conditions.push('o.outletId = ?');
      params.push(outletId);
    }
    if (query.statuses?.length) {
      conditions.push(
        `o.status IN (${query.statuses.map(() => '?').join(', ')})`,
      );
      params.push(...query.statuses);
    } else if (query.status) {
      conditions.push('o.status = ?');
      params.push(query.status);
    }
    if (query.acceptable) {
      conditions.push(`NOT ${pastAcceptBySql('o')}`);
      params.push(new Date());
    }
    if (query.dateFrom) {
      conditions.push('o.createdAt >= ?');
      params.push(new Date(query.dateFrom));
    }
    if (query.dateTo) {
      conditions.push('o.createdAt <= ?');
      params.push(new Date(query.dateTo));
    }
    if (query.deliveredSince) {
      // An order keeps no delivered time of its own: the audit row of the change is it.
      conditions.push(
        `o.status = 'delivered' AND o.id IN (
           SELECT a.entityId FROM auditlog a
            WHERE a.shopId = ? AND a.createdAt >= ? AND a.entityType = 'order'
              AND a.action = 'order.status_changed' AND a.after->>'$.status' = 'delivered')`,
      );
      params.push(ctx.shopId, new Date(query.deliveredSince));
    }
    if (searchTerm) {
      // The receiver (the person who gets the order) is searchable like the customer.
      const orParts = [
        'o.customerName LIKE ?',
        'o.customerPhone LIKE ?',
        'o.receiverName LIKE ?',
        'o.receiverPhone LIKE ?',
      ];
      const orParams: QueryParam[] = [
        `%${searchTerm}%`,
        `%${searchTerm}%`,
        `%${searchTerm}%`,
        `%${searchTerm}%`,
      ];
      if (searchAsId !== undefined) {
        orParts.push('o.shopOrderNumber = ?');
        orParams.push(searchAsId);
      }
      conditions.push(`(${orParts.join(' OR ')})`);
      params.push(...orParams);
    }
    if (query.udoraShops?.length) {
      // Numeric Udora shop ids only (validated by the DTO), bound as parameters.
      conditions.push(
        `EXISTS (SELECT 1 FROM udoraorderinfo ui WHERE ui.orderId = o.id AND ui.shopId = o.shopId
                    AND ui.udoraShopId IN (${query.udoraShops.map(() => '?').join(', ')}))`,
      );
      params.push(...query.udoraShops);
    }
    if (query.sources?.length) {
      // Registry keys only (validated by the DTO) and bound as parameters.
      conditions.push(
        `${effectiveOrderSourceSql('o')} IN (${query.sources.map(() => '?').join(', ')})`,
      );
      params.push(...query.sources);
    }
    const where = conditions.join(' AND ');
    const orderBy =
      query.sort === 'source' ? orderSourceSortSql('o') : 'o.createdAt DESC';

    const [idRows, totalRows] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT o.id FROM \`order\` o WHERE ${where}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM \`order\` o WHERE ${where}`,
        params,
      ),
    ]);
    const ids = idRows.map((r) => r.id as number);
    const orders = await this.loadOrdersWithRelations(ids);
    await this.attachThumbnails(ctx.shopId, orders);

    return {
      data: ids.map((id) => this.toResponse(orders.get(id)!)),
      page,
      pageSize,
      total: Number(totalRows[0].c),
      ...(query.acceptable && {
        justPaid: await this.justPaid(ctx.shopId, outletId),
      }),
    };
  }

  // Online orders that came in by being paid. They are confirmed at once, so the list of
  // orders waiting to be accepted never shows them, but staff still have to hear them.
  private async justPaid(shopId: number, outletId: number | undefined) {
    return this.db.query<RowDataPacket[]>(
      `SELECT id, shopOrderNumber, customerName FROM \`order\`
        WHERE shopId = ? AND onlinePaidAt > NOW(3) - INTERVAL 10 MINUTE
          AND awaitingPayment = 0 AND status = 'confirmed'${outletId === undefined ? '' : ' AND outletId = ?'}
        ORDER BY id DESC LIMIT 50`,
      outletId === undefined ? [shopId] : [shopId, outletId],
    );
  }

  // The single shared "load + tenant/outlet scope check" every read and
  // write endpoint below goes through — orders.view is checked here, once,
  // for every caller. Uses the fetched order's own outletId, not the
  // pre-fetch filter variable: for an admin, the filter is undefined (no
  // WHERE clause restriction), but the order itself always belongs to one
  // real outlet, and a restrictive override at that specific outlet must
  // still apply. Write endpoints (updateStatus, cancel, etc.) additionally
  // check 'orders.manage' themselves after calling this — a bundle that
  // grants manage without view would still be rejected here first, which
  // is intentional: you can't manage what you can't view.
  async findOne(ctx: TenantContext, id: number) {
    const outletId = resolveOutletFilter(ctx);
    const conditions = ['id = ?', 'shopId = ?', 'awaitingPayment = 0'];
    const params: QueryParam[] = [id, ctx.shopId];
    if (outletId !== undefined) {
      conditions.push('outletId = ?');
      params.push(outletId);
    }
    const ownRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE ${conditions.join(' AND ')}`,
      params,
    );
    if (ownRows.length === 0) {
      throw new NotFoundException(`Order ${id} not found`);
    }
    const orders = await this.loadOrdersWithRelations([id]);
    const order = orders.get(id)!;
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.view',
    );
    return this.toResponse(order);
  }

  // Used by the GET /orders/:id endpoint (order detail modal) — same lookup
  // as findOne but with the richer include plus a computed repeat-customer
  // count, neither of which the internal status/cancel checks need.
  async findOneDetail(ctx: TenantContext, id: number) {
    const order = await this.findOne(ctx, id);
    const details = await this.loadOrderDetailWithRelations(order.id);
    // Repeat-customer count is shop-wide by design — a customer who has
    // ordered from a different branch is still a repeat customer.
    const countRows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM \`order\` WHERE awaitingPayment = 0 AND shopId = ? AND customerPhone = ?`,
      [ctx.shopId, order.customerPhone],
    );
    return {
      ...this.toDetailResponse(details),
      customerOrderCount: Number(countRows[0].c),
    };
  }

  // findOne() below is the same tenant/outlet-scoped existence check every
  // other order mutation goes through — a note can't be added to an order
  // outside this shop (or, for a branch user, outside their own outlet).
  async addNote(ctx: TenantContext, orderId: number, dto: CreateOrderNoteDto) {
    const order = await this.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    const result = await this.db.execute(
      `INSERT INTO ordernote (orderId, authorUserId, note) VALUES (?, ?, ?)`,
      [orderId, ctx.userId, dto.note],
    );
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT on1.*, u.id AS authorId, u.name AS authorName
       FROM ordernote on1 JOIN user u ON u.id = on1.authorUserId
       WHERE on1.id = ?`,
      [result.insertId],
    );
    const row = rows[0];
    return {
      id: row.id as number,
      orderId: row.orderId as number,
      authorUserId: row.authorUserId as number,
      note: row.note as string,
      createdAt: row.createdAt as Date,
      author: { id: row.authorId as number, name: row.authorName as string },
    };
  }

  // True only for an order the marketplace ingestion actually created: it has a
  // channelorder link. The channel string alone is not enough (an order that
  // predates the reserved-name rule could carry one), and a lock on an order
  // with no link would have nothing to point the merchant to.
  private async isChannelLinked(order: {
    id: number;
    shopId: number;
    channel: string | null;
  }): Promise<boolean> {
    if (!isMarketplaceChannel(order.channel)) return false;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM channelorder WHERE orderId = ? AND shopId = ? LIMIT 1`,
      [order.id, order.shopId],
    );
    return rows.length > 0;
  }

  // True only for an order a connected Udora seller account sent (channel
  // 'udora' AND a channelorder link). Its amounts are Udora's, frozen at import.
  private async isUdoraLinked(order: {
    id: number;
    shopId: number;
    channel: string | null;
  }): Promise<boolean> {
    if (order.channel !== UDORA_ORDER_CHANNEL) return false;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM channelorder WHERE orderId = ? AND shopId = ? AND provider = 'udora' LIMIT 1`,
      [order.id, order.shopId],
    );
    return rows.length > 0;
  }

  // Write-back is on for the linked Udora shop THIS order came from (read
  // before a transaction: the cancel needs a refuse reason only when Udora will
  // be told, and a read-only order is never accepted here).
  private async udoraWriteBackOn(
    shopId: number,
    orderId: number,
  ): Promise<boolean> {
    return udoraWriteBackOnForOrder(this.db, shopId, orderId);
  }

  // True only for an order a connected Shopify store delivered (channel 'shopify'
  // AND a channelorder link). Its amounts are Shopify's, frozen at import, so the
  // item and delivery-fee editors refuse it; every status step stays open.
  private async isShopifyLinked(order: {
    id: number;
    shopId: number;
    channel: string | null;
  }): Promise<boolean> {
    if (order.channel !== SHOPIFY_ORDER_CHANNEL) return false;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM channelorder WHERE orderId = ? AND shopId = ? AND provider = 'shopify' LIMIT 1`,
      [order.id, order.shopId],
    );
    return rows.length > 0;
  }

  // reserveStock: off by default (admin-entered orders defer stock
  // decrement to the confirm transition — see adjustStockForOrder below),
  // but draft-order completion needs the same immediate atomic reservation
  // storefront checkout uses (see DraftOrdersService.complete) — same
  // CAS-guarded WHERE clause as PublicService.createOrder, just gated
  // behind this flag so the default admin-entered-order path is unchanged.
  async create(
    ctx: TenantContext,
    dto: CreateOrderDto,
    // sizeBaseline: the size of the draft being converted, so a legacy draft
    // that predates the order limits can still be completed as it stands.
    options: {
      reserveStock?: boolean;
      sizeBaseline?: OrderSize;
      // An admin custom order (draft orders). Everything here is optional and
      // only ever set by DraftOrdersService; a plain POST /orders never sets it.
      draft?: DraftConversionOptions;
      // A sale at the till. Only ever set by PosPaymentsService.
      pos?: PosSaleOptions;
    } = {},
  ) {
    const draft = options.draft;
    const pos = options.pos;
    if (draft?.manualDiscountAmount !== undefined && dto.discountCode) {
      throw new BadRequestException(
        'Use either a discount code or a manual discount, not both',
      );
    }
    // A separate receiver: both or neither (400 otherwise); NULL/NULL = the customer.
    const receiver = resolveOrderReceiver(dto);
    // Branch users are always pinned to their own outlet — any outletId in
    // the request body is ignored, not just validated, so a branch account
    // can never place an order against a different branch by spoofing this
    // field. Admins aren't scoped to one outlet, so they must pick one.
    const outletId = isOutletPinned(ctx) ? ctx.outletId! : dto.outletId;
    if (outletId === undefined) {
      throw new BadRequestException('outletId is required');
    }
    // A marketplace or Shopify channel is written by its ingestion path only:
    // it switches stock holding, blocks payment links and messaging and locks
    // editing, so a hand-typed value would corrupt all four.
    if (isReservedChannelValue(dto.channel)) {
      throw new BadRequestException(
        'That channel name is reserved for orders from connected channels',
      );
    }
    const outletRows = await this.db.query<RowDataPacket[]>(
      `SELECT id, regionId FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, ctx.shopId],
    );
    if (outletRows.length === 0) {
      throw new BadRequestException('outletId is invalid for this shop');
    }
    // The till checked its own permission before it took the money.
    if (!pos)
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'orders.manage',
      );
    // Required. The region's validity is a
    // function of this shop's country, so it is checked here, not in the DTO.
    // A sale at the till, or a company order that is picked up, happens where the outlet
    // is, if that is known.
    const atOutlet =
      pos || (draft?.adminSource === 'company' && dto.orderType === 'pickup');
    const region = atOutlet
      ? { regionId: (outletRows[0].regionId as number | null) ?? null }
      : await this.regionsService.resolveForShop(ctx.shopId, dto, {
          required: true,
        });

    const resolvedItems = await this.productsService.resolveOrderItems(
      ctx.shopId,
      dto.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        variantId: item.variantId,
        priceOverride: item.priceOverride,
      })),
    );
    if (!pos) assertOrderWithinLimits(resolvedItems, options.sizeBaseline);

    const itemsData = resolvedItems.map(
      (
        {
          product,
          variant,
          quantity,
          price,
          autoDiscountAmount,
          unitCost,
          variantLabel,
          taxClassId,
          taxRate,
        },
        index,
      ) => {
        return {
          productId: product.id as number,
          // A custom line (draft orders) carries its own name; its product is
          // only the shop's system carrier.
          productName: draft?.lineNames?.[index] ?? (product.name as string),
          variantId: variant?.id ?? null,
          variantLabel: variantLabel ?? null,
          quantity,
          priceAtPurchase: price,
          autoDiscountAmount,
          unitCost,
          taxClassId,
          taxRate,
          note: null as string | null,
          // Filled once computeOrderTotals has apportioned the order-level
          // discount across the lines.
          taxAmount: null as string | null,
        };
      },
    );
    pos?.lines.forEach((line, i) => {
      Object.assign(itemsData[i], {
        productName: line.name,
        priceAtPurchase: line.unitPrice,
        autoDiscountAmount: line.autoDiscountAmount,
        taxClassId: line.taxClassId,
        taxRate: line.taxRate,
        note: line.note,
      });
    });

    // One read for both the default delivery fee and the tax settings. Tax is
    // now always needed (see the computeOrderTotals call below), so this is no
    // longer worth doing conditionally inside the `else` branch.
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT defaultDeliveryFee, taxRate, taxInclusive, taxOnDelivery, currency
         FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const shopSettings = pos
      ? {
          ...shopRows[0],
          currency: pos.currency,
          taxInclusive: pos.taxInclusive,
        }
      : shopRows[0];

    // A caller-supplied fee (e.g. 0 for pickup) wins outright; otherwise
    // resolve and snapshot the shop's current default at creation time, same
    // principle as priceAtPurchase on order items — a later change to the
    // shop default must never retroactively change this order's total.
    // Not `const` — the free-shipping branch of a discount code below zeroes it.
    let deliveryFee: number =
      dto.deliveryFee !== undefined
        ? dto.deliveryFee
        : Number(shopSettings?.defaultDeliveryFee ?? 0);

    // Resolved (not yet claimed — see redeem() inside the transaction below)
    // before the customer lookup, same "cheap read before the expensive/
    // stateful part" ordering as affiliate attribution.
    let discount: {
      id: number;
      usageLimit: number | null;
      usageLimitPerCustomer: number | null;
    } | null = null;
    let discountAmount = 0;
    let discountCodeSnapshot: string | undefined;
    if (pos) {
      discountAmount = pos.discount?.amount ?? 0;
      discountCodeSnapshot = pos.discount?.code ?? undefined;
    } else if (draft?.manualDiscountAmount !== undefined) {
      // A staff discount on a custom order: a fixed amount (a percent is turned
      // into an amount by the draft pricer, on the same lines), capped at the
      // goods subtotal. It goes through computeOrderTotals below exactly like a
      // code's amount, so the tax treatment is identical.
      const goods = itemsData.reduce(
        (sum, d) => sum + Number(d.priceAtPurchase) * d.quantity,
        0,
      );
      discountAmount = Math.max(0, Math.min(draft.manualDiscountAmount, goods));
    } else if (dto.discountCode) {
      const resolved = await this.discountsService.resolveByCode(
        ctx.shopId,
        dto.discountCode,
      );
      const evaluated = await this.discountsService.evaluate(resolved, {
        lines: await this.discountsService.buildLines(
          ctx.shopId,
          itemsData.map((d, i) => ({
            productId: d.productId,
            price: d.priceAtPurchase,
            quantity: d.quantity,
            autoCombinable: resolvedItems[i].autoCombinable,
          })),
        ),
        currency: shopSettings?.currency as string | undefined,
      });
      if (!evaluated.valid) {
        throw new BadRequestException(
          evaluated.message ?? 'This discount code cannot be applied',
        );
      }
      discount = resolved!;
      discountAmount = evaluated.discountAmount ?? 0;
      discountCodeSnapshot = evaluated.code;
      if (evaluated.freeShipping) {
        deliveryFee = 0;
      }
    }

    // Tax is computed the same way, from the same helper, as the storefront
    // checkout path (PublicService.createOrder) — including that the discount
    // reduces the TAXABLE base, because tax is owed on what the customer
    // actually pays for the goods, not the pre-discount list price.
    //
    // This path used to compute `subtotal + deliveryFee - discountAmount` and
    // omit taxAmount from the INSERT entirely, so an order taken by phone was
    // charged 0% VAT while the identical basket through the storefront was
    // charged the shop's rate — and `updateItems` below would then materialise
    // the tax retroactively, at whatever the rate happened to be on the day of
    // the edit, silently raising a total the customer had already agreed to.
    //
    // Per line against each product's own tax class since Phase 2b/B2, with the
    // order-level discount apportioned across the lines inside
    // computeOrderTotals rather than pre-subtracted here.
    const orderTotals = computeOrderTotals({
      lines: itemsData.map((d) => ({
        amount: Number(d.priceAtPurchase) * d.quantity,
        taxRate: d.taxRate,
        taxClassId: d.taxClassId,
      })),
      deliveryFee,
      discountAmount,
      taxInclusive: Boolean(shopSettings?.taxInclusive),
      taxOnDelivery: Boolean(shopSettings?.taxOnDelivery),
      deliveryTaxRate: Number(shopSettings?.taxRate ?? 0),
    });
    const { taxAmount, total: computedTotal } = orderTotals;
    // Rounded once, at persist, to this shop currency's own precision. This
    // path previously wrote the raw float straight into DECIMAL(65,30) while the
    // storefront rounded - the same basket stored as 4.999999999999999 or 5.00
    // depending on which screen created it.
    const orderCurrency =
      (shopSettings?.currency as string | undefined) ?? 'AED';
    let total = roundMoney(computedTotal, orderCurrency);
    if (total < 0) total = 0;
    const roundedTaxAmount = roundMoney(taxAmount, orderCurrency);
    orderTotals.lines.forEach((line, i) => {
      itemsData[i].taxAmount = String(
        roundMoney(line.taxAmount, orderCurrency),
      );
    });

    if (pos && total !== roundMoney(Number(pos.total), orderCurrency)) {
      throw new Error('A till bill does not match its order');
    }

    // The shop's own limits: staff are warned, and may go over. A customer paying the
    // shop's link is never stopped here (the shop is told, see afterPayment).
    // They are about deliveries and pickups on a day; a sale at the till is neither.
    const byCustomer = Boolean(pos) || draft?.adminSource === 'payment_link';
    const overLimit = byCustomer
      ? []
      : await this.fulfilmentLimits.assertStaffMay(
          ctx.shopId,
          {
            outletId,
            orderType: dto.orderType,
            day: dto.deliveryDate?.slice(0, 10),
            slot: dto.deliveryTimeSlot,
            productIds: itemsData.map((d) => d.productId),
            subtotal: itemsData.reduce(
              (sum, d) => sum + Number(d.priceAtPurchase) * d.quantity,
              0,
            ),
          },
          dto.allowOverLimit,
        );
    const place = byCustomer
      ? null
      : await this.fulfilmentLimits.staffClaim(
          ctx.shopId,
          outletId,
          dto.orderType,
          dto.deliveryDate?.slice(0, 10),
          dto.deliveryTimeSlot,
        );

    const customer: { id: number } | null = pos
      ? pos.customer
      : await this.customersService.findOrCreateForOrder(ctx.shopId, {
          name: dto.customerName,
          phone: dto.customerPhone,
          email: dto.customerEmail,
        });

    const person =
      discount && customer
        ? await this.discountsService.customersWithSamePhone(
            ctx.shopId,
            discount,
            customer.id,
          )
        : [];

    const attribution = await this.affiliateService.resolveAttribution(
      ctx.shopId,
      dto.referralCode,
      total,
    );

    const queueLoyaltyEarn =
      Boolean(pos && customer) &&
      (await this.loyaltyService.isLive(ctx.shopId));

    const orderId = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        await pos?.before(conn);
        // Locks first, counts after (see PublicService.placeOrder).
        if (place) {
          await this.fulfilmentLimits.lockDay(conn, place);
          if (discount)
            await this.discountsService.lockPerson(
              conn,
              ctx.shopId,
              discount,
              person,
            );
          // Free when staff looked, taken by a shopper since.
          if (!overLimit.length)
            await this.fulfilmentLimits.assertPlaceLeft(conn, place);
        }
        // Must come before any other plain read: see assertPerCustomerLimit.
        if (discount) {
          await this.discountsService.assertPerCustomerLimit(
            conn,
            ctx.shopId,
            discount,
            person,
          );
        }
        // Read on the transaction's own connection so a platform admin editing a
        // rate cannot land between this read and the insert below.
        const capturedRate = await this.currencyRatesService.resolveForCapture(
          orderCurrency,
          conn,
        );
        // Stock reservation only fires alongside an immediate reservation
        // (reserveStock) — a deferred (non-reserveStock) admin order hasn't
        // committed stock yet either; that case is instead covered at the
        // pending->confirmed transition (see OrdersService.adjustStockForOrder).
        // Every product/variant resolves through consumeForOrderItems now
        // (Phase A) — a usesIngredients:false product's own shadow ingredient
        // mirrors its trackInventory flag, so the per-row skip inside
        // consumeForOrderItems already reproduces the old
        // `if (!product.trackInventory) continue` behavior without a
        // redundant filter here.
        let ingredientsConsumed = false;
        const consumedRows: ConsumedRow[] = [];
        if (options.reserveStock) {
          ingredientsConsumed = await this.productsService.consumeForOrderItems(
            conn,
            ctx.shopId,
            outletId,
            resolvedItems
              .filter(({ product }) => !product.isGiftCard)
              .map(({ product, variant, quantity, allowNegative }) => ({
                productId: product.id as number,
                variantId: variant?.id ?? null,
                quantity,
                allowNegative,
              })),
            -1,
            {
              // At the till the goods have already been handed over and paid for.
              throwOnInsufficientStock: !pos,
              actorUserId: ctx.userId,
              collect: consumedRows,
            },
          );
        }

        // The insert lives INSIDE withShopOrderNumber on purpose - see that
        // function's own comment. The number must be claimed and read back before
        // this AUTO_INCREMENT insert overwrites LAST_INSERT_ID() on this
        // connection, and nesting it here is what makes that ordering impossible
        // to reverse by accident.
        const result = await withShopOrderNumber(
          conn,
          ctx.shopId,
          async (shopOrderNumber) => {
            const [res] = await withTrackingToken((trackingToken) =>
              conn.query(
                `INSERT INTO \`order\` (
          shopId, outletId, ingredientsConsumedAt, consumptionRecordedAt, customerId, customerName, customerPhone, customerEmail,
          customerAddress, regionId, area, deliveryDate, deliveryTimeSlot, deliveryNotes, receiverMessage,
          receiverName, receiverPhone,
          channel, source, orderType, deliveryFee, discountId, discountCode, discountAmount, taxAmount, total, trackingToken,
          shopOrderNumber, currency, rateBaseCurrency, exchangeRate
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  ctx.shopId,
                  outletId,
                  ingredientsConsumed ? new Date() : null,
                  // Marks this order's stock record as authoritative from the start
                  // (see orderstockconsumption's migration). NOT conditional on having
                  // consumed anything: a deferred admin order consumes at confirm, and
                  // "nothing consumed" must read as a fact, not as LEGACY.
                  new Date(),
                  customer?.id ?? null,
                  dto.customerName,
                  dto.customerPhone,
                  dto.customerEmail ?? null,
                  dto.customerAddress,
                  region.regionId,
                  dto.area ?? null,
                  dto.deliveryDate ? new Date(dto.deliveryDate) : null,
                  dto.deliveryTimeSlot ?? null,
                  dto.deliveryNotes ?? null,
                  dto.receiverMessage ?? null,
                  receiver?.name ?? null,
                  receiver?.phone ?? null,
                  dto.channel ?? null,
                  // Only staff reach create() (POST /orders and draft conversion), so
                  // every order it writes is admin-made (orders/order-sources.ts).
                  (pos ? 'pos' : 'custom') satisfies OrderSource,
                  dto.orderType ?? null,
                  deliveryFee,
                  discount?.id ?? pos?.discount?.id ?? null,
                  discountCodeSnapshot ?? null,
                  discount || pos?.discount ? discountAmount : null,
                  roundedTaxAmount,
                  total,
                  trackingToken,
                  shopOrderNumber,
                  // The currency this order is priced and charged in, frozen here.
                  // Previously re-read live from shop.currency on every display and
                  // every gateway call, so changing the shop setting silently
                  // re-denominated every past order.
                  orderCurrency,
                  // Frozen at creation and never recomputed, exactly like
                  // priceAtPurchase and orderitem.unitCost. Null when the platform has
                  // no rate stored for this currency — an honest "not captured" rather
                  // than a 1 that would later read as parity with the base.
                  capturedRate?.rateBaseCurrency ?? null,
                  capturedRate?.exchangeRate ?? null,
                ],
              ),
            );
            return res;
          },
        );
        const newOrderId = (result as { insertId: number }).insertId;

        if (itemsData.length > 0) {
          const placeholders = itemsData
            .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .join(', ');
          await conn.query(
            `INSERT INTO orderitem (orderId, note, productId, productName, variantId, variantLabel, quantity, priceAtPurchase, autoDiscountAmount, unitCost, taxClassId, taxRate, taxAmount)
           VALUES ${placeholders}`,
            itemsData.flatMap((d) => [
              newOrderId,
              d.note,
              d.productId,
              d.productName,
              d.variantId,
              d.variantLabel,
              d.quantity,
              d.priceAtPurchase,
              d.autoDiscountAmount,
              d.unitCost,
              d.taxClassId,
              d.taxRate,
              d.taxAmount,
            ]),
          );
        }

        await this.productsService.recordOrderConsumption(
          conn,
          ctx.shopId,
          newOrderId,
          consumedRows,
        );

        if (overLimit.length) {
          await conn.query(
            `UPDATE \`order\` SET overLimit = 'staff' WHERE id = ? AND shopId = ?`,
            [newOrderId, ctx.shopId],
          );
        }
        if (pos) {
          await conn.query(
            `UPDATE \`order\` SET status = 'delivered', paymentStatus = 'paid', posTabId = ?,
                  createdByUserId = ?, adminSource = 'pos', manualPaymentMethod = ?
            WHERE id = ? AND shopId = ?`,
            [
              pos.tabId,
              pos.createdByUserId,
              pos.manualPaymentMethod,
              newOrderId,
              ctx.shopId,
            ],
          );
          await this.redeemForTill(conn, pos, newOrderId);
          if (queueLoyaltyEarn)
            await this.loyaltyService.enqueueEarn(conn, ctx.shopId, newOrderId);
          await pos.after(conn, newOrderId);
        }
        if (draft) {
          await conn.query(
            `UPDATE \`order\` SET draftOrderId = ?, createdByUserId = ?, adminSource = ?,
                  paymentMethod = ?, manualPaymentMethod = ?, manualPaymentReference = ?,
                  paymentStatus = IF(?, 'paid', paymentStatus),
                  paymentLinkToken = ?, paymentLinkExpiresAt = ?,
                  isGift = ?, giftHidePrices = ?, giftHideSender = ?
            WHERE id = ? AND shopId = ?`,
            [
              draft.draftOrderId,
              draft.createdByUserId,
              draft.adminSource,
              draft.paymentMethod,
              draft.manualPaymentMethod ?? null,
              draft.manualPaymentReference ?? null,
              draft.markPaid ? 1 : 0,
              draft.paymentLinkToken ?? null,
              draft.paymentLinkExpiresAt ?? null,
              ...giftColumns(draft.gift ?? {}),
              newOrderId,
              ctx.shopId,
            ],
          );
          await draft.after?.(conn, newOrderId);
        }

        if (discount) {
          await this.discountsService.redeem(
            conn,
            discount,
            newOrderId,
            customer?.id ?? null,
          );
        }
        await noteForBooks(conn, ctx.shopId, 'order', newOrderId, 'placed');

        return newOrderId;
      }),
    );

    if (attribution) {
      await this.affiliateService.recordAttribution(
        this.db.pool,
        ctx.shopId,
        orderId,
        attribution,
      );
    }

    const orders = await this.loadOrdersWithRelations([orderId]);
    const order = this.toResponse(orders.get(orderId)!);

    // A card-link custom order is announced only once its payment session
    // exists, exactly like a storefront card checkout (DraftPayService).
    if (draft?.deferNotifications) return order;
    // The customer is standing in the shop, with a receipt.
    if (pos) return order;

    // Not awaited, deliberately — see the matching comment on the storefront
    // checkout path (PublicService.createOrder) for why: a slow or down
    // email/WhatsApp provider must never delay or fail an already-committed
    // order.
    this.orderNotificationsService
      .notifyOrderConfirmed(ctx.shopId, order)
      .catch((err: unknown) => {
        logger.error(`order #${order.id}: notifyOrderConfirmed failed`, {
          orderId: order.id,
          shopId: ctx.shopId,
          error: err instanceof Error ? err.message : String(err),
        });
      });

    return order;
  }

  // The code was good when the bill was locked and the money has been taken. If its last
  // use went to somebody else in between, the sale stands and only the count is over.
  private async redeemForTill(
    conn: PoolConnection,
    pos: PosSaleOptions,
    orderId: number,
  ) {
    if (!pos.discount?.id) return;
    await this.discountsService.redeem(
      conn,
      { id: pos.discount.id, usageLimit: null },
      orderId,
      pos.customer?.id ?? null,
    );
  }

  // Editable up to the point fulfillment is effectively done — matches the
  // same cutoff `cancel()` uses (delivered/cancelled are terminal states).
  async updateDeliveryFee(
    ctx: TenantContext,
    id: number,
    dto: UpdateDeliveryFeeDto,
  ) {
    const order = await this.findOne(ctx, id);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    // A marketplace order's figures are what the marketplace charged. Re-pricing
    // it here would apply this shop's own tax and delivery rules to money the
    // aggregator collected, so it is changed on the marketplace, not here.
    if (await this.isChannelLinked(order)) {
      throw new ConflictException(
        'This order came from a marketplace and cannot be edited here',
      );
    }
    if (await this.isShopifyLinked(order)) {
      throw new ConflictException(
        'This order came from Shopify. Edit it in Shopify and the change is imported here',
      );
    }
    if (await this.isUdoraLinked(order)) {
      throw new ConflictException(
        'This order came from Udora. Its items and amounts are what Udora charged',
      );
    }
    if (order.channel === NOON_ORDER_CHANNEL) {
      throw new ConflictException(
        'This order came from noon. Its items and amounts are what noon charged',
      );
    }
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw new BadRequestException(
        `Cannot edit delivery fee for an order that is already '${order.status}'`,
      );
    }

    // This used to be `subtotal + dto.deliveryFee`, which silently dropped BOTH
    // the order's discount and its tax from the total. Editing the delivery fee
    // on a discounted order therefore deleted the discount: an order with a
    // 199 subtotal and a 57.71 discount (total 141.29) became 199 + fee, an
    // overcharge of exactly the discount amount. The tax half only affected
    // tax-EXCLUSIVE shops, since on an inclusive shop the tax already sits
    // inside the subtotal — the discount half affected every shop.
    //
    // All three total-computing paths in this service now share one formula:
    // computeOrderTotals() on the discounted subtotal, then the discount
    // subtracted from the result. `updateItems` below was already correct and
    // is the shape this follows.
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT taxRate, taxInclusive, taxOnDelivery FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const shop = shopRows[0];
    const discountAmount = Number(order.discountAmount ?? 0);
    // The ITEMS are not changing here, only the fee, so each line is re-taxed at
    // the rate it was ORIGINALLY captured at (orderitem.taxRate) rather than at
    // whatever its product's class says today - the same
    // never-retroactively-reprice discipline priceAtPurchase follows. An order
    // predating the capture has taxRate NULL, which is unknown, not zero: those
    // fall back to the shop's current rate, which is exactly what this path
    // already did for every order before B2, so nothing regresses.
    const capturedRate = (item: AssembledOrderItem) =>
      item.taxRate != null ? Number(item.taxRate) : Number(shop?.taxRate ?? 0);
    const feeTotals = computeOrderTotals({
      lines: order.orderitem.map((item: AssembledOrderItem) => ({
        amount: Number(item.priceAtPurchase) * item.quantity,
        taxRate: capturedRate(item),
        taxClassId: item.taxClassId ?? null,
      })),
      deliveryFee: dto.deliveryFee,
      discountAmount,
      taxInclusive: Boolean(shop?.taxInclusive),
      taxOnDelivery: Boolean(shop?.taxOnDelivery),
      deliveryTaxRate: Number(shop?.taxRate ?? 0),
    });
    const { taxAmount, total: computedTotal } = feeTotals;
    const feeCurrency = order.currency;
    let total = roundMoney(computedTotal, feeCurrency);
    if (total < 0) total = 0;

    await this.db.transaction(async (conn) => {
      // Lock the order and refuse to apply a total computed from a stale picture
      // (a cancel or delivery that committed since the read above).
      const [lockRows] = await conn.query<RowDataPacket[]>(
        `SELECT status FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
        [id, ctx.shopId],
      );
      if (lockRows[0]?.status !== order.status) {
        throw new ConflictException(
          'Order status changed before this edit could be applied - refresh and retry',
        );
      }
      await assertNotInvoiced(conn, ctx.shopId, id);
      const lockedCustomerId = await this.lockCustomerForTenderEdit(
        conn,
        ctx.shopId,
        order,
      );
      await conn.query(
        `UPDATE \`order\` SET ${FREEZE_PAID_AMOUNT_SQL}, deliveryFee = ?, taxAmount = ?, total = ?,
                paymentSessionUrl = NULL, paymentSessionAt = NULL
          WHERE id = ?`,
        [dto.deliveryFee, roundMoney(taxAmount, feeCurrency), total, id],
      );
      await this.releaseOverpaidTenders(
        conn,
        ctx.shopId,
        id,
        total,
        feeCurrency,
        lockedCustomerId,
      );
      // Only the delivery fee's own tax can have moved (the discount
      // apportionment is unchanged), but writing the recomputed line captures
      // back keeps orderitem.taxAmount summing to order.taxAmount, which is the
      // property a VAT document depends on.
      for (const [i, line] of feeTotals.lines.entries()) {
        await conn.query(`UPDATE orderitem SET taxAmount = ? WHERE id = ?`, [
          roundMoney(line.taxAmount, feeCurrency),
          order.orderitem[i].id,
        ]);
      }
      await markInvoicesSuperseded(conn, id);
      await noteForBooks(conn, ctx.shopId, 'order', id, again('edited'));
    });
    const orders = await this.loadOrdersWithRelations([id]);
    return this.toResponse(orders.get(id)!);
  }

  // Marks a cash-on-delivery order's cash as collected — the completion
  // gate in updateStatus below refuses to move the order to 'delivered'
  // until this has been called. Idempotent (a double-click just returns the
  // already-collected state) and a plain UPDATE, not CAS — this isn't a
  // field competing writers race over, unlike order.status.
  async collectCash(ctx: TenantContext, id: number) {
    const order = await this.findOne(ctx, id);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    if (order.paymentMethod !== 'cash_on_delivery') {
      throw new BadRequestException(
        'Cash collection only applies to cash-on-delivery orders',
      );
    }
    if (order.cashCollectedAt === null) {
      // A delivery-run driver is recorded in its own column, never as a staff
      // user (cashCollectedBy is an FK to `user`). The cashCollectedAt IS NULL
      // guard in the WHERE makes a double call a no-op instead of a re-stamp.
      await this.db.transaction(async (conn) => {
        await conn.query(
          `UPDATE \`order\` SET cashCollectedAt = NOW(3), cashCollectedBy = ?, cashCollectedByDriverId = ?
            WHERE id = ? AND shopId = ? AND cashCollectedAt IS NULL`,
          [
            // A system action (a courier webhook: "collected by the Slider
            // rider") is not a staff member's doing: no user is recorded.
            ctx.driver || ctx.systemActorLabel ? null : ctx.userId,
            ctx.driver?.id ?? null,
            id,
            ctx.shopId,
          ],
        );
        await noteForBooks(conn, ctx.shopId, 'order', id, 'cash');
      });
    }
    const orders = await this.loadOrdersWithRelations([id]);
    return this.toResponse(orders.get(id)!);
  }

  async updateStatus(
    ctx: TenantContext,
    id: number,
    dto: UpdateOrderStatusDto,
    options: { channelDesk?: boolean } = {},
  ) {
    // findOne already applies the outlet-override rule — a branch user
    // requesting an order outside their outlet gets a 404 here and never
    // reaches the CAS update below.
    const order = await this.findOne(ctx, id);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    if (!isValidStatusTransition(order.status as OrderStatus, dto.status)) {
      throw new BadRequestException(
        `Cannot move order from '${order.status}' to '${dto.status}'`,
      );
    }
    // Accepting and refusing a marketplace order must tell the marketplace, and
    // only the Marketplace desk does. Going through the generic status change
    // would leave the marketplace (and the channel link) believing something
    // else, and a later desk "accept" on a cancelled order. Every other step
    // (preparing, out for delivery, delivered) is the kitchen's and stays open.
    if (
      !options.channelDesk &&
      (dto.status === 'cancelled' || dto.status === 'confirmed') &&
      (await this.isChannelLinked(order))
    ) {
      throw new ConflictException(
        'Accept or reject marketplace orders from the Marketplace desk, so the marketplace is told',
      );
    }
    // Udora in read-only mode (theory review A1): the order is accepted in Udora
    // and Requital FOLLOWS that status, so staff cannot accept it here. Only a
    // linked Udora shop with write-back ON lets Requital drive acceptance.
    if (
      !options.channelDesk &&
      dto.status === 'confirmed' &&
      order.channel === UDORA_ORDER_CHANNEL &&
      (await this.isUdoraLinked(order)) &&
      !(await this.udoraWriteBackOn(ctx.shopId, id))
    ) {
      throw new ConflictException(
        'This Udora order is managed in Udora (write-back is off). Accept it in your Udora account; Requital follows its status.',
      );
    }
    // 'cancelled' has exactly one implementation: cancel() owns the stock
    // restock, the invoice marker and the discount release. This route used to
    // run its own bare status CAS for it, which restocked nothing and released
    // nothing.
    if (dto.status === 'cancelled') return this.cancel(ctx, id, options);
    // Plain pre-check, not folded into the CAS WHERE clause below — the CAS
    // failure path throws a generic "refresh and retry" ConflictException,
    // which would be a misleading message for "you forgot to collect cash."
    if (
      dto.status === 'delivered' &&
      order.paymentMethod === 'cash_on_delivery' &&
      order.cashCollectedAt === null
    ) {
      throw new BadRequestException(
        'Mark cash as collected before moving this order to delivered',
      );
    }

    // What a rider or a courier company reports has already happened; everybody else
    // is asked first.
    if (
      NEEDS_PAYMENT.includes(dto.status) &&
      !ctx.driver &&
      !ctx.systemActorLabel &&
      !options.channelDesk
    ) {
      await assertPaidOnline(
        (sql, params) => this.db.query(sql, params),
        ctx.shopId,
        [id],
      );
    }

    // CUS-5: read BEFORE the transaction (it would ask the pool for a second
    // connection inside it). The earn job handler re-checks everything under
    // locks, so this only avoids queueing for shops with loyalty off.
    const queueLoyaltyEarn =
      dto.status === 'delivered' &&
      (await this.loyaltyService.isLive(ctx.shopId));
    await this.db.transaction(async (conn) => {
      // Compare-and-swap on the status column, not a plain update: the
      // WHERE clause re-checks `order.status` at the moment MySQL takes the
      // row lock, so if two requests race to confirm the same order, only
      // one UPDATE can match — the loser gets affectedRows 0 instead of
      // both decrementing stock. Without this, the `order.status` read
      // above is stale by the time the write happens and the guard below is
      // a no-op under concurrency. The outletId re-check is defense in
      // depth on top of the findOne check above, not load-bearing on its own.
      const [result] = await conn.query(
        `UPDATE \`order\` SET status = ? WHERE id = ? AND shopId = ? AND outletId = ? AND status = ?`,
        [dto.status, id, ctx.shopId, order.outletId, order.status],
      );
      if ((result as { affectedRows: number }).affectedRows === 0) {
        throw new ConflictException(
          'Order status changed before this update could be applied: refresh and retry',
        );
      }

      // Stock is committed at the moment an order is confirmed, not when the
      // order is created — except channels that reserve stock atomically at
      // creation time instead (see OrdersService.create's reserveStock
      // option / IMMEDIATE_STOCK_RESERVATION_CHANNELS), since those need
      // that guarantee immediately rather than waiting on merchant
      // confirmation. Decrementing again here for those would double-count.
      // This only runs for the request that won the CAS above, so the
      // deferred-reservation path can never double-decrement either.
      if (
        order.status === 'pending' &&
        dto.status === 'confirmed' &&
        !IMMEDIATE_STOCK_RESERVATION_CHANNELS.includes(order.channel ?? '')
      ) {
        await this.adjustStockForOrder(conn, ctx, order.id, order.outletId, -1);
      }
      // The job row commits with the status change, so a delivered order can
      // never lose its earn job (and a rolled-back one never leaves one).
      if (queueLoyaltyEarn) {
        await this.loyaltyService.enqueueEarn(conn, ctx.shopId, id);
      }
      // A delivered Shopify order is fulfilled in Shopify, after commit, by the
      // write-back worker. Queued on this transaction so a delivered order can
      // never lose it; a Shopify failure never undoes the delivery.
      if (
        dto.status === 'delivered' &&
        order.channel === SHOPIFY_ORDER_CHANNEL
      ) {
        await queueShopifyWriteback(conn, ctx.shopId, id, 'fulfill');
      }
      // Udora: the link follows a confirm on every path; a staff step is
      // written back to Udora (queued only while write-back is ON; a step the
      // channel itself caused, channelDesk, is never echoed back).
      if (order.channel === UDORA_ORDER_CHANNEL) {
        if (dto.status === 'confirmed') {
          await markUdoraLinkState(conn, ctx.shopId, id, 'accepted');
        }
        if (!options.channelDesk) {
          const kind =
            dto.status === 'confirmed'
              ? 'accept'
              : dto.status === 'out_for_delivery'
                ? 'courier_left'
                : dto.status === 'delivered'
                  ? 'finish'
                  : null;
          if (kind) await queueUdoraWriteback(conn, ctx.shopId, id, kind);
        }
      }
      if (dto.status === 'delivered')
        await noteForBooks(conn, ctx.shopId, 'order', id, 'delivered');
    });
    return this.afterStatusChanged(ctx, id, order.status, dto.status);
  }

  // Staff go on with orders that should have been paid online and were not. Only orders
  // that still wait are noted; the reason goes on the order and in the activity log.
  async allowUnpaid(ctx: TenantContext, dto: AllowUnpaidDto) {
    const allowed: number[] = [];
    for (const id of [...new Set(dto.orderIds)]) {
      const order = await this.findOne(ctx, id);
      await this.branchRolesService.assertPermission(
        ctx,
        order.outletId,
        'orders.manage',
      );
      const res = await this.db.execute(
        `INSERT IGNORE INTO orderunpaidok (orderId, shopId, reason, userId)
         SELECT o.id, o.shopId, ?, ? FROM \`order\` o
          WHERE o.awaitingPayment = 0 AND o.id = ? AND o.shopId = ? AND o.status <> 'cancelled' AND ${waitsForMoneySql('o')}`,
        [dto.reason, ctx.userId, id, ctx.shopId],
      );
      if (res.affectedRows !== 1) continue;
      allowed.push(id);
      await this.auditLogService.logCtx(ctx, {
        action: 'order.unpaid_allowed',
        entityType: 'order',
        entityId: id,
        after: { reason: dto.reason },
      });
    }
    return { allowed };
  }

  // The preparing -> out_for_delivery move on a caller's own transaction
  // connection (delivery run dispatch). Same CAS as updateStatus: throws 409 if
  // the order is no longer 'preparing'. No notification, audit or affiliate sync
  // here: the caller runs afterStatusChanged() once its transaction commits.
  async moveToOutForDeliveryTx(
    conn: PoolConnection,
    ctx: TenantContext,
    orderId: number,
    outletId: number,
  ): Promise<void> {
    await assertPaidOnline(
      (sql, params) =>
        conn.query<RowDataPacket[]>(sql, params).then(([rows]) => rows),
      ctx.shopId,
      [orderId],
    );
    const [result] = await conn.query(
      `UPDATE \`order\` SET status = 'out_for_delivery' WHERE id = ? AND shopId = ? AND outletId = ? AND status = 'preparing'`,
      [orderId, ctx.shopId, outletId],
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      const label = await shopOrderNumberLabel(conn, ctx.shopId, orderId);
      throw new ConflictException(`${label} is no longer ready to leave`);
    } // A Udora order dispatched with a run is "handed over for delivery" on
    // Udora (a no-op for every other order, and while write-back is off).
    await queueUdoraWriteback(conn, ctx.shopId, orderId, 'courier_left');
  }

  // A courier reported that it could NOT deliver (Slider: return trip started
  // or delivery cancelled). The order goes back from out for delivery to
  // 'preparing' (ready to dispatch again), the one backward move the status
  // flow allows, and only for this reason. CAS on the status, so a staff change
  // made meanwhile wins. The failed attempt goes on the order's timeline (as the
  // in-house driver flow does) whether or not the order moved. Returns whether
  // the order moved.
  async returnToReadyAfterFailedDelivery(
    ctx: TenantContext,
    orderId: number,
    reason: string,
  ): Promise<boolean> {
    const result = await this.db.execute(
      `UPDATE \`order\` SET status = 'preparing' WHERE id = ? AND shopId = ? AND status = 'out_for_delivery'`,
      [orderId, ctx.shopId],
    );
    const moved = result.affectedRows === 1;
    await this.auditLogService.logCtx(ctx, {
      action: 'order.delivery_failed',
      entityType: 'order',
      entityId: orderId,
      after: { status: moved ? 'preparing' : null, reason },
    });
    if (moved) {
      await this.auditLogService.logCtx(ctx, {
        action: 'order.status_changed',
        entityType: 'order',
        entityId: orderId,
        before: { status: 'out_for_delivery' },
        after: { status: 'preparing' },
      });
    }
    return moved;
  }

  // Everything that follows a COMMITTED status change: affiliate sync, audit
  // row, customer notifications. Shared by updateStatus and run dispatch.
  async afterStatusChanged(
    ctx: TenantContext,
    id: number,
    fromStatus: string,
    toStatus: string,
  ) {
    const orders = await this.loadOrdersWithRelations([id]);
    const updated = this.toResponse(orders.get(id)!);

    await this.affiliateService.syncOrderStatus(id, {
      orderStatus: toStatus,
    });
    // Covers bulkUpdateStatus() too — it's a loop over this same method, so
    // a bulk status change naturally produces one log row per order here,
    // not a separate summary call.
    await this.auditLogService.logCtx(ctx, {
      action: 'order.status_changed',
      entityType: 'order',
      entityId: id,
      before: { status: fromStatus },
      after: { status: toStatus },
    });
    // Not awaited, deliberately — same reasoning as notifyOrderConfirmed's
    // call sites above: a slow or down email/WhatsApp provider must never
    // delay or fail an already-committed status change.
    if (toStatus === 'out_for_delivery') {
      this.orderNotificationsService
        .notifyOutForDelivery(ctx.shopId, updated)
        .catch((err: unknown) => {
          logger.error(`order #${id}: notifyOutForDelivery failed`, {
            orderId: id,
            shopId: ctx.shopId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
    if (toStatus === 'delivered') {
      this.orderNotificationsService
        .notifyDeliveryPhoto(ctx.shopId, updated)
        .catch((err: unknown) => {
          logger.error(`order #${id}: notifyDeliveryPhoto failed`, {
            orderId: id,
            shopId: ctx.shopId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      this.orderNotificationsService
        .notifySurveyRequest(ctx.shopId, updated)
        .catch((err: unknown) => {
          logger.error(`order #${id}: notifySurveyRequest failed`, {
            orderId: id,
            shopId: ctx.shopId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
    return updated;
  }

  // Deliberately just a loop calling the exact same updateStatus() every
  // single-order status change already goes through — same CAS guard, same
  // stock/affiliate side effects, same isValidStatusTransition check (so an
  // order that can't legally make this jump is skipped, not forced) — no
  // parallel bulk-specific transition logic. Tenant/outlet scoping comes
  // for free from updateStatus's own findOne() call: an id from another
  // shop (or, for a branch user, another outlet) throws NotFoundException,
  // caught here and reported as a per-item failure, never processed.
  async bulkUpdateStatus(ctx: TenantContext, dto: BulkUpdateOrderStatusDto) {
    const results: {
      orderId: number;
      success: boolean;
      error?: string;
      code?: string;
    }[] = [];
    for (const orderId of dto.orderIds) {
      try {
        await this.updateStatus(ctx, orderId, { status: dto.status });
        results.push({ orderId, success: true });
      } catch (err) {
        results.push({
          orderId,
          success: false,
          error: err instanceof Error ? err.message : 'Failed to update status',
          ...(err instanceof ConflictException &&
            (err.getResponse() as { code?: string }).code === ORDER_UNPAID && {
              code: ORDER_UNPAID,
            }),
        });
      }
    }
    return { results, succeeded: results.filter((r) => r.success).length };
  }

  // #9: full item-list replacement, allowed only while the order is
  // 'pending' or 'confirmed' (EDITABLE_ORDER_STATUSES — see constants.ts for
  // why 'preparing' and beyond are excluded). Reuses
  // ProductsService.resolveOrderItems for validation/pricing (same as
  // create()) and the exact CAS-guarded UPDATE discipline checkout's
  // reserveStock uses for the "need more stock" direction — not a parallel
  // implementation.
  async updateItems(
    ctx: TenantContext,
    orderId: number,
    dto: UpdateOrderItemsDto,
  ) {
    const order = await this.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    // A marketplace order's figures are what the marketplace charged. Re-pricing
    // it here would apply this shop's own tax and delivery rules to money the
    // aggregator collected, so it is changed on the marketplace, not here.
    if (await this.isChannelLinked(order)) {
      throw new ConflictException(
        'This order came from a marketplace and cannot be edited here',
      );
    }
    if (await this.isShopifyLinked(order)) {
      throw new ConflictException(
        'This order came from Shopify. Edit it in Shopify and the change is imported here',
      );
    }
    if (await this.isUdoraLinked(order)) {
      throw new ConflictException(
        'This order came from Udora. Its items and amounts are what Udora charged',
      );
    }
    if (order.channel === NOON_ORDER_CHANNEL) {
      throw new ConflictException(
        'This order came from noon. Its items and amounts are what noon charged',
      );
    }
    if (!EDITABLE_ORDER_STATUSES.includes(order.status as OrderStatus)) {
      throw new BadRequestException(
        `Order items can only be edited while status is one of: ${EDITABLE_ORDER_STATUSES.join(', ')} (current: '${order.status}')`,
      );
    }

    const resolvedItems = await this.productsService.resolveOrderItems(
      ctx.shopId,
      dto.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        variantId: item.variantId,
        priceOverride: item.priceOverride,
      })),
    );
    // Judged against what the order holds today: an order that predates the
    // limits can still be edited DOWN.
    assertOrderWithinLimits(
      resolvedItems,
      await loadStoredOrderSize(
        this.db,
        { table: 'orderitem', fk: 'orderId' },
        orderId,
      ),
    );

    const newItemsData = resolvedItems.map(
      ({
        product,
        variant,
        quantity,
        price,
        autoDiscountAmount,
        unitCost,
        variantLabel,
        taxClassId,
        taxRate,
      }) => {
        return {
          productId: product.id as number,
          productName: product.name as string,
          variantId: variant?.id ?? null,
          variantLabel: variantLabel ?? null,
          quantity,
          priceAtPurchase: price,
          autoDiscountAmount,
          unitCost,
          taxClassId,
          taxRate,
          // Filled once computeOrderTotals has apportioned the order-level
          // discount across the lines.
          taxAmount: null as string | null,
        };
      },
    );

    // Stock is "already reserved" for this order (so a quantity change must
    // adjust it, not just be free to overwrite) whenever either: the
    // channel reserves immediately at creation (storefront/draft_order —
    // see IMMEDIATE_STOCK_RESERVATION_CHANNELS), or the order has already
    // passed the pending->confirmed decrement point. A still-pending,
    // non-immediate-channel order has decremented nothing yet, so editing
    // its items needs no stock adjustment at all — the eventual confirm
    // will decrement whatever the (now-edited) item list says.
    const stockReserved =
      IMMEDIATE_STOCK_RESERVATION_CHANNELS.includes(order.channel ?? '') ||
      order.status === 'confirmed';

    // Re-validate an attached discount against the NEW subtotal/items
    // rather than blindly carrying the old amount over — e.g. a
    // SPECIFIC_PRODUCTS discount whose eligible product just got removed,
    // or a min-purchase threshold the new (smaller) subtotal no longer
    // clears. Dropped (not re-claimed a second time either way — usage was
    // already recorded at original order creation) rather than blocking the
    // edit outright; the caller is told via `discountDropped`.
    let discountAmount = Number(order.discountAmount ?? 0);
    let discountDropped = false;
    if (order.discountId) {
      const discount = await this.discountsService.resolveById(
        ctx.shopId,
        order.discountId,
      );
      const currencyRows = await this.db.query<RowDataPacket[]>(
        `SELECT currency FROM shop WHERE id = ?`,
        [ctx.shopId],
      );
      const evaluated = await this.discountsService.evaluate(discount, {
        lines: await this.discountsService.buildLines(
          ctx.shopId,
          newItemsData.map((d, i) => ({
            productId: d.productId,
            price: d.priceAtPurchase,
            quantity: d.quantity,
            autoCombinable: resolvedItems[i].autoCombinable,
          })),
        ),
        currency: currencyRows[0]?.currency as string | undefined,
        customerId: order.customerId ?? undefined,
        excludeOrderId: order.id,
      });
      if (evaluated.valid) {
        discountAmount = evaluated.discountAmount ?? 0;
      } else {
        discountAmount = 0;
        discountDropped = true;
      }
    }

    // Tax and total are recomputed from the new subtotal via the same
    // computeOrderTotals() checkout uses — not "never retroactively
    // change" like deliveryFee's own snapshot: the subtotal itself just
    // materially changed because of this edit, so the tax on it must track
    // that, or the order's numbers stop adding up. deliveryFee is left
    // exactly as it was (it doesn't depend on items in this app's model).
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT taxRate, taxInclusive, taxOnDelivery FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const shop = shopRows[0];
    const deliveryFee = Number(order.deliveryFee ?? 0);
    // Phase 2b/B2 changed two things here. Tax is now per line, against each
    // product's own class. And the DISCOUNT is now passed in rather than being
    // subtracted from the total afterwards: this path used to tax the
    // UNDISCOUNTED subtotal (`subtotal: newSubtotal`) and then deduct the
    // discount from the resulting total, so on a tax-exclusive shop editing a
    // discounted order charged tax on the pre-discount base while both other
    // paths charged it on the post-discount one. Same basket, different tax,
    // depending on whether the order had been edited. They now share one rule.
    const itemsTotals = computeOrderTotals({
      lines: newItemsData.map((d) => ({
        amount: Number(d.priceAtPurchase) * d.quantity,
        taxRate: d.taxRate,
        taxClassId: d.taxClassId,
      })),
      deliveryFee,
      discountAmount,
      taxInclusive: Boolean(shop.taxInclusive),
      taxOnDelivery: Boolean(shop.taxOnDelivery),
      deliveryTaxRate: Number(shop.taxRate),
    });
    const { taxAmount } = itemsTotals;
    // Rounded once at persist, the same policy as the other two total paths.
    // This one previously wrote the raw float too.
    const itemsCurrency = order.currency;
    let total = roundMoney(itemsTotals.total, itemsCurrency);
    if (total < 0) total = 0;
    const roundedItemsTax = roundMoney(taxAmount, itemsCurrency);
    itemsTotals.lines.forEach((line, i) => {
      newItemsData[i].taxAmount = String(
        roundMoney(line.taxAmount, itemsCurrency),
      );
    });

    let ingredientStockWarnings: string[] = [];
    let released = { creditMinor: 0, giftMinor: 0 };
    await this.db.transaction(async (conn) => {
      // Everything above was decided from a read taken BEFORE this transaction.
      // A cancel (or a confirm) that commits in between changes both the status
      // and what stock the order holds, so lock the row and refuse to edit
      // against a stale picture (a 409 the caller can retry), rather than
      // adjusting stock for an order that has already been restocked.
      const [lockRows] = await conn.query<RowDataPacket[]>(
        `SELECT status, ingredientsConsumedAt, consumptionRecordedAt FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
        [orderId, ctx.shopId],
      );
      if (lockRows[0]?.status !== order.status) {
        throw new ConflictException(
          'Order status changed before this edit could be applied - refresh and retry',
        );
      }
      await assertNotInvoiced(conn, ctx.shopId, orderId);
      // Order row first, THEN the customer row (see releaseOverpaidTenders for why
      // that direction): only when this order spent store credit.
      const lockedCustomerId = await this.lockCustomerForTenderEdit(
        conn,
        ctx.shopId,
        order,
      );
      const ingredientsConsumedNow = lockRows[0].ingredientsConsumedAt != null;
      // The order has a stock record (orderstockconsumption), so every delta
      // below is driven by what it actually holds. NULL = LEGACY.
      const hasStockRecord = lockRows[0].consumptionRecordedAt != null;
      if (stockReserved) {
        const [oldItems] = await conn.query<RowDataPacket[]>(
          `SELECT productId, variantId, quantity FROM orderitem WHERE orderId = ?`,
          [orderId],
        );
        const key = (productId: number, variantId: number | null) =>
          `${productId}:${variantId ?? ''}`;
        // Lines that share a product/variant identity are SUMMED, not
        // overwritten: the order stores every line, so the stock delta and
        // the consumption record must describe the same total.
        const sumByKey = (rows: [string, number][]) => {
          const m = new Map<string, number>();
          for (const [k, q] of rows) m.set(k, (m.get(k) ?? 0) + q);
          return m;
        };
        const oldQtyByKey = sumByKey(
          oldItems.map((i) => [
            key(i.productId as number, i.variantId as number | null),
            i.quantity as number,
          ]),
        );
        const newQtyByKey = sumByKey(
          resolvedItems.map((i) => [
            key(i.product.id as number, i.variant?.id ?? null),
            i.quantity,
          ]),
        );
        const allKeys = new Set([...oldQtyByKey.keys(), ...newQtyByKey.keys()]);

        // Stock delta adjustment (Phase A: shadow or real recipe - every
        // product/variant resolves through consumeForOrderItems, there is no
        // separate product-stock-vs-BOM-ingredient carve-out anymore).
        // Adjusted by delta (not recomputed from scratch) to avoid
        // double-deducting what the order already took.
        //
        // An order WITH a stock record (hasStockRecord) holds stock in exactly the
        // cases `stockReserved` describes: reserved at creation by an immediate
        // channel (so a still-PENDING storefront/draft order is adjusted too, F1:
        // this used to be skipped on the false belief that a pending order has
        // never run consumeForOrderItems), or consumed at confirm. The delta is
        // recorded and released against the record, never against today's recipe.
        //
        // A LEGACY order (no record, it predates orderstockconsumption) keeps the
        // old rule unchanged: only a CONFIRMED order that ingredientsConsumedAt
        // says consumed is adjusted, from today's recipe. What a legacy order
        // took was never stored, so nothing better can be derived; its pending
        // storefront edits keep the F1 behaviour, and it is not backfilled.
        if (
          hasStockRecord ||
          (order.status === 'confirmed' && ingredientsConsumedNow)
        ) {
          // A usesIngredients:true product's recipe consumption must never
          // block the save (going negative is surfaced as a warning
          // instead, see findNegativeIngredientStock below) — the
          // long-established BOM behavior. A usesIngredients:false
          // product's own shadow-ingredient stock instead keeps the old
          // direct-product-stock semantics: a quantity increase beyond
          // available stock is rejected outright (409), same as every
          // other stock-reservation point in this file. This is exactly
          // what consumeForOrderItems's per-item allowNegative flag is
          // for — sourced here from each resolved item's product, not the
          // continueSellingOutOfStock-based rule resolveOrderItems uses for
          // order creation (order-item-edit never had that escape valve).
          const usesIngredientsByProduct = new Map(
            resolvedItems.map((i) => [
              i.product.id as number,
              i.product.usesIngredients as boolean,
            ]),
          );
          const increasedItems: {
            productId: number;
            variantId: number | null;
            quantity: number;
            allowNegative: boolean;
          }[] = [];
          const decreasedItems: {
            productId: number;
            variantId: number | null;
            quantity: number;
          }[] = [];
          for (const k of allKeys) {
            const [productIdStr, variantIdStr] = k.split(':');
            const productId = Number(productIdStr);
            const variantId = variantIdStr ? Number(variantIdStr) : null;
            const delta = (newQtyByKey.get(k) ?? 0) - (oldQtyByKey.get(k) ?? 0);
            if (delta > 0)
              increasedItems.push({
                productId,
                variantId,
                quantity: delta,
                allowNegative: usesIngredientsByProduct.get(productId) ?? false,
              });
            else if (delta < 0)
              decreasedItems.push({ productId, variantId, quantity: -delta });
          }

          if (increasedItems.length > 0) {
            // recorded: what this increase takes is added to the order's own
            // record. consumeForOrderItems still re-checks the toggle for a
            // fresh decrement, so with it off an increase of a RECIPE line takes
            // nothing and records nothing (a plain line still takes and records,
            // F12), and a later cancel gives back only what was really taken
            // (F2: it used to give back the full new quantity).
            const tookStock = await this.productsService.consumeForOrderItems(
              conn,
              ctx.shopId,
              order.outletId,
              increasedItems,
              -1,
              {
                throwOnInsufficientStock: true,
                actorUserId: ctx.userId,
                ...(hasStockRecord ? { orderId } : { legacyOrder: true }),
              },
            );
            if (hasStockRecord && tookStock) {
              await conn.query(
                `UPDATE \`order\` SET ingredientsConsumedAt = COALESCE(ingredientsConsumedAt, ?) WHERE id = ? AND shopId = ?`,
                [new Date(), orderId, ctx.shopId],
              );
            }
            ingredientStockWarnings = await this.findNegativeIngredientStock(
              conn,
              order.outletId,
              increasedItems.map((i) => i.productId),
            );
          }
          if (decreasedItems.length > 0) {
            if (hasStockRecord) {
              // Give back the share of what each line HOLDS that the removed
              // units account for: k of oldQty units.
              await this.productsService.releaseOrderConsumption(conn, {
                shopId: ctx.shopId,
                outletId: order.outletId,
                orderId,
                actorUserId: ctx.userId,
                movementType: 'CONSUMED',
                only: decreasedItems.map((d) => ({
                  productId: d.productId,
                  variantId: d.variantId,
                  num: d.quantity,
                  den: oldQtyByKey.get(key(d.productId, d.variantId)) ?? 0,
                })),
              });
            } else {
              await this.productsService.consumeForOrderItems(
                conn,
                ctx.shopId,
                order.outletId,
                decreasedItems,
                1,
                { throwOnInsufficientStock: false, actorUserId: ctx.userId },
              );
            }
          }
        }
      }

      await conn.query(`DELETE FROM orderitem WHERE orderId = ?`, [orderId]);
      if (newItemsData.length > 0) {
        const placeholders = newItemsData
          .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .join(', ');
        await conn.query(
          `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase, autoDiscountAmount, unitCost, taxClassId, taxRate, taxAmount)
           VALUES ${placeholders}`,
          newItemsData.flatMap((d) => [
            orderId,
            d.productId,
            d.productName,
            d.variantId,
            d.variantLabel,
            d.quantity,
            d.priceAtPurchase,
            d.autoDiscountAmount,
            d.unitCost,
            d.taxClassId,
            d.taxRate,
            d.taxAmount,
          ]),
        );
      }

      // What was paid, before the total changes: the difference is owed back.
      await conn.query(
        `UPDATE \`order\` SET ${FREEZE_PAID_AMOUNT_SQL} WHERE id = ? AND shopId = ?`,
        [orderId, ctx.shopId],
      );

      // Credit or gift card the order holds beyond its new total goes back (see
      // releaseOverpaidTenders for the rule). Same transaction as the new total.
      released = await this.releaseOverpaidTenders(
        conn,
        ctx.shopId,
        orderId,
        total,
        itemsCurrency,
        lockedCustomerId,
      );

      const set = buildSetClause({
        total,
        taxAmount: roundedItemsTax,
        discountAmount,
        ...(discountDropped && { discountId: null, discountCode: null }),
        // The amount changed: a checkout URL remembered for the OLD amount must not
        // be handed back by a replay (PublicService.replayCheckout mints a fresh
        // session at the new amount instead). paymentSessionId is left alone, so
        // webhook and reconciliation behaviour is unchanged.
        paymentSessionUrl: null,
        paymentSessionAt: null,
      });
      await conn.query(`UPDATE \`order\` SET ${set!.setClause} WHERE id = ?`, [
        ...set!.params,
        orderId,
      ]);
      // The items just changed, so any invoice already issued for this order no
      // longer describes it (C2). In the same transaction, so the marking cannot
      // survive a rolled-back edit.
      await markInvoicesSuperseded(conn, orderId);
      await noteForBooks(conn, ctx.shopId, 'order', orderId, again('edited'));
    });

    const orders = await this.loadOrdersWithRelations([orderId]);
    const updated = this.toResponse(orders.get(orderId)!);

    await this.auditLogService.logCtx(ctx, {
      action: 'order.items_edited',
      entityType: 'order',
      entityId: orderId,
      before: {
        total: order.total,
        itemCount: order.orderitem.length,
      },
      after: { total: String(total), itemCount: newItemsData.length },
      metadata:
        discountDropped || released.creditMinor > 0 || released.giftMinor > 0
          ? {
              ...(discountDropped && { discountDropped: true }),
              ...(released.creditMinor > 0 && {
                storeCreditReleased: minorToDecimal(
                  released.creditMinor,
                  itemsCurrency,
                ),
              }),
              ...(released.giftMinor > 0 && {
                giftCardReleased: minorToDecimal(
                  released.giftMinor,
                  itemsCurrency,
                ),
              }),
            }
          : undefined,
    });

    return { ...updated, discountDropped, ingredientStockWarnings };
  }

  // Locks the customer row that owns this order's store credit, when it has any.
  // Called right AFTER the order row lock and before any stock row, in a
  // transaction that may release credit. Returns the id locked, or null when the
  // order spent none.
  private async lockCustomerForTenderEdit(
    conn: PoolConnection,
    shopId: number,
    order: { customerId?: number | null; storeCreditAmount?: unknown },
  ): Promise<number | null> {
    if (
      order.customerId == null ||
      !(Number(order.storeCreditAmount ?? 0) > 0)
    ) {
      return null;
    }
    await this.storeCreditService.lockCustomer(conn, shopId, order.customerId);
    return order.customerId;
  }

  // THE RULE for an edit that changes order.total (updateItems, updateDeliveryFee).
  //
  // An order holds `giftCardAmount + storeCreditAmount` of its total as already
  // paid. After the edit:
  //  - total >= gift + credit: nothing changes. A bigger total NEVER spends more
  //    credit or gift card; the extra is simply still to pay (total - gift -
  //    credit grows), collected like any other balance.
  //  - total < gift + credit: the order would hold more than it costs, so the
  //    EXCESS goes back. Store credit is released first (it is the customer's own
  //    ledger balance and comes back exactly), then the gift card for whatever
  //    remains (a card can have been disabled or expired meanwhile, so it is the
  //    last resort). order.storeCreditAmount / giftCardAmount shrink to what is
  //    still held, which is what cancel and return then reverse.
  //
  // Everything is integer minor units of the ORDER's currency. Idempotent per
  // edit: it runs inside the edit's transaction under the order row lock, and an
  // edit that is repeated finds nothing in excess. Several partial releases per
  // order are allowed by the ledger's (orderId, entryType, editSeq) key.
  //
  // Lock order: ORDER row -> customer row -> stock -> ledger rows -> gift card
  // row. Order first is forced by cancel and return: they hold the order row and
  // then insert a ledger row, whose foreign key takes a shared lock on the
  // customer row, so an edit that held the customer row (FOR UPDATE) and waited
  // for the order row deadlocked against a cancel (found by the concurrency test
  // here, 1213). Order -> customer is the direction cancel, return and this edit
  // all share, so they serialise on the order row. Checkout takes the customer
  // row first but only ever inserts its own NEW order row, so it cannot close a
  // cycle with an edit. After the customer row, stock, then the gift card row, is
  // the order checkout uses. Customer merge locks customers then orders and could
  // still deadlock with any of these (pre-existing for cancel and return too);
  // MySQL fails one side with 1213 and the retry succeeds.
  private async releaseOverpaidTenders(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
    newTotal: number,
    currency: string,
    lockedCustomerId: number | null,
  ): Promise<{ creditMinor: number; giftMinor: number }> {
    const none = { creditMinor: 0, giftMinor: 0 };
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT customerId, giftCardId, giftCardAmount, storeCreditAmount
         FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
      [orderId, shopId],
    );
    const o = rows[0];
    if (!o) return none;
    const held = (v: unknown) =>
      typeof v === 'string' || typeof v === 'number'
        ? (decimalToMinor(String(v), currency) ?? 0)
        : 0;
    const creditMinor = held(o.storeCreditAmount);
    const giftMinor = held(o.giftCardAmount);
    const excess = creditMinor + giftMinor - toMinorUnits(newTotal, currency);
    if (excess <= 0) return none;
    if (creditMinor > 0 && o.customerId !== lockedCustomerId) {
      // The credit was spent (or the order moved to another customer) after we
      // looked: we hold the wrong customer lock. Nothing was written.
      throw new ConflictException(
        'This order changed before the edit could be applied - refresh and retry',
      );
    }
    const releaseCredit = Math.min(creditMinor, excess);
    const releaseGift = excess - releaseCredit;
    if (releaseGift > 0 && !o.giftCardId) {
      throw new ConflictException(
        'This order changed before the edit could be applied - refresh and retry',
      );
    }
    const factor = minorUnitFactor(currency);
    if (releaseCredit > 0) {
      await this.storeCreditService.releaseForOrderEdit(
        conn,
        shopId,
        orderId,
        currency,
        releaseCredit,
        'Order edited',
      );
    }
    if (releaseGift > 0) {
      await this.giftCardsService.releaseForOrderEdit(
        conn,
        o.giftCardId as number,
        orderId,
        releaseGift / factor,
      );
    }
    await conn.query(
      `UPDATE \`order\` SET storeCreditAmount = ?, giftCardAmount = ? WHERE id = ? AND shopId = ?`,
      [
        creditMinor > 0
          ? minorToDecimal(creditMinor - releaseCredit, currency)
          : o.storeCreditAmount,
        giftMinor > 0
          ? minorToDecimal(giftMinor - releaseGift, currency)
          : o.giftCardAmount,
        orderId,
        shopId,
      ],
    );
    return { creditMinor: releaseCredit, giftMinor: releaseGift };
  }

  // Ingredients whose stock is negative at this outlet, restricted to the
  // recipe ingredients of the given products — called right after an
  // increase-direction consumeForOrderItems (throwOnInsufficientStock:
  // false, so it never blocks) to build the merchant-facing warning list.
  private async findNegativeIngredientStock(
    conn: PoolConnection,
    outletId: number,
    productIds: number[],
  ): Promise<string[]> {
    const [recipeRows] = await conn.query<RowDataPacket[]>(
      `SELECT DISTINCT ingredientId FROM productingredient WHERE productId IN (${productIds.map(() => '?').join(', ')})`,
      productIds,
    );
    const ingredientIds = recipeRows.map((r) => r.ingredientId as number);
    if (ingredientIds.length === 0) return [];
    const [negative] = await conn.query<RowDataPacket[]>(
      `SELECT ing.name AS name FROM outletingredientstock ois
       JOIN ingredient ing ON ing.id = ois.ingredientId
       WHERE ois.outletId = ? AND ois.ingredientId IN (${ingredientIds.map(() => '?').join(', ')}) AND ois.stockQuantity < 0`,
      [outletId, ...ingredientIds],
    );
    return negative.map((r) => r.name as string);
  }

  async cancel(
    ctx: TenantContext,
    id: number,
    options: {
      channelDesk?: boolean;
      alsoCancelInShopify?: boolean;
      udoraRefuse?: {
        reason: number;
        reasonText?: string | null;
        commentClient?: string | null;
      };
    } = {},
  ) {
    const order = await this.findOne(ctx, id);
    // "Also cancel in Shopify" is a choice staff make in the cancel dialog, off
    // by default. It exists only for an order a connected Shopify store sent.
    const cancelInShopify =
      options.alsoCancelInShopify === true && !options.channelDesk;
    if (cancelInShopify && !(await this.isShopifyLinked(order))) {
      throw new BadRequestException(
        'Only an order that came from Shopify can be cancelled in Shopify',
      );
    }
    if (!options.channelDesk && (await this.isChannelLinked(order))) {
      throw new ConflictException(
        'Reject marketplace orders from the Marketplace desk, so the marketplace is told',
      );
    }
    // Udora: a staff cancel is a refusal on Udora, which needs Udora's reason
    // (1-6; text for 6) whenever write-back is on. Read-only mode: no reason, no
    // call. A cancel the channel itself caused (channelDesk) is never echoed.
    const udoraLinked =
      !options.channelDesk && (await this.isUdoraLinked(order));
    const udoraWriteBack =
      udoraLinked && (await this.udoraWriteBackOn(ctx.shopId, id));
    const udoraRefuse = udoraWriteBack ? options.udoraRefuse : undefined;
    if (udoraWriteBack && !udoraRefuse) {
      throw new BadRequestException(
        'Choose why you are refusing this Udora order (Udora needs a reason)',
      );
    }
    if (udoraRefuse) {
      const r = udoraRefuse.reason;
      if (!Number.isInteger(r) || r < 1 || r > 6) {
        throw new BadRequestException("Choose one of Udora's refusal reasons");
      }
      if (r === 6 && !(udoraRefuse.reasonText ?? '').trim()) {
        throw new BadRequestException(
          'Describe the reason (Udora needs it for "Other reason")',
        );
      }
    }
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    // Cancelling a paid order ends in a refund, which a cashier cannot do.
    if (
      ctx.role === 'cashier' &&
      order.paymentStatus !== null &&
      order.paymentStatus !== 'unpaid'
    ) {
      throw new ForbiddenException(
        'This order is paid. Ask a manager to cancel and refund it.',
      );
    }
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw new BadRequestException(
        `Cannot cancel an order that is already '${order.status}'`,
      );
    }

    await this.db.transaction(async (conn) => {
      const done = await this.applyCancel(conn, ctx, {
        id,
        outletId: order.outletId,
        channel: order.channel,
      });
      if (!done) {
        throw new ConflictException(
          'Order status changed before this cancellation could be applied: refresh and retry',
        );
      }
      // Committed with the cancel. No refund is ever asked for; Shopify restocks
      // its own inventory (its default), and the dialog says both.
      if (cancelInShopify) {
        await queueShopifyWriteback(conn, ctx.shopId, id, 'cancel', {
          restock: true,
        });
      }
      // noon: a staff cancel is sent to noon (items out of stock) by the noon
      // sweep. A cancel noon itself caused (channelDesk) is never echoed.
      if (order.channel === NOON_ORDER_CHANNEL && !options.channelDesk) {
        await requestNoonCancel(conn, ctx.shopId, id);
      }
      if (udoraLinked) {
        await markUdoraLinkState(conn, ctx.shopId, id, 'rejected');
        if (udoraRefuse) {
          await queueUdoraWriteback(conn, ctx.shopId, id, 'refuse', {
            reason: udoraRefuse.reason,
            reasonText:
              udoraRefuse.reason === 6
                ? (udoraRefuse.reasonText ?? '').trim().slice(0, 255)
                : null,
            commentClient:
              (udoraRefuse.commentClient ?? '').trim().slice(0, 700) || null,
          });
        }
      }
    });

    const orders = await this.loadOrdersWithRelations([id]);
    const cancelled = this.toResponse(orders.get(id)!);

    await this.affiliateService.syncOrderStatus(id, {
      orderStatus: 'cancelled',
    });
    // Was previously missing entirely — updateStatus() logs every other
    // transition (see its own call above), but cancel() is a separate
    // method/endpoint and had no audit trail of its own, which would have
    // silently dropped every cancellation from the order timeline.
    await this.auditLogService.logCtx(ctx, {
      action: 'order.status_changed',
      entityType: 'order',
      entityId: id,
      before: { status: order.status },
      after: { status: 'cancelled' },
    });
    return cancelled;
  }

  // THE cancel transaction body, shared by the staff/webhook cancel above and the
  // system cancel after a payment gateway failure below, so there is exactly one
  // definition of "what a cancel gives back": store credit, stock, the discount
  // use and the gift card balance, all in the caller's transaction and behind the
  // status CAS that won. Returns false when no CAS matched (the order moved on).
  //
  // Lock order (see releaseOverpaidTenders): order row (the CAS) -> customer row
  // (credit ledger) -> stock -> discount -> gift card.
  //
  // Two CAS attempts instead of "read status, then decide" — that read is stale
  // by the time we write under concurrency (e.g. a confirm and a cancel racing
  // the same order), and the wrong branch would either skip a needed restock or
  // double-restock. Whichever CAS actually matches the row's current status at
  // lock time is authoritative.
  //
  // `gatewayFailure` (the system cancel after a gateway failure): only a
  // still-pending, still-unpaid order that has NO payment session recorded may be
  // cancelled, and nobody may hold the session lease. An order with a recorded
  // session has (or may have) a live session the shopper can still pay; cancelling
  // it would let that payment land on a cancelled order with its stock and tenders
  // already released. It stays pending and the session stays payable
  // (reconciliation covers it). An order another attempt is creating a session for
  // right now is left to that attempt, which cancels or settles it itself.
  private async applyCancel(
    conn: PoolConnection,
    actor: { shopId: number; userId: number | null },
    order: { id: number; outletId: number; channel: string | null },
    opts: {
      gatewayFailure?: boolean;
      abandonedSessionId?: string;
      // The unpaid checkout's own release, on the session that was asked about (null =
      // it never got one).
      unpaidSession?: { id: string | null };
    } = {},
  ): Promise<boolean> {
    const { id, outletId } = order;
    // The abandoned-payment sweep cancels only the exact state it asked the
    // provider about: still unpaid, still on the SAME session (a new session
    // minted meanwhile means the customer is paying again), no session being
    // minted right now. A payment that commits first wins the order row lock and
    // this matches nothing; one that commits after is parked by
    // applyWebhookResult (recorded, order left cancelled, merchant alerted).
    const abandoned = opts.abandonedSessionId !== undefined;
    const unpaid = opts.unpaidSession;
    // A cancelled order costs nothing, so whatever was paid for it here is owed back
    // (shown to staff, never sent by itself). Money another platform took is theirs.
    const freeze = isImportedOrderChannel(order.channel)
      ? ''
      : `${FREEZE_PAID_AMOUNT_SQL}, `;
    const [fromPending] = await conn.query(
      `UPDATE \`order\` SET ${freeze}status = 'cancelled'${abandoned || unpaid ? ', paymentAbandonedAt = NOW(3)' : ''} WHERE id = ? AND shopId = ? AND outletId = ? AND status = 'pending'${opts.gatewayFailure ? " AND paymentStatus = 'unpaid' AND paymentSessionId IS NULL AND paymentSessionClaimToken IS NULL" : ''}${abandoned ? " AND paymentStatus = 'unpaid' AND paymentSessionId = ? AND paymentSessionClaimToken IS NULL" : ''}${unpaid ? " AND awaitingPayment = 1 AND paymentStatus = 'unpaid' AND paymentSessionId <=> ? AND (paymentSessionClaimToken IS NULL OR paymentSessionClaimedAt < NOW(3) - INTERVAL 5 MINUTE)" : ''}`,
      [
        id,
        actor.shopId,
        outletId,
        ...(abandoned ? [opts.abandonedSessionId] : []),
        ...(unpaid ? [unpaid.id] : []),
      ],
    );
    if ((fromPending as { affectedRows: number }).affectedRows === 1) {
      await assertNotInvoiced(conn, actor.shopId, id);
      // A cancelled order is no longer described by any invoice issued for it
      // (C2). Marked in each successful CAS branch rather than after the
      // transaction, so it commits with the cancellation or not at all.
      await markInvoicesSuperseded(conn, id);
      // Credit the order spent comes back as a ledger entry, in this same
      // transaction. Idempotent (unique per order), so a retried cancel is safe.
      await this.storeCreditService.reverseSpendForOrder(
        conn,
        actor.shopId,
        id,
        'Order cancelled',
      );
      // An order from an immediate-reservation channel already reserved
      // stock at creation (decremented while still 'pending', not at
      // confirm — see updateStatus above) — cancelling from 'pending' must
      // restock it here, unlike the deferred-reservation path where
      // nothing was ever decremented yet at this stage.
      if (IMMEDIATE_STOCK_RESERVATION_CHANNELS.includes(order.channel ?? '')) {
        await this.adjustStockForOrder(conn, actor, id, outletId, 1);
      }
      // Give the order's discount use back (global counter and per-customer
      // row together), in the same transaction as the CAS that won. LAST but
      // one on purpose: checkout locks stock rows, inserts the order, then
      // locks the discount row (redeem), so cancel must take order, stock,
      // discount in that same order or a checkout and a cancel sharing a code
      // and an ingredient can deadlock (1213).
      await releaseDiscountRedemption(conn, actor.shopId, id);
      // The gift card balance the order drew comes back too (F8: this was the
      // one tender a cancel never returned). Idempotent: it zeroes the order's
      // redemption record, so a second pass finds nothing to give back. Last,
      // the same order checkout locks it in (it redeems the card after the
      // discount).
      await this.giftCardsService.releaseAllForOrder(conn, actor.shopId, id);
      // Gift cards this order SOLD must not work either, whoever cancels it (staff,
      // a BNPL webhook, the gateway-failure system cancel): last, new rows only.
      await this.giftCardsService.voidIssuedForOrder(conn, actor.shopId, id);
      await noteForBooks(conn, actor.shopId, 'order', id, again('cancelled'));
      return true;
    }
    if (opts.gatewayFailure || abandoned || unpaid) return false;

    const [fromStockDecremented] = await conn.query(
      `UPDATE \`order\` SET ${freeze}status = 'cancelled'
       WHERE id = ? AND shopId = ? AND outletId = ? AND status IN ('confirmed', 'preparing', 'out_for_delivery')`,
      [id, actor.shopId, outletId],
    );
    if ((fromStockDecremented as { affectedRows: number }).affectedRows === 1) {
      await assertNotInvoiced(conn, actor.shopId, id);
      await markInvoicesSuperseded(conn, id);
      await this.storeCreditService.reverseSpendForOrder(
        conn,
        actor.shopId,
        id,
        'Order cancelled',
      );
      await this.adjustStockForOrder(conn, actor, id, outletId, 1);
      // Last, for the lock order explained in the branch above.
      await releaseDiscountRedemption(conn, actor.shopId, id);
      await this.giftCardsService.releaseAllForOrder(conn, actor.shopId, id);
      await this.giftCardsService.voidIssuedForOrder(conn, actor.shopId, id);
      await noteForBooks(conn, actor.shopId, 'order', id, again('cancelled'));
      return true;
    }
    return false;
  }

  // F8: the order a storefront checkout just committed could not be handed to
  // its payment gateway (the provider threw, was not configured, or timed out),
  // so the shopper was never sent to pay and nothing will ever settle it. Cancel
  // it NOW, by the same transaction body as any cancel, so the stock, discount
  // use, store credit and gift card balance it took are all returned instead of
  // sitting behind an unpayable pending order (which reconciliation never polls,
  // it has no session id). Called by PublicService.createOrder only.
  //
  // SYSTEM action: no staff user, no outlet permission check (the order is the
  // caller's own, created a moment ago). Tenant-scoped by shopId on every
  // statement. Returns whether it cancelled; false means the order was no longer
  // pending-and-unpaid (never throws for that), so the caller still reports the
  // gateway failure. Gift cards the order SOLD are voided and their delivery
  // email dismissed: the order will never be paid, so the codes must not work.
  async cancelAfterGatewayFailure(
    shopId: number,
    orderId: number,
    gateway: string,
  ): Promise<boolean> {
    // A pool read BEFORE the transaction (nothing inside it may touch the pool).
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, outletId, channel, awaitingPayment FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    const row = rows[0];
    if (!row) return false;
    const cancelled = await this.db.transaction(async (conn) => {
      const done = await this.applyCancel(
        conn,
        { shopId, userId: null },
        {
          id: row.id as number,
          outletId: row.outletId as number,
          channel: row.channel as string | null,
        },
        { gatewayFailure: true },
      );
      if (done && row.awaitingPayment)
        await conn.query(
          `UPDATE unpaidorder SET releasedAt = NOW(3), settledAt = NOW(3) WHERE orderId = ? AND shopId = ?`,
          [orderId, shopId],
        );
      return done;
    });
    if (!cancelled) return false;
    // It never became an order: nothing for staff to read about it.
    if (row.awaitingPayment) return true;
    await this.affiliateService.syncOrderStatus(orderId, {
      orderStatus: 'cancelled',
    });
    await this.auditLogService.log(
      {
        shopId,
        actorUserId: null,
        actorLabel: 'system (payment gateway failure)',
      },
      {
        action: 'order.status_changed',
        entityType: 'order',
        entityId: orderId,
        before: { status: 'pending' },
        after: { status: 'cancelled' },
        metadata: { reason: 'payment_gateway_failure', gateway },
      },
    );
    return true;
  }

  // An online checkout nobody paid for gives back what it held: stock, time slot,
  // discount use, gift card balance and store credit, by the same transaction body as
  // every cancel. It stays "awaiting payment", so it never shows as a cancelled order,
  // and a payment that still comes brings it back (takeBackForLatePayment).
  // `settled`: its payment page can take no more money.
  async releaseUnpaid(
    shopId: number,
    orderId: number,
    sessionId: string | null,
    opts: { settled: boolean; replaced?: boolean },
  ): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT outletId, channel FROM \`order\` WHERE id = ? AND shopId = ? AND awaitingPayment = 1`,
      [orderId, shopId],
    );
    const row = rows[0];
    if (!row) return false;
    return this.db.transaction(async (conn) => {
      const done = await this.applyCancel(
        conn,
        { shopId, userId: null },
        {
          id: orderId,
          outletId: row.outletId as number,
          channel: row.channel as string | null,
        },
        { unpaidSession: { id: sessionId } },
      );
      if (done)
        await conn.query(
          `UPDATE unpaidorder SET releasedAt = NOW(3)${opts.settled ? ', settledAt = NOW(3)' : ''}${opts.replaced ? ', replacedAt = NOW(3)' : ''}
            WHERE orderId = ? AND shopId = ?`,
          [orderId, shopId],
        );
      return done;
    });
  }

  // The money came after everything was given back. The order takes its place again:
  // stock even below zero (the shop is told), the discount use, the gift card if the
  // balance is still there. Store credit is not taken twice. Returns what could not be
  // taken back, in the order's currency. The caller holds the order row's lock.
  async takeBackForLatePayment(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
  ): Promise<{ missing: string | null }> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT outletId, customerId, currency, discountId, giftCardId, giftCardAmount, storeCreditAmount
         FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    const o = rows[0];
    const currency = o.currency as string;
    await conn.query(
      `UPDATE \`order\` SET status = 'pending', paymentAbandonedAt = NULL WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    await this.adjustStockForOrder(
      conn,
      { shopId, userId: null },
      orderId,
      o.outletId as number,
      -1,
    );
    if (o.discountId) {
      const [used] = await conn.query(
        `UPDATE discount SET timesUsed = timesUsed + 1, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [new Date(), o.discountId as number, shopId],
      );
      if ((used as { affectedRows: number }).affectedRows === 1)
        await conn.query(
          `INSERT INTO discountredemption (discountId, customerId, orderId) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE orderId = VALUES(orderId)`,
          [
            o.discountId as number,
            (o.customerId as number | null) ?? null,
            orderId,
          ],
        );
    }
    let missing =
      decimalToMinor(String(o.storeCreditAmount ?? 0), currency) ?? 0;
    const card = decimalToMinor(String(o.giftCardAmount ?? 0), currency) ?? 0;
    const cardTaken =
      card > 0 &&
      (await this.giftCardsService.redeemAgain(
        conn,
        shopId,
        o.giftCardId as number,
        minorToDecimal(card, currency),
        orderId,
      ));
    if (card > 0 && !cardTaken) missing += card;
    // What was not taken is not on the order either, or a refund would give it back.
    await conn.query(
      `UPDATE \`order\` SET storeCreditAmount = NULL${card > 0 && !cardTaken ? ', giftCardAmount = NULL, giftCardId = NULL, giftCardCode = NULL' : ''}
        WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    await this.giftCardsService.reviveIssuedForOrder(conn, shopId, orderId);
    return { missing: missing > 0 ? minorToDecimal(missing, currency) : null };
  }

  // The abandoned-payment sweep (PaymentReconciliationService): a card order
  // still unpaid long after its latest provider session was created, which the
  // provider has just said is NOT paid. Cancelled by the same transaction body
  // as a staff cancel (stock, discount use, store credit and gift card balance
  // all come back), restricted to the exact session the provider was asked
  // about. A custom order's draft goes back to "link sent" in the same
  // transaction, so the same pay link works again.
  //
  // SYSTEM action, tenant-scoped by shopId on every statement. Sends nothing to
  // the customer. Returns whether it cancelled (false when anything moved).
  async cancelAbandonedPayment(
    shopId: number,
    orderId: number,
    sessionId: string,
    gateway: string,
  ): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, outletId, channel, draftOrderId FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    const row = rows[0];
    if (!row) return false;
    const cancelled = await this.db.transaction(async (conn) => {
      const ok = await this.applyCancel(
        conn,
        { shopId, userId: null },
        {
          id: row.id as number,
          outletId: row.outletId as number,
          channel: row.channel as string | null,
        },
        { abandonedSessionId: sessionId },
      );
      if (ok && row.draftOrderId) {
        await conn.query(
          `UPDATE draftorder SET status = 'INVOICE_SENT', updatedAt = NOW(3)
            WHERE id = ? AND shopId = ? AND status = 'AWAITING_PAYMENT' AND convertedOrderId = ?`,
          [row.draftOrderId as number, shopId, orderId],
        );
      }
      return ok;
    });
    if (!cancelled) return false;
    await this.affiliateService.syncOrderStatus(orderId, {
      orderStatus: 'cancelled',
    });
    await this.auditLogService.log(
      {
        shopId,
        actorUserId: null,
        actorLabel: 'system (payment not completed)',
      },
      {
        action: 'order.status_changed',
        entityType: 'order',
        entityId: orderId,
        before: { status: 'pending' },
        after: { status: 'cancelled' },
        metadata: { reason: 'payment not completed', gateway },
      },
    );
    return true;
  }

  // Backs the order detail modal's status timeline. Reuses findOne's
  // outlet-scoped lookup (404s a branch user out of an order outside their
  // outlet, same as every other order endpoint) rather than querying
  // auditlog directly off a bare id.
  async getHistory(ctx: TenantContext, id: number) {
    const order = await this.findOne(ctx, id);
    const entries = await this.auditLogService.listForEntity(ctx, 'order', id, [
      'order.status_changed',
      'order.delivery_failed',
      'order.marketplace_items_changed',
      'order.unpaid_allowed',
    ]);
    return [
      // The very first "became pending" moment is the order's own creation,
      // not a logged transition — updateStatus/cancel only ever log a
      // *change*, so this is synthesized rather than duplicated in auditlog.
      { status: 'pending', timestamp: order.createdAt, actorName: null },
      ...entries.map((e) => ({
        // A failed delivery attempt is not a status change (the order stays
        // out_for_delivery so staff can re-run it) but it belongs on the
        // timeline; it is shown as its own pseudo-status.
        // Items changed at the marketplace: also its own entry, with what changed.
        status:
          e.action === 'order.delivery_failed'
            ? 'delivery_failed'
            : e.action === 'order.marketplace_items_changed'
              ? 'items_changed'
              : e.action === 'order.unpaid_allowed'
                ? 'unpaid_allowed'
                : ((e.after as { status?: string } | null)?.status ?? null),
        timestamp: e.createdAt,
        actorName: e.actorName,
        ...(e.action === 'order.marketplace_items_changed' && {
          detail: (e.after as { text?: string } | null)?.text ?? null,
        }),
        ...(e.action === 'order.unpaid_allowed' && {
          detail: (e.after as { reason?: string } | null)?.reason ?? null,
        }),
      })),
      // The customer's WhatsApp order confirmation (template), its last send:
      // Sent, Failed with the reason, or Skipped. Pseudo-statuses like
      // delivery_failed; no phone or message text is stored or shown.
      ...(await this.whatsappConfirmationEntry(ctx.shopId, id)),
    ];
  }

  private async whatsappConfirmationEntry(shopId: number, orderId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT status, reason, message, updatedAt FROM orderwhatsappmessage
        WHERE orderId = ? AND shopId = ? AND kind = 'order_confirmation'`,
      [orderId, shopId],
    );
    const r = rows[0];
    if (!r) return [];
    return [
      {
        status: `whatsapp_confirmation_${r.status as string}`,
        timestamp: r.updatedAt as Date,
        actorName: null,
        detail: (r.message as string | null) ?? null,
        reason: (r.reason as string | null) ?? null,
      },
    ];
  }

  // The order's consumption state, read INSIDE the caller's transaction with a
  // locking read (FOR UPDATE: a current read, never the transaction's consistent
  // snapshot). Call it after the status CAS has won: that UPDATE holds the order
  // row's lock, and a confirm that raced this request has by then committed its
  // decrement, its orderstockconsumption rows AND its ingredientsConsumedAt
  // stamp (all in the confirm's own transaction, behind the same row lock), so
  // this read sees them. A value read BEFORE the transaction does not: a cancel
  // that read the order while it was still 'pending', then queued behind a
  // confirm, wins its second CAS branch ('confirmed' -> 'cancelled') on a NULL
  // stamp and skips the restock for good (finding F5).
  //
  //   recorded: the order carries consumptionRecordedAt, so what it holds is in
  //     orderstockconsumption and every restock is driven by those rows.
  //   consumed: LEGACY only (recorded = false): ingredientsConsumedAt says the
  //     order took stock, and the restock falls back to today's recipe, which is
  //     all that can be known about an order that predates the record.
  private async readConsumptionState(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
  ): Promise<{ recorded: boolean; consumed: boolean }> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT ingredientsConsumedAt, consumptionRecordedAt FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
      [orderId, shopId],
    );
    return {
      recorded: rows[0]?.consumptionRecordedAt != null,
      consumed: rows[0]?.ingredientsConsumedAt != null,
    };
  }

  // direction -1 is the confirm-time decrement; direction 1 is the cancel
  // restock. A restock never trusts a value read before the transaction: it
  // reads the order's consumption state itself (readConsumptionState), after
  // the caller's status CAS won. For an order WITH a stock record it gives back
  // exactly what the record holds. A LEGACY order (no record) is restocked from
  // the recipe as it reads today, only when ingredientsConsumedAt says it took
  // stock: a known imprecision (a recipe edited since is not what was taken)
  // that cannot be corrected, because what such an order took was never stored.
  private async adjustStockForOrder(
    conn: PoolConnection,
    // Only the shop and the actor id are read. userId is null for a SYSTEM
    // action (the stock movement is then written with no actor, exactly like a
    // storefront checkout's own reservation), a TenantContext otherwise.
    ctx: { shopId: number; userId: number | null },
    orderId: number,
    outletId: number,
    direction: 1 | -1,
  ) {
    const [items] = await conn.query<RowDataPacket[]>(
      `SELECT oi.productId, oi.variantId, oi.quantity, p.trackInventory, p.usesIngredients
       FROM orderitem oi JOIN product p ON p.id = oi.productId
       WHERE oi.orderId = ?`,
      [orderId],
    );
    // Only a restock (direction 1, i.e. cancellation) can ever cross stock
    // from 0 up to positive — collected here and fired (not awaited, see
    // below) after the loop so a slow email batch never delays the
    // transaction this runs inside. Phase A: reads through each item's own
    // shadow ingredient (mechanical outletstock/outletvariantstock ->
    // outletingredientstock swap, same "before <= 0" check as before) —
    // skipped for a usesIngredients:true item, which has no single stock
    // number across a multi-ingredient recipe to check here.
    const restockNotifyTargets: {
      productId: number;
      variantId: number | null;
    }[] = [];
    if (direction === 1) {
      for (const item of items) {
        if (!Boolean(item.trackInventory) || Boolean(item.usesIngredients))
          continue;
        const [shadowRows] = await conn.query<RowDataPacket[]>(
          item.variantId
            ? `SELECT id FROM ingredient WHERE shadowVariantId = ?`
            : `SELECT id FROM ingredient WHERE shadowProductId = ?`,
          [item.variantId ? item.variantId : item.productId],
        );
        const shadow = shadowRows[0];
        let before = 0;
        if (shadow) {
          const [beforeRows] = await conn.query<RowDataPacket[]>(
            `SELECT stockQuantity FROM outletingredientstock WHERE outletId = ? AND ingredientId = ?`,
            [outletId, shadow.id],
          );
          before = (beforeRows[0]?.stockQuantity as number | undefined) ?? 0;
        }
        if (before <= 0) {
          restockNotifyTargets.push({
            productId: item.productId as number,
            variantId: item.variantId as number | null,
          });
        }
      }
    }
    // The actual stock adjustment (Phase A: shadow or real recipe, every
    // product/variant now resolves through consumeForOrderItems) - same
    // trigger points as before: the pending->confirmed decrement
    // (direction -1) and every cancel-restock (direction 1, but only when
    // this specific order actually consumed stock in the first place).
    if (direction === -1) {
      // The order row is locked by the status CAS that got us here, so nothing
      // else touches this order's consumption until this transaction ends.
      const consumedRows: ConsumedRow[] = [];
      // A LEGACY order (no record) keeps the old toggle rule (F12 applies to
      // new orders only): the toggle off takes nothing, plain lines included.
      const { recorded: hasRecord } = await this.readConsumptionState(
        conn,
        ctx.shopId,
        orderId,
      );
      const consumed = await this.productsService.consumeForOrderItems(
        conn,
        ctx.shopId,
        outletId,
        items.map((item) => ({
          productId: item.productId as number,
          variantId: item.variantId as number | null,
          quantity: item.quantity as number,
        })),
        -1,
        {
          throwOnInsufficientStock: false,
          actorUserId: ctx.userId,
          collect: consumedRows,
          legacyOrder: !hasRecord,
        },
      );
      // An order created before the stock record existed (consumptionRecordedAt
      // NULL) reaches confirm with nothing consumed yet (deferred channel,
      // still pending), so the record can start here and be complete: it is
      // opted in now. COALESCE keeps the creation-time stamp of a newer order.
      // Written even when `consumed` is false (toggle off): "this order took
      // nothing" is then a recorded fact and a later cancel/return restocks
      // nothing, instead of reading as LEGACY.
      await this.productsService.recordOrderConsumption(
        conn,
        ctx.shopId,
        orderId,
        consumedRows,
      );
      await conn.query(
        `UPDATE \`order\` SET consumptionRecordedAt = COALESCE(consumptionRecordedAt, ?),
                              ingredientsConsumedAt = IF(?, ?, ingredientsConsumedAt)
         WHERE id = ? AND shopId = ?`,
        [new Date(), consumed ? 1 : 0, new Date(), orderId, ctx.shopId],
      );
      return;
    }

    const state = await this.readConsumptionState(conn, ctx.shopId, orderId);
    let restocked = false;
    if (state.recorded) {
      const released = await this.productsService.releaseOrderConsumption(
        conn,
        {
          shopId: ctx.shopId,
          outletId,
          orderId,
          actorUserId: ctx.userId,
          movementType: 'CONSUMED',
        },
      );
      restocked = released.length > 0;
    } else if (state.consumed) {
      // LEGACY (no record): restock from the recipe as it reads now.
      await this.productsService.consumeForOrderItems(
        conn,
        ctx.shopId,
        outletId,
        items.map((item) => ({
          productId: item.productId as number,
          variantId: item.variantId as number | null,
          quantity: item.quantity as number,
        })),
        1,
        { throwOnInsufficientStock: false, actorUserId: ctx.userId },
      );
      restocked = true;
    }
    // Back-in-stock subscribers are told only once stock has really come back.
    // Before the record this fired whenever a cancel ran, whether or not
    // anything had been consumed (a cancel of an order that took nothing
    // announced a restock that never happened).
    if (restocked) {
      for (const target of restockNotifyTargets) {
        this.notifySubscriptionsService
          .triggerForProduct(
            ctx.shopId,
            target.productId,
            target.variantId ?? undefined,
          )
          .catch(() => {});
      }
    }
  }

  // Batch-loads orderitem + the latest paymenttransaction per order — same
  // shape orderInclude used to fetch in one Prisma nested include (list/
  // status-transition responses; see loadOrderDetailWithRelations for the
  // richer single-order variant).
  private async loadOrdersWithRelations(
    ids: number[],
  ): Promise<Map<number, AssembledOrder>> {
    const result = new Map<number, AssembledOrder>();
    if (ids.length === 0) return result;
    const idList = ids.map(() => '?').join(', ');
    const [orders, items, payments, assignments, waiting] = await Promise.all([
      this.db.query<
        (OrderRow & { cashCollectedByName: string | null } & RowDataPacket)[]
      >(
        `SELECT o.*, ${effectiveOrderSourceSql('o')} AS effectiveSource,
                COALESCE(u.name, CONCAT('Driver ', d.name)) AS cashCollectedByName,
                cu.name AS createdByName,
                (SELECT JSON_OBJECT('udoraShopId', ui.udoraShopId, 'name',
                   COALESCE(NULLIF(TRIM(l.displayName), ''), NULLIF(TRIM(l.udoraShopName), ''), CONCAT('Udora shop ', ui.udoraShopId)),
                   'managedInUdora', NOT (COALESCE(l.status = 'linked' AND l.writeBackEnabled = 1 AND uc.status = 'active', FALSE)))
                  FROM udoraorderinfo ui
                  LEFT JOIN udorashoplink l ON l.id = (SELECT l2.id FROM udorashoplink l2 WHERE l2.shopId = ui.shopId AND l2.udoraShopId = ui.udoraShopId
                                                        ORDER BY l2.status = 'linked' DESC, l2.id DESC LIMIT 1)
                  LEFT JOIN udoraconnection uc ON uc.id = l.udoraConnectionId
                 WHERE ui.orderId = o.id AND ui.shopId = o.shopId LIMIT 1) AS udoraShopJson
         FROM \`order\` o LEFT JOIN user u ON u.id = o.cashCollectedBy
         LEFT JOIN driver d ON d.id = o.cashCollectedByDriverId AND d.shopId = o.shopId
         LEFT JOIN user cu ON cu.id = o.createdByUserId AND cu.shopId = o.shopId
         WHERE o.id IN (${idList})`,
        ids,
      ),
      this.db.query<(OrderitemRow & RowDataPacket)[]>(
        `SELECT * FROM orderitem WHERE orderId IN (${idList})`,
        ids,
      ),
      this.loadLatestPaymentTransactions(ids),
      loadDeliveryAssignments(this.db, ids),
      loadMarketplaceWaiting(this.db, ids),
    ]);
    const itemsByOrder = new Map<number, AssembledOrderItem[]>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }
    for (const o of await attachRegion(this.db, orders)) {
      result.set(o.id, {
        ...o,
        orderitem: itemsByOrder.get(o.id) ?? [],
        paymenttransaction: payments.get(o.id) ?? [],
        deliveryAssignment: assignments.get(o.id) ?? null,
        marketplace: waiting.get(o.id) ?? null,
      });
    }
    return result;
  }

  // Product photos for the cards of the order list; other callers do not need them.
  private async attachThumbnails(
    shopId: number,
    orders: Map<number, AssembledOrder>,
  ) {
    const items = [...orders.values()].flatMap((o) => o.orderitem);
    const ids = [...new Set(items.map((i) => i.productId))].filter(Boolean);
    if (ids.length === 0) return;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, thumbnail FROM product WHERE shopId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
      [shopId, ...ids],
    );
    const byId = new Map(
      rows.map((r) => [r.id as number, r.thumbnail as string]),
    );
    for (const item of items) {
      const thumbnail = byId.get(item.productId);
      if (thumbnail) item.product = { thumbnail };
    }
  }

  // Richer variant used only by the single-order detail endpoint (the order
  // detail modal) — product thumbnails for item images and the latest
  // payment transaction for payment-mode display, plus externaldelivery/
  // ordernote/surveyresponse. Kept separate from loadOrdersWithRelations so
  // list/status-transition responses don't carry the extra joins.
  private async loadOrderDetailWithRelations(
    id: number,
  ): Promise<AssembledOrderDetail> {
    const [
      orderRows,
      items,
      payments,
      externalDeliveryRows,
      noteRows,
      surveyRows,
    ] = await Promise.all([
      this.db.query<
        (OrderRow & { cashCollectedByName: string | null } & RowDataPacket)[]
      >(
        `SELECT o.*, ${effectiveOrderSourceSql('o')} AS effectiveSource,
                COALESCE(u.name, CONCAT('Driver ', d.name)) AS cashCollectedByName,
                  cu.name AS createdByName,
                  (SELECT JSON_OBJECT('udoraShopId', ui.udoraShopId, 'name',
                   COALESCE(NULLIF(TRIM(l.displayName), ''), NULLIF(TRIM(l.udoraShopName), ''), CONCAT('Udora shop ', ui.udoraShopId)),
                   'managedInUdora', NOT (COALESCE(l.status = 'linked' AND l.writeBackEnabled = 1 AND uc.status = 'active', FALSE)))
                  FROM udoraorderinfo ui
                  LEFT JOIN udorashoplink l ON l.id = (SELECT l2.id FROM udorashoplink l2 WHERE l2.shopId = ui.shopId AND l2.udoraShopId = ui.udoraShopId
                                                        ORDER BY l2.status = 'linked' DESC, l2.id DESC LIMIT 1)
                  LEFT JOIN udoraconnection uc ON uc.id = l.udoraConnectionId
                 WHERE ui.orderId = o.id AND ui.shopId = o.shopId LIMIT 1) AS udoraShopJson
           FROM \`order\` o LEFT JOIN user u ON u.id = o.cashCollectedBy
           LEFT JOIN driver d ON d.id = o.cashCollectedByDriverId AND d.shopId = o.shopId
           LEFT JOIN user cu ON cu.id = o.createdByUserId AND cu.shopId = o.shopId
           WHERE o.id = ?`,
        [id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT oi.*, p.thumbnail AS productThumbnail
           FROM orderitem oi JOIN product p ON p.id = oi.productId
           WHERE oi.orderId = ?`,
        [id],
      ),
      this.loadLatestPaymentTransactions([id]),
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM externaldelivery WHERE orderId = ?`,
        [id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT on1.*, u.id AS authorId, u.name AS authorName
           FROM ordernote on1 JOIN user u ON u.id = on1.authorUserId
           WHERE on1.orderId = ?
           ORDER BY on1.createdAt DESC`,
        [id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM surveyresponse WHERE orderId = ?`,
        [id],
      ),
    ]);
    const [order] = await attachRegion(this.db, orderRows);
    const [assignments, waiting] = await Promise.all([
      loadDeliveryAssignments(this.db, [id]),
      loadMarketplaceWaiting(this.db, [id]),
    ]);
    return {
      ...order,
      deliveryAssignment: assignments.get(id) ?? null,
      marketplace: waiting.get(id) ?? null,
      orderitem: items.map((i) => ({
        ...(i as unknown as OrderitemRow),
        product: { thumbnail: i.productThumbnail as string },
      })),
      paymenttransaction: payments.get(id) ?? [],
      externaldelivery: externalDeliveryRows[0] ?? null,
      ordernote: noteRows.map((n) => ({
        id: n.id,
        orderId: n.orderId,
        authorUserId: n.authorUserId,
        note: n.note,
        createdAt: n.createdAt,
        author: { id: n.authorId, name: n.authorName },
      })),
      surveyresponse: surveyRows[0] ?? null,
    };
  }

  // Deterministic "one row per order" resolution of the most recent
  // paymenttransaction — a plain MAX(createdAt) GROUP BY can return more
  // than one row per order on a createdAt tie, so this ties-breaks on id
  // too via a correlated subquery, matching Prisma's own take:1 exactness.
  private async loadLatestPaymentTransactions(
    orderIds: number[],
  ): Promise<Map<number, RowDataPacket[]>> {
    const result = new Map<number, RowDataPacket[]>();
    if (orderIds.length === 0) return result;
    const idList = orderIds.map(() => '?').join(', ');
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT pt.* FROM paymenttransaction pt
       WHERE pt.orderId IN (${idList})
         AND pt.id = (
           SELECT pt2.id FROM paymenttransaction pt2
           WHERE pt2.orderId = pt.orderId
           ORDER BY pt2.createdAt DESC, pt2.id DESC
           LIMIT 1
         )`,
      orderIds,
    );
    for (const row of rows) {
      result.set(row.orderId as number, [row]);
    }
    return result;
  }

  private toResponse(order: AssembledOrder) {
    return {
      // order.attributionJson holds click ids / fbp / fbc / user agent: it never
      // rides along in a list or status response. The order DETAIL gets a
      // narrowed view of it (toDetailResponse).
      ...stripAttribution(order),
      // Where the order came from: the stored value, or for an older row the one
      // derived by effectiveOrderSourceSql in the loaders. Never NULL here.
      source: ((order as { effectiveSource?: string | null }).effectiveSource ??
        'website') as OrderSource,
      effectiveSource: undefined,
      // A Udora order: which linked Udora shop it came from ("Udora · <name>").
      // null for every other order (and a Udora order from before the record).
      udoraShop: udoraShopOf(order),
      udoraShopJson: undefined,
      deliveryFee: trimDecimal(order.deliveryFee),
      taxAmount: trimDecimal(order.taxAmount),
      discountAmount: trimDecimal(order.discountAmount),
      giftCardAmount: trimDecimal(order.giftCardAmount),
      storeCreditAmount: trimDecimal(order.storeCreditAmount),
      total: trimDecimal(order.total),
      orderitem: order.orderitem.map((i) => ({
        ...i,
        priceAtPurchase: trimDecimal(i.priceAtPurchase),
        autoDiscountAmount: trimDecimal(i.autoDiscountAmount),
        marketplaceDiscountAmount: trimDecimal(i.marketplaceDiscountAmount),
      })),
      paymenttransaction: order.paymenttransaction.map((p) => ({
        ...p,
        amount: trimDecimal(p.amount as string),
      })),
    };
  }

  private toDetailResponse(order: AssembledOrderDetail) {
    return {
      ...this.toResponse(order),
      externaldelivery: order.externaldelivery
        ? {
            ...order.externaldelivery,
            price: trimDecimal(order.externaldelivery.price as string),
            codAmount:
              order.externaldelivery.codAmount === null ||
              order.externaldelivery.codAmount === undefined
                ? null
                : trimDecimal(order.externaldelivery.codAmount as string),
            // The points sent to Slider (the customer's pin among them) are
            // shown only in the Slider tracking popup, whose first load is
            // access-logged; the order detail does not carry them.
            pickupLat: undefined,
            pickupLng: undefined,
            dropoffLat: undefined,
            dropoffLng: undefined,
          }
        : null,
      ordernote: order.ordernote,
      surveyresponse: order.surveyresponse,
      // MKT-14: the Source card. Null = unknown (never recorded), which the
      // admin renders as "Not recorded", distinct from an explicit direct visit.
      attribution: attributionAdminView(order.attributionJson),
    };
  }
}
