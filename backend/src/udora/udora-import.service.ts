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
import type {
  ChannelconnectionRow,
  ChannelorderRow,
  UdoraorderinfoRow,
  UdorastoreRow,
} from '../db/types';
import {
  deliveryWindow,
  isUdoraCancelledStatus,
  orderTypeFor,
  udoraNotes,
  udoraStatusLabel,
  type UdoraOrderData,
} from './udora-order-mapper';

const logger = createLogger('UdoraImport');

export const UDORA_CARRIER_ROLE = 'udora_item';

export type UdoraImportOutcome =
  'created' | 'refreshed' | 'unchanged' | 'duplicate' | 'cancelled' | 'skipped';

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
// channelorder (provider 'udora'). Amounts are frozen exactly as Udora reports
// them (each line's cost x count; the order total is their sum because Udora's
// order has no total of its own); nothing is re-priced, no tax or delivery fee is
// invented (both stay NULL: unknown). No stock is taken in v1 (the order is
// recorded as having consumed nothing). The link starts in 'pending_acceptance'
// so the marketplace sweep's "still waiting" alert covers it, and moves to
// 'accepted' when the Requital order is confirmed.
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
    connectionId: number,
    udoraOrderId: number,
  ): Promise<ChannelorderRow | null> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ? AND provider = 'udora'`,
      [connectionId, String(udoraOrderId)],
    );
    return rows[0] ?? null;
  }

  async upsert(
    conn: ChannelconnectionRow,
    store: UdorastoreRow,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    // The Udora shop in the order must be the one this connection is bound to.
    if (store.udoraShopId === null || d.shopId !== store.udoraShopId)
      return 'skipped';
    const link = await this.findLink(conn.id, d.id);
    if (link) return this.refresh(conn, link, d);
    if (isUdoraCancelledStatus(d.status)) return 'skipped';
    return this.create(conn, d);
  }

  private async shopTimezone(shopId: number): Promise<string> {
    const r = await this.db.query<RowDataPacket[]>(
      `SELECT timezone FROM shop WHERE id = ?`,
      [shopId],
    );
    return (r[0]?.timezone as string | null) || 'Asia/Dubai';
  }

  async create(
    conn: ChannelconnectionRow,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    // Pool reads before the transaction (nested-pool rule).
    const plan = await this.planLines(conn.shopId, d);
    const customerId = await this.resolveCustomer(
      conn.shopId,
      d.user.name,
      d.user.phone,
    );
    const tz = await this.shopTimezone(conn.shopId);
    const win = deliveryWindow(d, tz);
    const receiver = this.receiverOf(d);
    const accepted = d.status !== 1;
    const alertTo = accepted
      ? null
      : await this.notifications.resolveMerchantAlertRecipient(
          conn.shopId,
          conn.outletId,
        );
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
            conn.shopId,
            conn.id,
            conn.outletId,
            String(d.id),
            clip(String(d.id), 64),
            accepted ? 'accepted' : 'pending_acceptance',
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
      const [res] = await withShopOrderNumber(
        c,
        conn.shopId,
        (shopOrderNumber) =>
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
                conn.shopId,
                conn.outletId,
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
                accepted ? 'confirmed' : 'pending',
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
      await this.recordUnmapped(c, conn.shopId, channelOrderId, d, plan);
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
          conn.shopId,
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
      // "New Udora order waiting": WhatsApp to the outlet, email fallback. One
      // per link (idempotency key), committed with the import.
      if (!accepted) {
        await this.jobs.enqueue(
          conn.shopId,
          'send_merchant_whatsapp_alert',
          {
            to: alertTo,
            body: `New Udora order ${d.id} is waiting to be accepted. Open Requital to accept or cancel it.`,
          },
          `udora:co:${channelOrderId}:new`,
          { tx: c },
        );
      }
      return { orderId, channelOrderId };
    });
    if (created === null) return 'duplicate';
    await this.audit.log(
      { shopId: conn.shopId, actorUserId: null, actorLabel: 'Udora' },
      {
        action: 'udora.order_imported',
        entityType: 'order',
        entityId: created.orderId,
        after: { udoraOrderId: d.id },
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
  // first imported. What changes: Udora's status and photos, and contact details
  // Udora withheld at import are filled in (never overwriting a value already
  // there). A cancelled status cancels the Requital order (no write-back).
  async refresh(
    conn: ChannelconnectionRow,
    link: ChannelorderRow,
    d: UdoraOrderData,
  ): Promise<UdoraImportOutcome> {
    if (link.orderId === null) return 'skipped';
    const receiver = this.receiverOf(d);
    const customerId = await this.resolveCustomer(
      conn.shopId,
      d.user.name,
      d.user.phone,
    );
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE udoraorderinfo SET udoraStatus = ?, photoBeforeUrl = COALESCE(?, photoBeforeUrl),
                photoAfterUrl = COALESCE(?, photoAfterUrl), updatedAt = ?,
                recipientName = IF(? = 1, NULL, recipientName)
          WHERE channelOrderId = ? AND shopId = ?`,
        [
          d.status,
          d.photoBeforeUrl,
          d.photoAfterUrl,
          new Date(),
          receiver.phone ? 1 : 0,
          link.id,
          conn.shopId,
        ],
      );
      await c.query(
        `UPDATE channelorder SET externalStatus = ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [
          clip(udoraStatusLabel(d.status), 32),
          new Date(),
          link.id,
          conn.shopId,
        ],
      );
      const phone = clip(d.user.phone ?? '', 191);
      if (phone) {
        await c.query(
          `UPDATE \`order\` SET customerPhone = ? WHERE id = ? AND shopId = ? AND customerPhone = ''`,
          [phone, link.orderId, conn.shopId],
        );
      }
      if (customerId !== null) {
        await c.query(
          `UPDATE \`order\` SET customerId = ? WHERE id = ? AND shopId = ? AND customerId IS NULL`,
          [customerId, link.orderId, conn.shopId],
        );
      }
      if (receiver.name && receiver.phone) {
        await c.query(
          `UPDATE \`order\` SET receiverName = ?, receiverPhone = ?
            WHERE id = ? AND shopId = ? AND receiverName IS NULL AND receiverPhone IS NULL`,
          [receiver.name, receiver.phone, link.orderId, conn.shopId],
        );
      }
    });
    if (isUdoraCancelledStatus(d.status)) {
      return (await this.cancelFromUdora(conn, link))
        ? 'cancelled'
        : 'refreshed';
    }
    return 'refreshed';
  }

  // Cancelled on Udora (by the customer or the system). The Requital order is
  // cancelled through the ordinary cancel path as the channel (channelDesk), so
  // nothing is written back. An echo of our own refuse finds it cancelled: no-op.
  async cancelFromUdora(
    conn: ChannelconnectionRow,
    link: ChannelorderRow,
  ): Promise<boolean> {
    await this.db.execute(
      `UPDATE udoraorderinfo SET cancelledOnUdoraAt = COALESCE(cancelledOnUdoraAt, ?) WHERE channelOrderId = ? AND shopId = ?`,
      [new Date(), link.id, conn.shopId],
    );
    await this.db.execute(
      `UPDATE channelorder SET state = 'cancelled_upstream', externalStatus = 'Cancelled', updatedAt = ?
        WHERE id = ? AND shopId = ? AND state IN ('pending_acceptance', 'accepted')`,
      [new Date(), link.id, conn.shopId],
    );
    if (link.orderId === null) return false;
    const o = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [link.orderId, conn.shopId],
    );
    if (!o[0] || o[0].status === 'cancelled' || o[0].status === 'delivered')
      return false;
    try {
      await this.ingestion.cancelOrderOfClosedLink(link.id, conn.shopId);
    } catch (e) {
      if (!(e instanceof BadRequestException || e instanceof ConflictException))
        throw e;
      return false;
    }
    return true;
  }

  // Completed on Udora. Recorded; an order already out for delivery in Requital
  // is moved to delivered as the channel (no write-back, so no echo). Any other
  // state is left for staff (the panel says "Completed on Udora").
  async finishedOnUdora(
    conn: ChannelconnectionRow,
    link: ChannelorderRow,
  ): Promise<void> {
    await this.db.execute(
      `UPDATE udoraorderinfo SET finishedOnUdoraAt = COALESCE(finishedOnUdoraAt, ?), udoraStatus = 3 WHERE channelOrderId = ? AND shopId = ?`,
      [new Date(), link.id, conn.shopId],
    );
    await this.db.execute(
      `UPDATE channelorder SET externalStatus = 'Completed', updatedAt = ? WHERE id = ? AND shopId = ?`,
      [new Date(), link.id, conn.shopId],
    );
    if (link.orderId === null) return;
    const o = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [link.orderId, conn.shopId],
    );
    if (o[0]?.status !== 'out_for_delivery') return;
    try {
      const ctx = await this.ingestion.systemContext(conn.shopId);
      await this.orders.updateStatus(
        ctx,
        link.orderId,
        { status: 'delivered' },
        { channelDesk: true },
      );
    } catch (e) {
      logger.warn('could not mark a Udora-completed order delivered', {
        channelOrderId: link.id,
        error: e instanceof Error ? e.message.slice(0, 200) : String(e),
      });
    }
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
