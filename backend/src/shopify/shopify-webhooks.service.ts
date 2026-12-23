import { createHash } from 'crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { removeOrderDeliveryProofs } from '../drivers/proof-photo-cleanup';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { deleteMetafieldValues } from '../metafields/metafield-cleanup';
import { anonymiseCustomerCrm } from '../customer-crm/crm-anonymise';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import { ChannelMappingsService } from '../channels/channel-mappings.service';
import { ChannelParseError } from '../channels/channel.types';
import type { ChannelconnectionRow, ChannelinboundeventRow } from '../db/types';
import { readShopifyConfig } from './shopify-config';
import { normaliseShopDomain } from './shopify-domain';
import { verifyShopifyWebhookHmac } from './shopify-hmac';
import { fromWebhookOrder } from './shopify-order-mapper';
import { ShopifyImportService } from './shopify-import.service';
import { SHOPIFY_FLAG, ShopifyOAuthService } from './shopify-oauth.service';

const logger = createLogger('ShopifyWebhooks');

export const ORDER_TOPICS = ['orders/create', 'orders/updated', 'orders/paid', 'orders/cancelled'] as const;
type ImportedLink = { id: number; orderId: number | null; externalOrderId: string };
type ImportedCustomer = { customerId: number | null; createdByImport: number | boolean; shopifyCustomerId: string };

// "Orders in Requital holding their data: #12 (Shopify #1042), #15." Order
// numbers only; capped so the alert stays short.
export function dataRequestOrdersLine(rows: { shopOrderNumber: number; orderName: string | null }[]): string {
  if (rows.length === 0) return 'No order in Requital holds their data.';
  const MAX = 20;
  const parts = rows.slice(0, MAX).map((r) => `#${r.shopOrderNumber}${r.orderName ? ` (Shopify ${r.orderName})` : ''}`);
  const more = rows.length > MAX ? ` and ${rows.length - MAX} more` : '';
  return `Orders in Requital holding their data: ${parts.join(', ')}${more}.`;
}

export const COMPLIANCE_TOPICS = ['customers/data_request', 'customers/redact', 'shop/redact'] as const;
export const SHOPIFY_TOPICS = [...ORDER_TOPICS, 'app/uninstalled', ...COMPLIANCE_TOPICS] as const;

export class ShopifyWebhookRejected extends Error {}

