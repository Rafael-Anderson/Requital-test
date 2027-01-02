import { again, noteForBooks } from '../books/book-note';
import { findCustomerByPhone } from '../customers/customer-by-phone';
import { createHash } from 'crypto';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { createLogger } from '../common/logging/logger';
import { withTrackingToken } from '../common/token-hash';
import { minorToDecimal } from '../drivers/cash';
import { withShopOrderNumber } from '../orders/order-number';
import { markInvoicesSuperseded } from '../invoices/invoice-superseded';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { ChannelIngestionService, clip } from '../channels/channel-ingestion.service';
import { meaningfulVariantLabel } from '../common/variant-label';
import type {
  ChannelconnectionRow,
  ChannelorderRow,
  ShopifyorderinfoRow,
} from '../db/types';
import {
  isCashOnDelivery,
  mapPaymentStatus,
  type ShopifyOrderData,
} from './shopify-order-mapper';

const logger = createLogger('ShopifyImport');

export const SHOPIFY_CARRIER_ROLE = 'shopify_item';

export type ImportOutcome = 'created' | 'updated' | 'unchanged' | 'duplicate' | 'cancelled' | 'skipped';

interface PlannedLine {
  productId: number;
  variantId: number | null;
  mapped: boolean;
}

interface LineDetail {
  lineId: string;
  externalItemId: string;
  sku: string | null;
  imageUrl: string | null;
  orderItemId: number;
  mapped: boolean;
}

const dec = (minor: number | null, currency: string) =>
  minor === null ? null : minorToDecimal(minor, currency);

// The fields an "Updated in Shopify" badge is about. Payment and fulfilment
// status are deliberately NOT in it: the payment status is applied silently, and
// a fulfilment we created ourselves must not look like a Shopify-side change
// (echo of our own write-back).
export function contentHash(d: ShopifyOrderData): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        l: d.lines.map((l) => [l.externalItemId, l.title, l.variantTitle, l.quantity, l.unitPriceMinor, l.discountMinor, l.taxMinor]),
        t: d.totals,
        s: d.shipping,
        n: d.note,
        a: d.noteAttributes,
        c: [d.customer.name, d.customer.email, d.customer.phone],
      }),
    )
    .digest('hex');
}

// Never moves a Requital payment status backwards: an order staff marked paid
// (cash collected) stays paid when Shopify still says pending.
export function nextPaymentStatus(current: string, incoming: 'unpaid' | 'paid' | 'refunded'): string {
  const rank: Record<string, number> = { unpaid: 0, paid: 1, refunded: 2 };
  return (rank[incoming] ?? 0) > (rank[current] ?? 0) ? incoming : current;
}

