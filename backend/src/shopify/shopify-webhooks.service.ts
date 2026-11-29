import { createHash } from 'crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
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
  // Requital's customer export is how. No personal data in the log or the alert.
  private async dataRequest(conn: ChannelconnectionRow, p: Obj): Promise<void> {
    const rid = obj(p.data_request).id;
    const requestId = typeof rid === 'number' || typeof rid === 'string' ? String(rid).slice(0, 40) : '';
    const orders = this.ids(p.orders_requested);
    logger.warn('shopify customer data request', { shopId: conn.shopId, requestId, orders: orders.length });
    await this.audit.log(
      { shopId: conn.shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.customer_data_request', entityType: 'shopifystore', after: { requestId, orders: orders.length } },
    );
    const to = await this.notifications.resolveMerchantAlertRecipient(conn.shopId, conn.outletId);
    if (to) {
      await this.jobs.enqueue(
        conn.shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: `Shopify forwarded a customer data request (${requestId || 'no reference'}). Export that customer's data from Requital > Customers and send it to them within 30 days.`,
        },
        `shopify:${conn.id}:data-request:${requestId || createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16)}`,
      );
    }
  }

  // Anonymises what came from Shopify for that customer: the personal columns of
  // the listed (and that customer's) imported orders, their note attributes and
  // inbox payloads. A customer row the import CREATED, with no other orders and
  // no storefront account, is anonymised too; a row the merchant already had is
  // only unlinked. Orders, lines and money stay (the merchant's sales record).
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
    const customerLink = shopifyCustomerId
      ? await this.db.query<RowDataPacket[]>(
          `SELECT * FROM shopifycustomer WHERE connectionId = ? AND shopId = ? AND shopifyCustomerId = ?`,
          [conn.id, shopId, shopifyCustomerId],
        )
      : [];
    const cust = customerLink[0] as { customerId: number; createdByImport: number | boolean } | undefined;
    let anonymise = false;
    if (cust && Boolean(cust.createdByImport)) {
      const other = await this.db.query<RowDataPacket[]>(
        `SELECT
           (SELECT COUNT(*) FROM \`order\` WHERE customerId = c.id AND shopId = c.shopId AND (channel IS NULL OR channel <> 'shopify')) AS others,
           c.passwordHash IS NOT NULL AS hasAccount
         FROM customer c WHERE c.id = ? AND c.shopId = ?`,
        [cust.customerId, shopId],
      );
      anonymise = !!other[0] && Number(other[0].others) === 0 && !Number(other[0].hasAccount);
    }
    await this.db.transaction(async (c) => {
      for (const l of links) {
        if (l.orderId) {
          await c.query(
            `UPDATE \`order\` SET customerName = '', customerPhone = '', customerEmail = NULL, customerAddress = '', area = NULL,
                    deliveryNotes = NULL, receiverName = NULL, receiverPhone = NULL, receiverMessage = NULL,
                    dropoffLatitude = NULL, dropoffLongitude = NULL ${anonymise ? '' : ', customerId = NULL'}
              WHERE id = ? AND shopId = ?`,
            [l.orderId, shopId],
          );
        }
        await c.query(
          `UPDATE shopifyorderinfo SET noteAttributes = NULL, shopifyCustomerId = NULL WHERE channelOrderId = ? AND shopId = ?`,
          [l.id, shopId],
        );
        await c.query(
          `UPDATE channelinboundevent SET payload = NULL, payloadPurgedAt = ? WHERE connectionId = ? AND externalOrderId = ?`,
          [new Date(), conn.id, l.externalOrderId],
        );
      }
      if (cust) {
        if (anonymise) {
          await c.query(
            `UPDATE customer SET name = 'Deleted User', email = ?, phone = ?, birthday = NULL, addresses = NULL, wishlist = NULL
              WHERE id = ? AND shopId = ?`,
            [`deleted-${cust.customerId}@deleted.requital`, `DELETED-${cust.customerId}`, cust.customerId, shopId],
          );
        }
        await c.query(`DELETE FROM shopifycustomer WHERE connectionId = ? AND shopId = ? AND shopifyCustomerId = ?`, [conn.id, shopId, shopifyCustomerId]);
      }
    });
    if (cust && anonymise) {
      await deleteMetafieldValues(this.db, 'customer', [cust.customerId]);
      await anonymiseCustomerCrm(this.db, shopId, cust.customerId);
    }
    await this.audit.log(
      { shopId, actorUserId: null, actorLabel: 'Shopify' },
      { action: 'shopify.customer_redacted', entityType: 'shopifystore', after: { orders: links.length, customerAnonymised: anonymise } },
    );
  }

  // Removes that store's connection data from this shop: tokens, the store
  // details, Shopify customer links and every inbox payload. Imported orders
  // stay (they are the merchant's own sales records in Requital).
  async redactShop(conn: ChannelconnectionRow): Promise<void> {
    const shopId = conn.shopId;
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
      { action: 'shopify.shop_redacted', entityType: 'shopifystore' },
    );
  }
}
