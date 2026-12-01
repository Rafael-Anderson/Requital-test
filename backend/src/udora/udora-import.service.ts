import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { createLogger } from '../common/logging/logger';
import { withTrackingToken } from '../common/token-hash';
import { minorToDecimal } from '../drivers/cash';
import { withShopOrderNumber } from '../orders/order-number';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { OrdersService } from '../orders/orders.service';
import {
  ChannelIngestionService,
  clip,
} from '../channels/channel-ingestion.service';
import { ChannelParseError } from '../channels/channel.types';
import type { ChannelorderRow, UdoraorderinfoRow } from '../db/types';
import {
  deliveryWindow,
  isUdoraCancelledStatus,
  mirroredRequitalStatus,
  orderTypeFor,
  udoraStatusRank,
  udoraNotes,
  udoraStatusLabel,
  type UdoraOrderData,
} from './udora-order-mapper';
import {
  linkDisplayName,
  type UdoraLinkContext,
} from './udora-connections.service';

// Requital's forward path (orders/constants.ts STATUS_ORDER). The mirror only
// ever moves an order forward along it.
const FORWARD = [
  'pending',
  'confirmed',
  'preparing',
  'out_for_delivery',
  'delivered',
] as const;
type Forward = (typeof FORWARD)[number];
// An order seen for the first time is created directly at Udora's status.
function initialStatus(udoraStatus: number): Forward {
  const m = mirroredRequitalStatus(udoraStatus);
  return m === null || m === 'cancelled' ? 'pending' : m;
}
// A new-order alert is only for an order Udora created this recently: anything
// older is history the first sync brought in.
const NEW_ORDER_ALERT_MAX_AGE_MS = 60 * 60_000;

const logger = createLogger('UdoraImport');

export const UDORA_CARRIER_ROLE = 'udora_item';

export type UdoraImportOutcome =
  | 'created'
  | 'refreshed'
  | 'unchanged'
  | 'duplicate'
  | 'cancelled'
  | 'skipped'
  | 'historic';

interface PlannedLine {
  productId: number;
  variantId: number | null;
  mapped: boolean;
}

export interface UdoraLineDetail {
  externalItemId: string;
  offerId: string | null;
  productId: number | null;
  price: string | null;
  discountPercent: number | null;
  vat: string | null;
  orderItemId: number;
  mapped: boolean;
}