// Imports a Shopify order as an ordinary Requital order, linked through
// channelorder (provider 'shopify', state 'imported'). Amounts are frozen
// exactly as Shopify reports them (never re-priced, no auto-discount, no shop
// tax rule). No stock is taken in v1: the order is recorded as having consumed
// nothing. No payment session, no Requital customer message.
@Injectable()
export class ShopifyImportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly currencyRates: CurrencyRatesService,
    private readonly audit: AuditLogService,
    private readonly ingestion: ChannelIngestionService,
  ) {}

  // The shop's hidden placeholder for a Shopify line with no product mapping yet.
  // Never Available, never tracked, filtered out of every product list by
  // systemRole (same mechanism as the custom-item carriers).
  async ensureCarrier(shopId: number): Promise<number> {
    const find = async () => {
      const r = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM product WHERE shopId = ? AND systemRole = ? ORDER BY id LIMIT 1`,
        [shopId, SHOPIFY_CARRIER_ROLE],
      );
      return r[0]?.id as number | undefined;
    };
    const existing = await find();
    if (existing) return existing;
    try {
      await this.db.execute(
        `INSERT INTO product (shopId, name, price, thumbnail, sku, slug, status, trackInventory, systemRole)
         VALUES (?, 'Shopify item', 0, '', '__shopify-item', '__shopify-item', 'Unavailable', 0, ?)`,
        [shopId, SHOPIFY_CARRIER_ROLE],
      );
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
    const id = await find();
    if (!id) throw new Error('could not create the Shopify item placeholder');
    return id;
  }

  // Mapped lines use their product (only while it still belongs to the shop);
  // everything else uses the placeholder and goes to the unmapped queue.
  private async planLines(shopId: number, d: ShopifyOrderData): Promise<PlannedLine[]> {
    const ids = [...new Set(d.lines.map((l) => l.externalItemId))];
    const maps = await this.db.query<RowDataPacket[]>(
      `SELECT m.externalItemId, m.productId, m.variantId
         FROM channelitemmapping m
         JOIN product p ON p.id = m.productId AND p.shopId = m.shopId
         LEFT JOIN productvariant v ON v.id = m.variantId AND v.productId = m.productId
        WHERE m.shopId = ? AND m.provider = 'shopify'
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
        ? { productId: m.productId as number, variantId: (m.variantId as number | null) ?? null, mapped: true }
        : { productId: carrier!, variantId: null, mapped: false };
    });
  }

  // Match in THIS shop only: exact phone, then exact email; else create (only
  // with a phone: customer.phone is NOT NULL). Never merges across shops, never
  // overwrites a matched customer's details. Runs before the order transaction
  // (nested-pool rule); the shopifycustomer link remembers the answer.
  async resolveCustomer(conn: ChannelconnectionRow, d: ShopifyOrderData): Promise<number | null> {
    const shopId = conn.shopId;
    const sid = d.customer.id;
    if (sid) {
      const linked = await this.db.query<RowDataPacket[]>(
        `SELECT sc.customerId FROM shopifycustomer sc JOIN customer c ON c.id = sc.customerId AND c.shopId = sc.shopId
          WHERE sc.connectionId = ? AND sc.shopId = ? AND sc.shopifyCustomerId = ?`,
        [conn.id, shopId, sid],
      );
      if (linked[0]) return linked[0].customerId as number;
    }
    const phone = d.customer.phone ?? null;
    const email = d.customer.email ?? null;
    let customerId: number | null = null;
    let created = false;
    if (phone) {
      customerId = (await findCustomerByPhone(this.db, shopId, phone))?.id ?? null;
    }
    if (!customerId && email) {
      // A guest record, or the account that confirmed this address.
      const r = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM customer
          WHERE shopId = ? AND ((email = ? AND passwordHash IS NULL) OR verifiedEmail = ?)
          ORDER BY id LIMIT 1`,
        [shopId, email, email],
      );
      customerId = (r[0]?.id as number | undefined) ?? null;
    }
    if (!customerId && phone) {
      try {
        const res = await this.db.execute(
          `INSERT INTO customer (shopId, name, phone, email) VALUES (?, ?, ?, ?)`,
          [shopId, clip(d.customer.name ?? '', 191), clip(phone, 191), email ? clip(email, 191) : null],
        );
        customerId = res.insertId;
        created = true;
      } catch (e) {
        if (!isDuplicateKeyError(e)) throw e;
        customerId = (await findCustomerByPhone(this.db, shopId, phone))?.id ?? null;
      }
    }
    if (customerId && sid) {
      await this.db.execute(
        `INSERT IGNORE INTO shopifycustomer (shopId, connectionId, shopifyCustomerId, customerId, createdByImport)
         VALUES (?, ?, ?, ?, ?)`,
        [shopId, conn.id, sid, customerId, created],
      );
    }
    return customerId;
  }

  private orderColumns(d: ShopifyOrderData) {
    const shipping = d.shipping;
    const customerName = d.customer.name ?? shipping?.name ?? '';
    const customerPhone = d.customer.phone ?? shipping?.phone ?? '';
    // A receiver only when Shopify's shipping contact is a different person
    // with a phone (the pair is written together or not at all).
    const receiver =
      shipping?.name && shipping.phone &&
      (shipping.name.trim().toLowerCase() !== customerName.trim().toLowerCase() ||
        shipping.phone !== customerPhone)
        ? { name: clip(shipping.name, 191), phone: clip(shipping.phone, 191) }
        : null;
    const cur = d.currency;
    return {
      customerName: clip(customerName, 191),
      customerPhone: clip(customerPhone, 191),
      customerEmail: d.customer.email ? clip(d.customer.email, 191) : null,
      customerAddress: clip(shipping?.text ?? '', 10000),
      area: shipping?.city ? clip(shipping.city, 191) : null,
      deliveryNotes: d.note ? clip(d.note, 10000) : null,
      receiverName: receiver?.name ?? null,
      receiverPhone: receiver?.phone ?? null,
      orderType: shipping ? 'delivery' : 'pickup',
      paymentMethod: isCashOnDelivery(d.gatewayNames) ? 'cash_on_delivery' : 'shopify',
      paymentStatus: mapPaymentStatus(d.financialStatus),
      deliveryFee: dec(d.totals.shippingMinor, cur),
      taxAmount: dec(d.totals.taxMinor, cur),
      discountAmount: dec(d.totals.discountMinor, cur),
      total: minorToDecimal(d.totals.totalMinor, cur),
    };
  }

  private async insertLines(
    c: PoolConnection,
    orderId: number,
    d: ShopifyOrderData,
    plan: PlannedLine[],
  ): Promise<LineDetail[]> {
    const details: LineDetail[] = [];
    for (let i = 0; i < d.lines.length; i++) {
      const l = d.lines[i];
      const p = plan[i];
      // A variant title that only repeats the product (or is "Default Title") is not stored.
      const variantLabel = meaningfulVariantLabel(l.title, l.variantTitle);
      const [res] = await c.query(
        `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase,
           autoDiscountAmount, unitCost, taxClassId, taxRate, taxAmount, note, marketplaceDiscountAmount)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, NULL, ?)`,
        [
          orderId,
          p.productId,
          // What Shopify sold, frozen (also for a mapped line).
          clip(l.title, 191),
          p.variantId,
          variantLabel ? clip(variantLabel, 191) : null,
          l.quantity,
          minorToDecimal(l.unitPriceMinor, d.currency),
          dec(l.taxMinor, d.currency),
          dec(l.discountMinor, d.currency),
        ],
      );
      details.push({
        lineId: l.lineId,
        externalItemId: l.externalItemId,
        sku: l.sku,
        imageUrl: l.imageUrl,
        orderItemId: (res as { insertId: number }).insertId,
        mapped: p.mapped,
      });
    }
    return details;
  }

  private async recordUnmapped(c: PoolConnection, shopId: number, channelOrderId: number, d: ShopifyOrderData, plan: PlannedLine[]) {
    await c.query(`DELETE FROM channelorderunmapped WHERE channelOrderId = ?`, [channelOrderId]);
    const seen = new Set<string>();
    for (let i = 0; i < d.lines.length; i++) {
      if (plan[i].mapped || seen.has(d.lines[i].externalItemId)) continue;
      seen.add(d.lines[i].externalItemId);
      const name = clip([d.lines[i].title, meaningfulVariantLabel(d.lines[i].title, d.lines[i].variantTitle)].filter(Boolean).join(' / '), 255) || null;
      await c.query(
        `INSERT INTO channelunmappeditem (shopId, provider, externalItemId, externalName)
         VALUES (?, 'shopify', ?, ?)
         ON DUPLICATE KEY UPDATE occurrences = occurrences + 1, lastSeenAt = CURRENT_TIMESTAMP(3),
           resolvedAt = NULL, externalName = COALESCE(VALUES(externalName), externalName)`,
        [shopId, d.lines[i].externalItemId, name],
      );
      await c.query(
        `INSERT IGNORE INTO channelorderunmapped (channelOrderId, unmappedItemId)
         SELECT ?, id FROM channelunmappeditem WHERE shopId = ? AND provider = 'shopify' AND externalItemId = ?`,
        [channelOrderId, shopId, d.lines[i].externalItemId],
      );
    }
  }

  async findLink(connectionId: number, legacyId: string): Promise<ChannelorderRow | null> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ? AND provider = 'shopify'`,
      [connectionId, legacyId],
    );
    return rows[0] ?? null;
  }

  // Create, or (for an order already imported) update. `cancelledAt` on the
  // payload cancels the Requital order without any write-back.
  async upsert(conn: ChannelconnectionRow, d: ShopifyOrderData, payloadHash: string): Promise<ImportOutcome> {
    const existing = await this.findLink(conn.id, d.legacyId);
    const outcome = existing ? await this.update(conn, existing, d) : await this.create(conn, d, payloadHash);
    if (d.cancelledAt && outcome !== 'skipped') {
      const link = existing ?? (await this.findLink(conn.id, d.legacyId));
      if (link && (await this.cancelFromShopify(conn, link))) return 'cancelled';
    }
    return outcome;
  }

  async create(conn: ChannelconnectionRow, d: ShopifyOrderData, payloadHash: string): Promise<ImportOutcome> {
    // Pool reads before the transaction (nested-pool rule).
    const plan = await this.planLines(conn.shopId, d);
    const customerId = await this.resolveCustomer(conn, d);
    const cols = this.orderColumns(d);
    const hash = contentHash(d);
    const outcome = await this.db.transaction(async (c) => {
      let channelOrderId: number;
      try {
        const [res] = await c.query(
          `INSERT INTO channelorder
             (shopId, connectionId, outletId, provider, externalOrderId, displayId, state, externalStatus,
              currency, canonical, payloadHash, receivedAt, updatedAt)
           VALUES (?, ?, ?, 'shopify', ?, ?, 'imported', ?, ?, NULL, ?, ?, ?)`,
          [
            conn.shopId,
            conn.id,
            conn.outletId,
            d.legacyId,
            d.name ? clip(d.name, 64) : null,
            (d.financialStatus ?? 'unknown').slice(0, 32),
            d.currency,
            payloadHash,
            new Date(),
            new Date(),
          ],
        );
        channelOrderId = (res as { insertId: number }).insertId;
      } catch (e) {
        if (isDuplicateKeyError(e)) return null;
        throw e;
      }
      const captured = await this.currencyRates.resolveForCapture(d.currency, c);
      const [res] = await withShopOrderNumber(c, conn.shopId, (shopOrderNumber) =>
        withTrackingToken((trackingToken) =>
          c.query(
            `INSERT INTO \`order\` (
               shopId, outletId, ingredientsConsumedAt, consumptionRecordedAt, customerId,
               customerName, customerPhone, customerEmail, customerAddress, area, deliveryNotes,
               receiverName, receiverPhone, channel, source, orderType, paymentMethod, status, paymentStatus,
               deliveryFee, taxAmount, discountAmount, total, trackingToken, shopOrderNumber, currency,
               rateBaseCurrency, exchangeRate
             ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'shopify', 'shopify', ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              conn.shopId,
              conn.outletId,
              // No stock in v1: recorded as "consumed nothing" (a real answer).
              new Date(),
              customerId,
              cols.customerName,
              cols.customerPhone,
              cols.customerEmail,
              cols.customerAddress,
              cols.area,
              cols.deliveryNotes,
              cols.receiverName,
              cols.receiverPhone,
              cols.orderType,
              cols.paymentMethod,
              cols.paymentStatus,
              cols.deliveryFee,
              cols.taxAmount,
              cols.discountAmount,
              cols.total,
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
      await c.query(`UPDATE channelorder SET orderId = ?, updatedAt = ? WHERE id = ?`, [orderId, new Date(), channelOrderId]);
      await c.query(
        `INSERT INTO shopifyorderinfo (channelOrderId, shopId, orderId, shopifyOrderGid, orderName, financialStatus,
           fulfillmentStatus, gatewayNames, noteAttributes, lineDetails, shopifyCustomerId, contentHash, shopifyUpdatedAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          channelOrderId,
          conn.shopId,
          orderId,
          d.gid,
          d.name,
          d.financialStatus,
          d.fulfillmentStatus,
          d.gatewayNames.length ? clip(d.gatewayNames.join(', '), 500) : null,
          d.noteAttributes.length ? JSON.stringify(d.noteAttributes) : null,
          JSON.stringify(details),
          d.customer.id,
          hash,
          d.updatedAt ? new Date(d.updatedAt) : null,
          new Date(),
        ],
      );
      await noteForBooks(c, conn.shopId, 'order', orderId, 'placed');
      return orderId;
    });
    if (outcome === null) return 'duplicate';
    await this.audit.log(
      { shopId: conn.shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.order_imported', entityType: 'order', entityId: outcome, after: { name: d.name } },
    );
    return 'created';
  }

  async update(conn: ChannelconnectionRow, link: ChannelorderRow, d: ShopifyOrderData): Promise<ImportOutcome> {
    if (link.orderId === null) return 'skipped';
    const plan = await this.planLines(conn.shopId, d);
    const cols = this.orderColumns(d);
    const hash = contentHash(d);
    return this.db.transaction(async (c) => {
      const [orows] = await c.query<RowDataPacket[]>(
        `SELECT id, status, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
        [link.orderId, conn.shopId],
      );
      const [irows] = await c.query<(ShopifyorderinfoRow & RowDataPacket)[]>(
        `SELECT * FROM shopifyorderinfo WHERE channelOrderId = ? AND shopId = ? FOR UPDATE`,
        [link.id, conn.shopId],
      );
      const order = orows[0];
      const info = irows[0];
      if (!order || !info) return 'skipped' as const;
      const incoming = d.updatedAt ? new Date(d.updatedAt) : null;
      // An older event than the one already applied (Shopify does not promise
      // delivery order) changes nothing.
      if (incoming && info.shopifyUpdatedAt && incoming.getTime() < info.shopifyUpdatedAt.getTime()) {
        return 'unchanged' as const;
      }
      const payment = nextPaymentStatus(order.paymentStatus as string, cols.paymentStatus);
      await c.query(`UPDATE \`order\` SET paymentStatus = ? WHERE id = ? AND shopId = ?`, [payment, order.id, conn.shopId]);
      await noteForBooks(c, conn.shopId, 'order', order.id as number, again('edited'));
      await c.query(
        `UPDATE shopifyorderinfo SET financialStatus = ?, fulfillmentStatus = ?, gatewayNames = ?, shopifyUpdatedAt = COALESCE(?, shopifyUpdatedAt), updatedAt = ?
          WHERE channelOrderId = ?`,
        [d.financialStatus, d.fulfillmentStatus, d.gatewayNames.length ? clip(d.gatewayNames.join(', '), 500) : null, incoming, new Date(), link.id],
      );
      await c.query(`UPDATE channelorder SET externalStatus = ?, updatedAt = ? WHERE id = ?`, [(d.financialStatus ?? 'unknown').slice(0, 32), new Date(), link.id]);
      if (info.contentHash === hash || order.status === 'cancelled') {
        return 'unchanged' as const;
      }
      // After a Shopify privacy deletion the order's personal data stays removed:
      // a later update changes only the money and the lines.
      const removed = info.customerDataRemovedAt !== null;
      if (removed) {
        await c.query(
          `UPDATE \`order\` SET deliveryFee = ?, taxAmount = ?, discountAmount = ?, total = ? WHERE id = ? AND shopId = ?`,
          [cols.deliveryFee, cols.taxAmount, cols.discountAmount, cols.total, order.id, conn.shopId],
        );
      } else {
        await c.query(
          `UPDATE \`order\` SET customerName = ?, customerPhone = ?, customerEmail = ?, customerAddress = ?, area = ?, deliveryNotes = ?,
                  receiverName = ?, receiverPhone = ?, deliveryFee = ?, taxAmount = ?, discountAmount = ?, total = ?
            WHERE id = ? AND shopId = ?`,
          [
            cols.customerName, cols.customerPhone, cols.customerEmail, cols.customerAddress, cols.area, cols.deliveryNotes,
            cols.receiverName, cols.receiverPhone, cols.deliveryFee, cols.taxAmount, cols.discountAmount, cols.total,
            order.id, conn.shopId,
          ],
        );
      }
      await c.query(`DELETE FROM orderitem WHERE orderId = ?`, [order.id]);
      const details = await this.insertLines(c, order.id as number, d, plan);
      await this.recordUnmapped(c, conn.shopId, link.id, d, plan);
      // Staff already moved the order along: the change is real but late, so the
      // order says so ("Updated in Shopify").
      const moved = order.status !== 'pending';
      await c.query(
        `UPDATE shopifyorderinfo SET noteAttributes = ?, lineDetails = ?, contentHash = ?, orderName = ?,
                updatedInShopifyAt = ${moved ? '?' : 'updatedInShopifyAt'}, updatedAt = ?
          WHERE channelOrderId = ?`,
        [
          !removed && d.noteAttributes.length ? JSON.stringify(d.noteAttributes) : null,
          JSON.stringify(details),
          hash,
          d.name,
          ...(moved ? [new Date()] : []),
          new Date(),
          link.id,
        ],
      );
      await markInvoicesSuperseded(c, order.id as number);
      return 'updated' as const;
    });
  }

  // A cancel that happened IN Shopify: the Requital order is cancelled through
  // the ordinary cancel path (channelDesk, so nothing is written back). An echo
  // of our own cancel write-back finds the order already cancelled: no-op.
  async cancelFromShopify(conn: ChannelconnectionRow, link: ChannelorderRow): Promise<boolean> {
    await this.db.execute(
      `UPDATE shopifyorderinfo SET cancelledInShopifyAt = COALESCE(cancelledInShopifyAt, ?) WHERE channelOrderId = ?`,
      [new Date(), link.id],
    );
    const moved = await this.db.execute(
      `UPDATE channelorder SET state = 'cancelled_upstream', updatedAt = ? WHERE id = ? AND shopId = ? AND state = 'imported'`,
      [new Date(), link.id, conn.shopId],
    );
    if (link.orderId === null) return moved.affectedRows > 0;
    const o = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [link.orderId, conn.shopId],
    );
    if (!o[0] || o[0].status === 'cancelled') return moved.affectedRows > 0;
    try {
      await this.ingestion.cancelOrderOfClosedLink(link.id, conn.shopId);
    } catch (e) {
      if (!(e instanceof BadRequestException || e instanceof ConflictException)) throw e;
    }
    return true;
  }

  // Mapping an item later relinks the placeholder lines of orders already
  // imported (the line keeps the name Shopify sold it under).
  async relinkMapped(shopId: number, externalItemId: string, productId: number, variantId: number | null): Promise<number> {
    const infos = await this.db.query<(ShopifyorderinfoRow & RowDataPacket)[]>(
      `SELECT si.* FROM shopifyorderinfo si
         JOIN channelorderunmapped cu ON cu.channelOrderId = si.channelOrderId
         JOIN channelunmappeditem ui ON ui.id = cu.unmappedItemId AND ui.shopId = si.shopId
        WHERE si.shopId = ? AND ui.provider = 'shopify' AND ui.externalItemId = ? AND si.orderId IS NOT NULL`,
      [shopId, externalItemId],
    );
    const carrier = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE shopId = ? AND systemRole = ? LIMIT 1`,
      [shopId, SHOPIFY_CARRIER_ROLE],
    );
    if (!carrier[0]) return 0;
    let n = 0;
    for (const info of infos) {
      const details = (Array.isArray(info.lineDetails) ? info.lineDetails : []) as LineDetail[];
      const ids = details.filter((x) => x.externalItemId === externalItemId && !x.mapped).map((x) => x.orderItemId);
      if (ids.length === 0) continue;
      await this.db.transaction(async (c) => {
        const [r] = await c.query(
          `UPDATE orderitem SET productId = ?, variantId = ?
            WHERE orderId = ? AND productId = ? AND id IN (${ids.map(() => '?').join(', ')})`,
          [productId, variantId, info.orderId, carrier[0].id, ...ids],
        );
        n += (r as { affectedRows: number }).affectedRows;
        const next = details.map((x) => (x.externalItemId === externalItemId ? { ...x, mapped: true } : x));
        await c.query(`UPDATE shopifyorderinfo SET lineDetails = ? WHERE channelOrderId = ?`, [JSON.stringify(next), info.channelOrderId]);
        await c.query(
          `DELETE cu FROM channelorderunmapped cu JOIN channelunmappeditem ui ON ui.id = cu.unmappedItemId
            WHERE cu.channelOrderId = ? AND ui.shopId = ? AND ui.provider = 'shopify' AND ui.externalItemId = ?`,
          [info.channelOrderId, shopId, externalItemId],
        );
      });
    }
    if (n > 0) logger.info('relinked shopify lines', { shopId, lines: n });
    return n;
  }
}