const header = (h: Record<string, string | string[] | undefined>, name: string): string | null => {
  const v = h[name];
  return typeof v === 'string' ? v.trim() : null;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

@Injectable()
export class ShopifyWebhooksService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
    private readonly ingestion: ChannelIngestionService,
    private readonly mappings: ChannelMappingsService,
    private readonly importer: ShopifyImportService,
    private readonly oauth: ShopifyOAuthService,
  ) {}

  onModuleInit(): void {
    this.ingestion.registerApplier('shopify', (conn, row) => this.apply(conn, row));
    this.mappings.registerAfterMapped('shopify', (shopId, itemId, productId, variantId) =>
      this.importer.relinkMapped(shopId, itemId, productId, variantId),
    );
  }

  // 1. Verify (app-level HMAC over the raw body, constant time) BEFORE anything
  //    else; 2. route by the verified X-Shopify-Shop-Domain to the stored
  //    connection(s) ONLY (the payload never chooses a shop); 3. write the
  //    durable inbox row (UNIQUE connectionId + X-Shopify-Webhook-Id = dedupe);
  //    4. answer 200 and process afterwards.
  async receive(input: {
    rawBody: Buffer;
    headers: Record<string, string | string[] | undefined>;
    processInline?: boolean;
  }): Promise<{ accepted: number; duplicate: number }> {
    const cfg = readShopifyConfig();
    if (!cfg || !verifyShopifyWebhookHmac(input.rawBody, input.headers['x-shopify-hmac-sha256'], cfg.apiSecret)) {
      throw new ShopifyWebhookRejected();
    }
    const topic = header(input.headers, 'x-shopify-topic')?.toLowerCase() ?? '';
    const domainHeader = header(input.headers, 'x-shopify-shop-domain');
    const domain = normaliseShopDomain(domainHeader);
    const webhookId = header(input.headers, 'x-shopify-webhook-id') ?? header(input.headers, 'x-shopify-event-id');
    if (!domain || domain !== domainHeader?.toLowerCase() || !webhookId || webhookId.length > 191) {
      throw new ShopifyWebhookRejected();
    }
    if (!(SHOPIFY_TOPICS as readonly string[]).includes(topic)) return { accepted: 0, duplicate: 0 };
    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody.toString('utf8'));
    } catch {
      return { accepted: 0, duplicate: 0 };
    }
    // Compliance payloads name their store; it must agree with the header.
    const bodyDomain = obj(payload).shop_domain;
    if ((COMPLIANCE_TOPICS as readonly string[]).includes(topic) && typeof bodyDomain === 'string' && bodyDomain.toLowerCase() !== domain) {
      throw new ShopifyWebhookRejected();
    }
    const isCompliance = (COMPLIANCE_TOPICS as readonly string[]).includes(topic);
    // Orders and app/uninstalled: the one ENABLED connection for this store.
    // Compliance: every connection that ever held it (shop/redact arrives after
    // uninstall, when nothing is enabled any more).
    const conns = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      isCompliance
        ? `SELECT * FROM channelconnection WHERE provider = 'shopify' AND externalLocationId = ?`
        : `SELECT * FROM channelconnection WHERE routingKey = ?`,
      [isCompliance ? domain : `shopify:${domain}`],
    );
    const payloadHash = createHash('sha256').update(input.rawBody).digest('hex');
    let accepted = 0;
    let duplicate = 0;
    for (const conn of conns) {
      const r = await this.ingestion.writeInbox(conn, {
        eventId: webhookId,
        source: 'webhook',
        signatureVerified: true,
        payload,
        payloadHash,
        eventType: topic,
      });
      if (r.duplicate) {
        duplicate += 1;
        continue;
      }
      accepted += 1;
      if (input.processInline) {
        await this.ingestion.processInboxEvent(r.inboxId);
      } else {
        setImmediate(() => {
          this.ingestion.processInboxEvent(r.inboxId).catch((err: unknown) =>
            logger.error('shopify inbox processing crashed', {
              inboxId: r.inboxId,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        });
      }
    }
    return { accepted, duplicate };
  }

  // The inbox applier (claimed, retried and dead-lettered by the framework).
  async apply(conn: ChannelconnectionRow, row: ChannelinboundeventRow): Promise<string | null> {
    const topic = row.eventType ?? '';
    const p = obj(row.payload);
    switch (topic) {
      case 'orders/create':
      case 'orders/updated':
      case 'orders/paid':
      case 'orders/cancelled': {
        if (!(await this.features.isEnabled(conn.shopId, SHOPIFY_FLAG))) return null;
        const store = await this.db.query<RowDataPacket[]>(
          `SELECT status FROM shopifystore WHERE shopId = ? AND connectionId = ?`,
          [conn.shopId, conn.id],
        );
        if (!store[0] || store[0].status === 'disconnected') return null;
        const data = fromWebhookOrder(row.payload);
        await this.importer.upsert(conn, data, row.payloadHash);
        await this.db.execute(`UPDATE shopifystore SET lastSyncAt = ? WHERE shopId = ?`, [new Date(), conn.shopId]);
        return data.legacyId;
      }
      case 'app/uninstalled': {
        const store = await this.db.query<RowDataPacket[]>(
          `SELECT id FROM shopifystore WHERE shopId = ? AND connectionId = ? AND status <> 'disconnected'`,
          [conn.shopId, conn.id],
        );
        if (store[0]) {
          await this.oauth.disconnectShop(conn.shopId, 'uninstalled in Shopify');
          await this.audit.log(
            { shopId: conn.shopId, actorUserId: null, actorLabel: 'Shopify' },
            { action: 'shopify.app_uninstalled', entityType: 'shopifystore' },
          );
        }
        return null;
      }
      case 'customers/data_request':
        await this.dataRequest(conn, p);
        return null;
      case 'customers/redact':
        await this.redactCustomer(conn, p);
        return null;
      case 'shop/redact':
        await this.redactShop(conn);
        return null;
      default:
        throw new ChannelParseError('unknown Shopify topic');
    }
  }

  private ids(v: unknown): string[] {
    return (Array.isArray(v) ? v : [])
      .map((x) => (typeof x === 'number' && Number.isSafeInteger(x) ? String(x) : typeof x === 'string' && /^\d{1,20}$/.test(x) ? x : null))
      .filter((x): x is string => !!x)
      .slice(0, 1000);
  }

  // Logged and the merchant is told: the store owner must provide the data, and
  // Requital's customer export is how. The alert and the log name WHICH orders in
  // this shop hold that customer's data, by order number only (no personal data).
  private async dataRequest(conn: ChannelconnectionRow, p: Obj): Promise<void> {
    const rid = obj(p.data_request).id;
    const requestId = typeof rid === 'number' || typeof rid === 'string' ? String(rid).slice(0, 40) : '';
    const orders = this.ids(p.orders_requested);
    const shopifyCustomerId = (() => {
      const v = obj(p.customer).id;
      return typeof v === 'number' || (typeof v === 'string' && /^\d{1,20}$/.test(v)) ? String(v) : null;
    })();
    const held = orders.length || shopifyCustomerId
      ? await this.db.query<RowDataPacket[]>(
          `SELECT DISTINCT o.shopOrderNumber, si.orderName FROM channelorder co
             JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId AND o.channel = 'shopify'
             LEFT JOIN shopifyorderinfo si ON si.channelOrderId = co.id
            WHERE co.connectionId = ? AND co.shopId = ? AND co.provider = 'shopify'
              AND (${orders.length ? `co.externalOrderId IN (${orders.map(() => '?').join(', ')})` : 'FALSE'}
                   ${shopifyCustomerId ? 'OR si.shopifyCustomerId = ?' : ''})
            ORDER BY o.shopOrderNumber`,
          [conn.id, conn.shopId, ...orders, ...(shopifyCustomerId ? [shopifyCustomerId] : [])],
        )
      : [];
    const orderNumbers = held.map((r) => Number(r.shopOrderNumber));
    logger.warn('shopify customer data request', { shopId: conn.shopId, requestId, orders: orderNumbers.length });
    await this.audit.log(
      { shopId: conn.shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.customer_data_request', entityType: 'shopifystore', after: { requestId, orders: orderNumbers.length, orderNumbers } },
    );
    // No outlet number: the alert still goes, by email to the owner.
    const to = await this.notifications.resolveMerchantAlertRecipient(conn.shopId, conn.outletId);
    {
      await this.jobs.enqueue(
        conn.shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body:
            `Shopify forwarded a customer data request (${requestId || 'no reference'}). ` +
            `${dataRequestOrdersLine(held.map((r) => ({ shopOrderNumber: Number(r.shopOrderNumber), orderName: (r.orderName as string | null) ?? null })))} ` +
            'Export that customer\'s data from Requital > Customers and send it to them within 30 days.',
        },
        `shopify:${conn.id}:data-request:${requestId || createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16)}`,
      );
    }
  }

  // customers/redact: that customer's Shopify-imported orders in THIS shop (the
  // listed ones and every one linked to that Shopify customer id) lose their
  // personal data; see anonymiseImported for exactly what is removed and kept.
  async redactCustomer(conn: ChannelconnectionRow, p: Obj): Promise<void> {
    const shopId = conn.shopId;
    const shopifyCustomerId = (() => {
      const v = obj(p.customer).id;
      return typeof v === 'number' || (typeof v === 'string' && /^\d{1,20}$/.test(v)) ? String(v) : null;
    })();
    const orderIds = this.ids(p.orders_to_redact);
    const links = await this.db.query<RowDataPacket[]>(
      `SELECT co.id, co.orderId, co.externalOrderId FROM channelorder co
         LEFT JOIN shopifyorderinfo si ON si.channelOrderId = co.id
        WHERE co.connectionId = ? AND co.shopId = ? AND co.provider = 'shopify'
          AND (${orderIds.length ? `co.externalOrderId IN (${orderIds.map(() => '?').join(', ')})` : 'FALSE'}
               ${shopifyCustomerId ? 'OR si.shopifyCustomerId = ?' : ''})`,
      [conn.id, shopId, ...orderIds, ...(shopifyCustomerId ? [shopifyCustomerId] : [])],
    );
    const customers = shopifyCustomerId
      ? await this.db.query<RowDataPacket[]>(
          `SELECT customerId, createdByImport, shopifyCustomerId FROM shopifycustomer
            WHERE connectionId = ? AND shopId = ? AND shopifyCustomerId = ?`,
          [conn.id, shopId, shopifyCustomerId],
        )
      : [];
    const result = await this.anonymiseImported(conn, links as ImportedLink[], customers as ImportedCustomer[], false);
    await this.audit.log(
      { shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.customer_redacted', entityType: 'shopifystore', after: { ...result } },
    );
  }

  // shop/redact: removes that store's connection data from this shop (tokens,
  // store details, Shopify customer links, every inbox payload) AND the personal
  // data on EVERY order imported from it. The orders themselves stay.
  async redactShop(conn: ChannelconnectionRow): Promise<void> {
    const shopId = conn.shopId;
    const links = await this.db.query<RowDataPacket[]>(
      `SELECT id, orderId, externalOrderId FROM channelorder WHERE connectionId = ? AND shopId = ? AND provider = 'shopify'`,
      [conn.id, shopId],
    );
    const customers = await this.db.query<RowDataPacket[]>(
      `SELECT customerId, createdByImport, shopifyCustomerId FROM shopifycustomer WHERE connectionId = ? AND shopId = ?`,
      [conn.id, shopId],
    );
    const result = await this.anonymiseImported(conn, links as ImportedLink[], customers as ImportedCustomer[], true);
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE channelconnection SET enabled = 0, credentials = NULL, webhookSecret = NULL, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [new Date(), conn.id, shopId],
      );
      await c.query(
        `UPDATE shopifystore SET status = 'disconnected', shopName = NULL, scopes = NULL, accessTokenExpiresAt = NULL,
                refreshTokenExpiresAt = NULL, refreshClaimToken = NULL, refreshClaimedAt = NULL, backfillCursor = NULL,
                backfillStatus = IF(backfillStatus = 'running', 'failed', backfillStatus),
                disconnectedAt = COALESCE(disconnectedAt, ?), redactedAt = ?, updatedAt = ?
          WHERE shopId = ? AND connectionId = ?`,
        [new Date(), new Date(), new Date(), shopId, conn.id],
      );
      await c.query(`DELETE FROM shopifycustomer WHERE connectionId = ? AND shopId = ?`, [conn.id, shopId]);
      await c.query(
        `UPDATE channelinboundevent SET payload = NULL, payloadPurgedAt = ? WHERE connectionId = ? AND payload IS NOT NULL`,
        [new Date(), conn.id],
      );
    });
    await this.audit.log(
      { shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.shop_redacted', entityType: 'shopifystore', after: { ...result } },
    );
  }

  // The one anonymisation both privacy deletions use. Only ever touches orders
  // that came from THIS connection (channel 'shopify', this shop): website,
  // custom and marketplace orders are never changed.
  //
  // Removed from each order: customer name, phone and email, the delivery
  // address and area, the map pin, the customer note (deliveryNotes), the
  // receiver name and phone and the gift message, every line note, the Shopify
  // note attributes and the Shopify customer id, any delivery photo, the same personal keys inside
  // any frozen invoice / credit-note snapshot, and the raw webhook payloads.
  // Kept: amounts, line items, dates, statuses, payment status and the Shopify
  // order number. The order is marked customerDataRemovedAt (the admin shows
  // "Customer data removed (Shopify privacy request)").
  //
  // A Requital customer record the import CREATED, with no orders left outside
  // this deletion and no storefront account, is anonymised too. Any other record
  // (the shopper also ordered on the website, by a custom order, or the merchant
  // already had them) is kept and only unlinked from these orders.
  //
  // Idempotent: every write is a fixed value or a COALESCE, so a repeated request
  // changes nothing more. Returns counts and order numbers only (no personal data).
  private async anonymiseImported(
    conn: ChannelconnectionRow,
    links: ImportedLink[],
    customers: ImportedCustomer[],
    allPayloads: boolean,
  ): Promise<{ orders: number; orderNumbers: number[]; customersAnonymised: number; customersKept: number }> {
    const shopId = conn.shopId;
    const now = new Date();
    const linkedOrderIds = links.map((l) => l.orderId).filter((id): id is number => typeof id === 'number');
    const anonymised: number[] = [];
    let kept = 0;
    const orderNumbers: number[] = [];
    await this.db.transaction(async (c) => {
      // Only orders that really are this shop's Shopify imports, locked.
      const [orows] = linkedOrderIds.length
        ? await c.query<RowDataPacket[]>(
            `SELECT o.id, o.customerId, o.shopOrderNumber, si.customerDataRemovedAt FROM \`order\` o
               LEFT JOIN shopifyorderinfo si ON si.orderId = o.id AND si.shopId = o.shopId
              WHERE o.id IN (${linkedOrderIds.map(() => '?').join(', ')}) AND o.shopId = ? AND o.channel = 'shopify'
              ORDER BY o.id FOR UPDATE`,
            [...linkedOrderIds, shopId],
          )
        : [[] as RowDataPacket[]];
      const orderIds = orows.map((o) => o.id as number);
      orderNumbers.push(...orows.map((o) => Number(o.shopOrderNumber)).sort((a, b) => a - b));

      // Which customer records to anonymise, decided under the lock.
      for (const cu of customers) {
        if (!cu.customerId || !Boolean(cu.createdByImport)) {
          kept++;
          continue;
        }
        const [crow] = await c.query<RowDataPacket[]>(
          `SELECT c.passwordHash IS NOT NULL AS hasAccount,
                  (SELECT COUNT(*) FROM \`order\` o WHERE o.customerId = c.id AND o.shopId = c.shopId
                     ${orderIds.length ? `AND o.id NOT IN (${orderIds.map(() => '?').join(', ')})` : ''}) AS others
             FROM customer c WHERE c.id = ? AND c.shopId = ? FOR UPDATE`,
          [...orderIds, cu.customerId, shopId],
        );
        if (crow[0] && Number(crow[0].others) === 0 && !Number(crow[0].hasAccount)) anonymised.push(cu.customerId);
        else kept++;
      }
      const anonymisedSet = new Set(anonymised);
      // A delivery photo can show the person or their door.
      await removeOrderDeliveryProofs(c, this.jobs, shopId, orderIds);

      for (const o of orows) {
        // Already removed by an earlier request: its customer link was decided then
        // (kept to an anonymised record, or cleared), so a repeat leaves it alone.
        const keepLink = o.customerDataRemovedAt !== null || (o.customerId !== null && anonymisedSet.has(o.customerId as number));
        await c.query(
          `UPDATE \`order\` SET customerName = '', customerPhone = '', customerEmail = NULL, customerAddress = '', area = NULL,
                  deliveryNotes = NULL, receiverName = NULL, receiverPhone = NULL, receiverMessage = NULL,
                  dropoffLatitude = NULL, dropoffLongitude = NULL ${keepLink ? '' : ', customerId = NULL'}
            WHERE id = ? AND shopId = ? AND channel = 'shopify'`,
          [o.id, shopId],
        );
        await c.query(`UPDATE orderitem SET note = NULL WHERE orderId = ?`, [o.id]);
        for (const table of ['invoice', 'creditnote']) {
          await c.query(
            `UPDATE ${table} SET snapshotJson = JSON_SET(snapshotJson,
                    '$.customerName', '', '$.customerPhone', '', '$.customerEmail', NULL, '$.customerAddress', '',
                    '$.receiverName', NULL, '$.receiverPhone', NULL, '$.area', NULL)
              WHERE orderId = ? AND shopId = ? AND snapshotJson IS NOT NULL`,
            [o.id, shopId],
          );
        }
      }
      for (const l of links) {
        await c.query(
          `UPDATE shopifyorderinfo SET noteAttributes = NULL, shopifyCustomerId = NULL,
                  customerDataRemovedAt = COALESCE(customerDataRemovedAt, ?)
            WHERE channelOrderId = ? AND shopId = ?`,
          [now, l.id, shopId],
        );
        if (!allPayloads) {
          await c.query(
            `UPDATE channelinboundevent SET payload = NULL, payloadPurgedAt = COALESCE(payloadPurgedAt, ?)
              WHERE connectionId = ? AND externalOrderId = ? AND payload IS NOT NULL`,
            [now, conn.id, l.externalOrderId],
          );
        }
      }
      for (const id of anonymised) {
        await c.query(
          `UPDATE customer SET name = 'Deleted User', email = ?, phone = ?, birthday = NULL, addresses = NULL, wishlist = NULL
            WHERE id = ? AND shopId = ?`,
          [`deleted-${id}@deleted.requital`, `DELETED-${id}`, id, shopId],
        );
      }
      for (const cu of customers) {
        await c.query(`DELETE FROM shopifycustomer WHERE connectionId = ? AND shopId = ? AND shopifyCustomerId = ?`, [
          conn.id,
          shopId,
          cu.shopifyCustomerId,
        ]);
      }
    });
    for (const id of anonymised) {
      await deleteMetafieldValues(this.db, 'customer', [id]);
      await anonymiseCustomerCrm(this.db, shopId, id);
    }
    return { orders: orderNumbers.length, orderNumbers, customersAnonymised: anonymised.length, customersKept: kept };
  }
}