// Imports a Udora order as an ordinary Requital order linked through
// channelorder (provider 'udora', on the shop's anchor connection) and records
// which linked Udora shop it came from (udoraorderinfo.udoraShopId). Amounts are
// frozen exactly as Udora reports them (each line's cost x count; the order
// total is their sum because Udora's order has no total of its own); nothing is
// re-priced, no tax or delivery fee is invented (both stay NULL: unknown), and an
// order in another currency than the shop's is parked, never converted. No
// stock is taken in v1.
//
// Status (theory review A1): Requital FOLLOWS Udora. A new order is created at
// Udora's status; later Udora statuses move it forward (accepted, handed over,
// completed, cancelled), as the channel, so nothing is written back. Only a
// linked shop with write-back ON lets Requital drive acceptance: its New orders
// wait in 'pending_acceptance' (with the new-order alert and the sweep's
// reminder). In read-only mode a New order is 'imported': no alert, no reminder.
@Injectable()
export class UdoraImportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly currencyRates: CurrencyRatesService,
    private readonly audit: AuditLogService,
    private readonly ingestion: ChannelIngestionService,
    private readonly orders: OrdersService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  // The shop's hidden placeholder for a Udora line with no product mapping yet.
  async ensureCarrier(shopId: number): Promise<number> {
    const find = async () => {
      const r = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM product WHERE shopId = ? AND systemRole = ? ORDER BY id LIMIT 1`,
        [shopId, UDORA_CARRIER_ROLE],
      );
      return r[0]?.id as number | undefined;
    };
    const existing = await find();
    if (existing) return existing;
    try {
      await this.db.execute(
        `INSERT INTO product (shopId, name, price, thumbnail, sku, slug, status, trackInventory, systemRole)
         VALUES (?, 'Udora item', 0, '', '__udora-item', '__udora-item', 'Unavailable', 0, ?)`,
        [shopId, UDORA_CARRIER_ROLE],
      );
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
    const id = await find();
    if (!id) throw new Error('could not create the Udora item placeholder');
    return id;
  }

  private async planLines(
    shopId: number,
    d: UdoraOrderData,
  ): Promise<PlannedLine[]> {
    const ids = [...new Set(d.lines.map((l) => l.externalItemId))];
    const maps = await this.db.query<RowDataPacket[]>(
      `SELECT m.externalItemId, m.productId, m.variantId
         FROM channelitemmapping m
         JOIN product p ON p.id = m.productId AND p.shopId = m.shopId
         LEFT JOIN productvariant v ON v.id = m.variantId AND v.productId = m.productId
        WHERE m.shopId = ? AND m.provider = 'udora'
          AND m.externalItemId IN (${ids.map(() => '?').join(', ')})
          AND (m.variantId IS NULL OR v.id IS NOT NULL)`,
      [shopId, ...ids],
    );
    const byId = new Map(maps.map((m) => [m.externalItemId as string, m]));
    const carrier = d.lines.some((l) => !byId.has(l.externalItemId))
      ? await this.ensureCarrier(shopId)
      : null;
    return d.lines.map((l) => {
      const m = byId.get(l.externalItemId);
      return m
        ? {
            productId: m.productId as number,
            variantId: (m.variantId as number | null) ?? null,
            mapped: true,
          }
        : { productId: carrier!, variantId: null, mapped: false };
    });
  }

  // THIS shop only, exact phone; created only with a phone (customer.phone is NOT
  // NULL). Never merges across shops, never overwrites a matched customer. Udora
  // withholds phones while an order is New, so this often finds nothing at
  // import; refresh() fills it in once Udora sends the phone.
  async resolveCustomer(
    shopId: number,
    name: string | null,
    phone: string | null,
  ): Promise<number | null> {
    if (!phone) return null;
    const found = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM customer WHERE shopId = ? AND phone = ? LIMIT 1`,
      [shopId, phone],
    );
    if (found[0]) return found[0].id as number;
    try {
      const res = await this.db.execute(
        `INSERT INTO customer (shopId, name, phone, email) VALUES (?, ?, ?, NULL)`,
        [shopId, clip(name ?? '', 191), clip(phone, 191)],
      );
      return res.insertId;
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const again = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM customer WHERE shopId = ? AND phone = ? LIMIT 1`,
        [shopId, phone],
      );
      return (again[0]?.id as number | undefined) ?? null;
    }
  }

  // The receiver pair is written together or not at all. A recipient who is the
  // customer is no receiver. A recipient whose phone Udora still withholds is
  // kept by name on the Udora panel until the phone arrives.
  private receiverOf(d: UdoraOrderData): {
    name: string | null;
    phone: string | null;
    pendingName: string | null;
  } {
    const r = d.recipient;
    const sameAsUser =
      !!r.name &&
      !!d.user.name &&
      r.name.trim().toLowerCase() === d.user.name.trim().toLowerCase() &&
      (!r.phone || !d.user.phone || r.phone === d.user.phone);
    if (!r.name || sameAsUser)
      return { name: null, phone: null, pendingName: null };
    if (r.phone)
      return {
        name: clip(r.name, 191),
        phone: clip(r.phone, 191),
        pendingName: null,
      };
    return { name: null, phone: null, pendingName: clip(r.name, 191) };
  }

  async findLink(
    anchorId: number,
    udoraOrderId: number,
  ): Promise<ChannelorderRow | null> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ? AND provider = 'udora'`,
      [anchorId, String(udoraOrderId)],
    );
    return rows[0] ?? null;
  }

  // One order Udora gave us for a linked shop: create it, or refresh the one we
  // have. An order of another Udora shop than the link's is never imported.
  async upsert(
    lctx: UdoraLinkContext,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    if (d.shopId !== lctx.link.udoraShopId) return 'skipped';
    const link = await this.findLink(lctx.anchor.id, d.id);
    if (link) return this.refresh(lctx, link, d);
    if (isUdoraCancelledStatus(d.status)) return 'skipped';
    // Import horizon (A3): a finished order from before the shop was linked
    // (minus 24 hours) is history and is never imported; an OPEN order always is.
    if (d.status === 3) {
      const from = lctx.link.importFrom;
      if (!d.createdAt || (from && d.createdAt < new Date(from))) {
        return 'historic';
      }
    }
    return this.create(lctx, d);
  }

  private async shopSettings(
    shopId: number,
  ): Promise<{ timezone: string; currency: string | null }> {
    const r = await this.db.query<RowDataPacket[]>(
      `SELECT timezone, currency FROM shop WHERE id = ?`,
      [shopId],
    );
    return {
      timezone: (r[0]?.timezone as string | null) || 'Asia/Dubai',
      currency: (r[0]?.currency as string | null) ?? null,
    };
  }

  async create(
    lctx: UdoraLinkContext,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    const { link: shopLink, anchor } = lctx;
    const shopId = anchor.shopId;
    const outletId = shopLink.outletId;
    // Pool reads before the transaction (nested-pool rule).
    const settings = await this.shopSettings(shopId);
    // A5: never silently convert. An order in another currency than the shop
    // sells in is parked (the inbox row goes to review) and the shop's card says why.
    if (settings.currency && d.currency !== settings.currency) {
      await this.db.execute(
        `UPDATE udorashoplink SET lastError = ?, updatedAt = ? WHERE id = ?`,
        [
          clip(
            `Udora order ${d.id} is in ${d.currency} but this shop sells in ${settings.currency}. It was not imported.`,
            500,
          ),
          new Date(),
          shopLink.id,
        ],
      );
      throw new ChannelParseError(
        `Udora order ${d.id} is in ${d.currency}, the shop sells in ${settings.currency}: parked for review, not converted`,
      );
    }
    const plan = await this.planLines(shopId, d);
    const customerId = await this.resolveCustomer(
      shopId,
      d.user.name,
      d.user.phone,
    );
    const win = deliveryWindow(d, settings.timezone);
    const receiver = this.receiverOf(d);
    const status = initialStatus(d.status);
    const isNew = d.status === 1;
    // Only a write-back shop drives acceptance in Requital.
    const awaitsAcceptance = isNew && !!shopLink.writeBackEnabled;
    const fresh =
      !!d.createdAt &&
      Date.now() - d.createdAt.getTime() <= NEW_ORDER_ALERT_MAX_AGE_MS;
    const sendAlert = awaitsAcceptance && fresh;
    const alertTo = sendAlert
      ? await this.notifications.resolveMerchantAlertRecipient(shopId, outletId)
      : null;
    const linkState = awaitsAcceptance
      ? 'pending_acceptance'
      : isNew
        ? 'imported'
        : 'accepted';
    const now = new Date();
    const created = await this.db.transaction(async (c) => {
      let channelOrderId: number;
      try {
        const [res] = await c.query(
          `INSERT INTO channelorder
             (shopId, connectionId, outletId, provider, externalOrderId, displayId, state, externalStatus,
              currency, canonical, payloadHash, receivedAt, updatedAt)
           VALUES (?, ?, ?, 'udora', ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
          [
            shopId,
            anchor.id,
            outletId,
            String(d.id),
            clip(String(d.id), 64),
            linkState,
            clip(udoraStatusLabel(d.status), 32),
            d.currency,
            createHash('sha256').update(JSON.stringify(d)).digest('hex'),
            now,
            now,
          ],
        );
        channelOrderId = (res as { insertId: number }).insertId;
      } catch (e) {
        if (isDuplicateKeyError(e)) return null;
        throw e;
      }
      const captured = await this.currencyRates.resolveForCapture(
        d.currency,
        c,
      );
      const [res] = await withShopOrderNumber(c, shopId, (shopOrderNumber) =>
        withTrackingToken((trackingToken) =>
          c.query(
            `INSERT INTO \`order\` (
               shopId, outletId, ingredientsConsumedAt, consumptionRecordedAt, customerId,
               customerName, customerPhone, customerEmail, customerAddress, area, deliveryNotes,
               receiverName, receiverPhone, receiverMessage, deliveryDate, deliveryTimeSlot,
               channel, source, orderType, paymentMethod, status, paymentStatus,
               deliveryFee, taxAmount, discountAmount, total, trackingToken, shopOrderNumber, currency,
               rateBaseCurrency, exchangeRate
             ) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, 'udora', 'udora', ?, 'udora', ?, 'paid',
                       NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
            [
              shopId,
              outletId,
              // No stock in v1: recorded as "consumed nothing" (a real answer).
              now,
              customerId,
              clip(d.user.name ?? '', 191),
              clip(d.user.phone ?? '', 191),
              clip(d.addressLines.join('\n'), 10000),
              udoraNotes(d) ? clip(udoraNotes(d), 10000) : null,
              receiver.name,
              receiver.phone,
              d.postcard ? clip(d.postcard, 2000) : null,
              win.date,
              win.slot,
              orderTypeFor(d.deliveryType),
              status,
              minorToDecimal(d.totalMinor, d.currency),
              trackingToken,
              shopOrderNumber,
              d.currency,
              captured?.rateBaseCurrency ?? null,
              captured?.exchangeRate ?? null,
            ],
          ),
        ),
      );
      const orderId = (res as { insertId: number }).insertId;
      const details = await this.insertLines(c, orderId, d, plan);
      await this.recordUnmapped(c, shopId, channelOrderId, d, plan);
      await c.query(
        `UPDATE channelorder SET orderId = ?, updatedAt = ? WHERE id = ?`,
        [orderId, now, channelOrderId],
      );
      await c.query(
        `INSERT INTO udoraorderinfo (channelOrderId, shopId, orderId, udoraOrderId, udoraShopId, udoraStatus, deliveryType,
           deliveryTimeType, deliveryFrom, deliveryTo, courierInfo, recipientName, photoBeforeUrl, photoAfterUrl, sourceHost,
           lineDetails, createdOnUdoraAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          channelOrderId,
          shopId,
          orderId,
          d.id,
          d.shopId,
          d.status,
          d.deliveryType,
          d.deliveryTimeType,
          d.deliveryFrom,
          d.deliveryTo,
          d.courierInfo,
          receiver.pendingName,
          d.photoBeforeUrl,
          d.photoAfterUrl,
          d.sourceHost,
          JSON.stringify(details),
          d.createdAt,
          now,
        ],
      );
      // "New Udora order waiting": only for a write-back shop (Requital accepts
      // it) and only for an order Udora created in the last hour (never for
      // history the first sync brings in). WhatsApp to the outlet, email
      // fallback; one per link (idempotency key), committed with the import.
      if (sendAlert) {
        await this.jobs.enqueue(
          shopId,
          'send_merchant_whatsapp_alert',
          {
            to: alertTo,
            body: `New Udora order ${d.id} (${clip(linkDisplayName(shopLink), 60)}) is waiting to be accepted. Open Requital to accept or cancel it.`,
          },
          `udora:co:${channelOrderId}:new`,
          { tx: c },
        );
      }
      return { orderId, channelOrderId };
    });
    if (created === null) return 'duplicate';
    await this.audit.log(
      { shopId, actorUserId: null, actorLabel: 'Udora' },
      {
        action: 'udora.order_imported',
        entityType: 'order',
        entityId: created.orderId,
        after: {
          udoraOrderId: d.id,
          udoraShopId: d.shopId,
          udoraStatus: d.status,
        },
      },
    );
    return 'created';
  }

  private async insertLines(
    c: PoolConnection,
    orderId: number,
    d: UdoraOrderData,
    plan: PlannedLine[],
  ): Promise<UdoraLineDetail[]> {
    const details: UdoraLineDetail[] = [];
    for (let i = 0; i < d.lines.length; i++) {
      const l = d.lines[i];
      const p = plan[i];
      const [res] = await c.query(
        `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase,
           autoDiscountAmount, unitCost, taxClassId, taxRate, taxAmount, note, marketplaceDiscountAmount)
         VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
        [
          orderId,
          p.productId,
          clip(l.name, 191),
          p.variantId,
          l.quantity,
          minorToDecimal(l.costMinor, d.currency),
        ],
      );
      details.push({
        externalItemId: l.externalItemId,
        offerId: l.offerId,
        productId: l.productId,
        price:
          l.priceMinor === null
            ? null
            : minorToDecimal(l.priceMinor, d.currency),
        discountPercent: l.discountPercent,
        vat: l.vat,
        orderItemId: (res as { insertId: number }).insertId,
        mapped: p.mapped,
      });
    }
    return details;
  }

  private async recordUnmapped(
    c: PoolConnection,
    shopId: number,
    channelOrderId: number,
    d: UdoraOrderData,
    plan: PlannedLine[],
  ) {
    const seen = new Set<string>();
    for (let i = 0; i < d.lines.length; i++) {
      if (plan[i].mapped || seen.has(d.lines[i].externalItemId)) continue;
      seen.add(d.lines[i].externalItemId);
      await c.query(
        `INSERT INTO channelunmappeditem (shopId, provider, externalItemId, externalName)
         VALUES (?, 'udora', ?, ?)
         ON DUPLICATE KEY UPDATE occurrences = occurrences + 1, lastSeenAt = CURRENT_TIMESTAMP(3),
           resolvedAt = NULL, externalName = COALESCE(VALUES(externalName), externalName)`,
        [shopId, d.lines[i].externalItemId, clip(d.lines[i].name, 255) || null],
      );
      await c.query(
        `INSERT IGNORE INTO channelorderunmapped (channelOrderId, unmappedItemId)
         SELECT ?, id FROM channelunmappeditem WHERE shopId = ? AND provider = 'udora' AND externalItemId = ?`,
        [channelOrderId, shopId, d.lines[i].externalItemId],
      );
    }
  }

  // A later look at an order already imported. Lines and amounts stay frozen as
  // first imported. What changes: Udora's status and photos; contact details
  // Udora withheld at import are filled in once it sends them (A2: never
  // overwriting a value already there, never with a blank); and the Requital
  // order FOLLOWS Udora's status forward (A1), as the channel, so nothing is
  // written back.
  async refresh(
    lctx: UdoraLinkContext,
    link: ChannelorderRow,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    const shopId = lctx.anchor.shopId;
    if (link.orderId === null) return 'skipped';
    const receiver = this.receiverOf(d);
    const customerId = await this.resolveCustomer(
      shopId,
      d.user.name,
      d.user.phone,
    );
    let effective: number | null = d.status;
    await this.db.transaction(async (c) => {
      const [cur] = await c.query<RowDataPacket[]>(
        `SELECT udoraStatus FROM udoraorderinfo WHERE channelOrderId = ? AND shopId = ? FOR UPDATE`,
        [link.id, shopId],
      );
      const stored = (cur[0]?.udoraStatus as number | null) ?? null;
      const rs = udoraStatusRank(stored);
      const rn = udoraStatusRank(d.status);
      // Never store an earlier status than the one we have (A1/A6).
      if (rs !== null && rn !== null && rn < rs) effective = stored;
      await c.query(
        `UPDATE udoraorderinfo SET udoraStatus = ?, photoBeforeUrl = COALESCE(?, photoBeforeUrl),
                photoAfterUrl = COALESCE(?, photoAfterUrl), lastCheckedAt = ?, updatedAt = ?,
                recipientName = IF(? = 1, NULL, recipientName),
                finishedOnUdoraAt = IF(? = 3, COALESCE(finishedOnUdoraAt, ?), finishedOnUdoraAt)
          WHERE channelOrderId = ? AND shopId = ?`,
        [
          effective,
          d.photoBeforeUrl,
          d.photoAfterUrl,
          new Date(),
          new Date(),
          receiver.phone ? 1 : 0,
          effective,
          new Date(),
          link.id,
          shopId,
        ],
      );
      await c.query(
        `UPDATE channelorder SET externalStatus = ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [clip(udoraStatusLabel(effective), 32), new Date(), link.id, shopId],
      );
      const phone = clip(d.user.phone ?? '', 191);
      if (phone) {
        await c.query(
          `UPDATE \`order\` SET customerPhone = ? WHERE id = ? AND shopId = ? AND customerPhone = ''`,
          [phone, link.orderId, shopId],
        );
      }
      if (customerId !== null) {
        await c.query(
          `UPDATE \`order\` SET customerId = ? WHERE id = ? AND shopId = ? AND customerId IS NULL`,
          [customerId, link.orderId, shopId],
        );
      }
      if (receiver.name && receiver.phone) {
        await c.query(
          `UPDATE \`order\` SET receiverName = ?, receiverPhone = ?
            WHERE id = ? AND shopId = ? AND receiverName IS NULL AND receiverPhone IS NULL`,
          [receiver.name, receiver.phone, link.orderId, shopId],
        );
      }
    });
    return (await this.mirror(lctx, link, effective))
      ? 'cancelled'
      : 'refreshed';
  }

  // Moves the Requital order forward to Udora's status, one ordinary step at a
  // time through OrdersService as the channel (channelDesk: no write-back, no
  // echo). Never backwards; a cancelled Udora order cancels it. Returns true when
  // it cancelled the order.
  async mirror(
    lctx: UdoraLinkContext,
    link: ChannelorderRow,
    udoraStatus: number | null,
  ): Promise<boolean> {
    const shopId = lctx.anchor.shopId;
    const target = mirroredRequitalStatus(udoraStatus);
    if (target === null || link.orderId === null) return false;
    if (target === 'cancelled') return this.cancelFromUdora(shopId, link);
    const goal = FORWARD.indexOf(target);
    for (let i = 0; i < FORWARD.length; i++) {
      const o = await this.db.query<RowDataPacket[]>(
        `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
        [link.orderId, shopId],
      );
      const current = FORWARD.indexOf(o[0]?.status as Forward);
      if (current < 0 || current >= goal) return false;
      try {
        const ctx = await this.ingestion.systemContext(shopId);
        await this.orders.updateStatus(
          ctx,
          link.orderId,
          { status: FORWARD[current + 1] },
          { channelDesk: true },
        );
      } catch (e) {
        logger.warn('could not follow the Udora status', {
          channelOrderId: link.id,
          udoraStatus,
          error: e instanceof Error ? e.message.slice(0, 200) : String(e),
        });
        return false;
      }
    }
    return false;
  }

  // Cancelled on Udora (by the customer or the system). The Requital order is
  // cancelled through the ordinary cancel path as the channel (channelDesk), so
  // nothing is written back. An echo of our own refuse finds it cancelled: no-op.
  async cancelFromUdora(
    shopId: number,
    link: ChannelorderRow,
  ): Promise<boolean> {
    await this.db.execute(
      `UPDATE udoraorderinfo SET cancelledOnUdoraAt = COALESCE(cancelledOnUdoraAt, ?) WHERE channelOrderId = ? AND shopId = ?`,
      [new Date(), link.id, shopId],
    );
    await this.db.execute(
      `UPDATE channelorder SET state = 'cancelled_upstream', externalStatus = 'Cancelled', updatedAt = ?
        WHERE id = ? AND shopId = ? AND state IN ('pending_acceptance', 'accepted', 'imported')`,
      [new Date(), link.id, shopId],
    );
    if (link.orderId === null) return false;
    const o = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [link.orderId, shopId],
    );
    if (!o[0] || o[0].status === 'cancelled' || o[0].status === 'delivered')
      return false;
    try {
      await this.ingestion.cancelOrderOfClosedLink(link.id, shopId);
    } catch (e) {
      if (!(e instanceof BadRequestException || e instanceof ConflictException))
        throw e;
      return false;
    }
    return true;
  }

  // Mapping an item later relinks the placeholder lines of orders already
  // imported (the line keeps the name Udora sold it under).
  async relinkMapped(
    shopId: number,
    externalItemId: string,
    productId: number,
    variantId: number | null,
  ): Promise<number> {
    const infos = await this.db.query<(UdoraorderinfoRow & RowDataPacket)[]>(
      `SELECT ui2.* FROM udoraorderinfo ui2
         JOIN channelorderunmapped cu ON cu.channelOrderId = ui2.channelOrderId
         JOIN channelunmappeditem ui ON ui.id = cu.unmappedItemId AND ui.shopId = ui2.shopId
        WHERE ui2.shopId = ? AND ui.provider = 'udora' AND ui.externalItemId = ? AND ui2.orderId IS NOT NULL`,
      [shopId, externalItemId],
    );
    const carrier = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE shopId = ? AND systemRole = ? LIMIT 1`,
      [shopId, UDORA_CARRIER_ROLE],
    );
    if (!carrier[0]) return 0;
    let n = 0;
    for (const info of infos) {
      const details = (
        Array.isArray(info.lineDetails) ? info.lineDetails : []
      ) as UdoraLineDetail[];
      const ids = details
        .filter((x) => x.externalItemId === externalItemId && !x.mapped)
        .map((x) => x.orderItemId);
      if (ids.length === 0) continue;
      await this.db.transaction(async (c) => {
        const [r] = await c.query(
          `UPDATE orderitem SET productId = ?, variantId = ?
            WHERE orderId = ? AND productId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
          [productId, variantId, info.orderId, carrier[0].id, ...ids],
        );
        n += (r as { affectedRows: number }).affectedRows;
        const next = details.map((x) =>
          x.externalItemId === externalItemId ? { ...x, mapped: true } : x,
        );
        await c.query(
          `UPDATE udoraorderinfo SET lineDetails = ? WHERE channelOrderId = ?`,
          [JSON.stringify(next), info.channelOrderId],
        );
        await c.query(
          `DELETE cu FROM channelorderunmapped cu JOIN channelunmappeditem ui ON ui.id = cu.unmappedItemId
            WHERE cu.channelOrderId = ? AND ui.shopId = ? AND ui.provider = 'udora' AND ui.externalItemId = ?`,
          [info.channelOrderId, shopId, externalItemId],
        );
      });
    }
    if (n > 0) logger.info('relinked udora lines', { shopId, lines: n });
    return n;
  }
}
