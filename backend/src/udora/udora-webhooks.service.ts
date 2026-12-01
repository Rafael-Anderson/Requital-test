import { createHash } from 'crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import { ChannelMappingsService } from '../channels/channel-mappings.service';
import { ChannelParseError } from '../channels/channel.types';
import type {
  ChannelconnectionRow,
  ChannelinboundeventRow,
  UdorastoreRow,
} from '../db/types';
import {
  UdoraApiError,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import { UdoraApiClient } from './udora-api.client';
import { UdoraImportService } from './udora-import.service';
import { parseUdoraOrder } from './udora-order-mapper';
import {
  verifyUdoraSignature,
  WEBHOOK_TOKEN_SHAPE,
  webhookTokenHash,
} from './udora-security';
import { UdoraStoreService } from './udora-store.service';

const logger = createLogger('UdoraWebhooks');

export const UDORA_WEBHOOK_MAX_BODY_BYTES = 64 * 1024;
export const UDORA_EVENTS = [
  'order.paid',
  'order.cancelled',
  'order.finished',
  'test',
] as const;

// Unknown or disconnected token, or the shop's flag is off: the same 404 as a
// route that does not exist.
export class UdoraWebhookNotFound extends Error {}
// A known token whose delivery fails the signature (or names another Udora
// shop): 401.
export class UdoraWebhookRejected extends Error {}
// Not JSON / not a Udora event: 400.
export class UdoraWebhookMalformed extends Error {}

// The inbox payload holds only what routing needs; the order itself is always
// fetched from Udora with the merchant's token (GET /apiseller/orders/view), so
// a delivery can never inject order data, and no personal data is stored in the
// inbox.
export interface UdoraInboxPayload {
  event: 'order.paid' | 'order.cancelled' | 'order.finished' | 'poll';
  orderId: number;
}

@Injectable()
export class UdoraWebhooksService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly ingestion: ChannelIngestionService,
    private readonly mappings: ChannelMappingsService,
    private readonly stores: UdoraStoreService,
    private readonly api: UdoraApiClient,
    private readonly importer: UdoraImportService,
  ) {}

  onModuleInit(): void {
    this.ingestion.registerApplier('udora', (conn, row) =>
      this.apply(conn, row),
    );
    this.mappings.registerAfterMapped(
      'udora',
      (shopId, itemId, productId, variantId) =>
        this.importer.relinkMapped(shopId, itemId, productId, variantId),
    );
  }

  // 1. The shop comes ONLY from the URL token (SHA-256 lookup); 2. with a webhook
  //    secret on file the signature is mandatory and checked in constant time;
  //    3. the delivery is written to the durable inbox, deduplicated on Udora's
  //    `uuid` (UNIQUE connectionId + eventId); 4. 200 fast, processed after.
  async receive(input: {
    token: string;
    rawBody: Buffer;
    headers: Record<string, string | string[] | undefined>;
    processInline?: boolean;
  }): Promise<{ accepted: boolean; duplicate: boolean }> {
    if (!WEBHOOK_TOKEN_SHAPE.test(input.token))
      throw new UdoraWebhookNotFound();
    const rows = await this.db.query<(UdorastoreRow & RowDataPacket)[]>(
      `SELECT * FROM udorastore WHERE webhookTokenHash = ? AND status <> 'disconnected'`,
      [webhookTokenHash(input.token)],
    );
    const store = rows[0];
    if (!store || !(await this.stores.isAvailable(store.shopId)))
      throw new UdoraWebhookNotFound();
    const conn = await this.stores.findConnection(store.shopId);
    if (!conn || !conn.enabled) throw new UdoraWebhookNotFound();
    if (
      input.rawBody.length === 0 ||
      input.rawBody.length > UDORA_WEBHOOK_MAX_BODY_BYTES
    ) {
      throw new UdoraWebhookMalformed();
    }
    const secret = this.stores.secretOf(conn);
    if (
      secret &&
      !verifyUdoraSignature(
        input.rawBody,
        input.headers['x-webhook-signature'],
        secret,
      )
    ) {
      throw new UdoraWebhookRejected();
    }
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(input.rawBody.toString('utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      throw new UdoraWebhookMalformed();
    }
    const uuid = body.uuid;
    const event = body.event;
    if (typeof uuid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(uuid))
      throw new UdoraWebhookMalformed();
    if (
      typeof event !== 'string' ||
      !(UDORA_EVENTS as readonly string[]).includes(event)
    ) {
      throw new UdoraWebhookMalformed();
    }
    // A delivery for a different Udora shop than the one this URL belongs to.
    if (
      typeof body.shopId === 'number' &&
      store.udoraShopId !== null &&
      body.shopId !== store.udoraShopId
    ) {
      throw new UdoraWebhookRejected();
    }
    await this.db.execute(
      `UPDATE udorastore SET lastWebhookAt = ? WHERE id = ?`,
      [new Date(), store.id],
    );
    if (event === 'test') return { accepted: true, duplicate: false };
    const order = body.order as Record<string, unknown> | undefined;
    const orderId =
      order &&
      typeof order.id === 'number' &&
      Number.isInteger(order.id) &&
      order.id > 0
        ? order.id
        : null;
    if (orderId === null) throw new UdoraWebhookMalformed();
    const payload: UdoraInboxPayload = {
      event: event as UdoraInboxPayload['event'],
      orderId,
    };
    const r = await this.ingestion.writeInbox(conn, {
      eventId: uuid,
      source: 'webhook',
      signatureVerified: !!secret,
      payload,
      payloadHash: createHash('sha256').update(input.rawBody).digest('hex'),
      eventType: event,
    });
    if (r.duplicate) return { accepted: false, duplicate: true };
    if (input.processInline) {
      await this.ingestion.processInboxEvent(r.inboxId);
    } else {
      setImmediate(() => {
        this.ingestion.processInboxEvent(r.inboxId).catch((err: unknown) =>
          logger.error('udora inbox processing crashed', {
            inboxId: r.inboxId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      });
    }
    return { accepted: true, duplicate: false };
  }

  // The inbox applier (claimed, retried and dead-lettered by the ingestion core
  // exactly as for every provider). Throw ChannelParseError for a permanent
  // failure; any other error is retried with backoff.
  async apply(
    conn: ChannelconnectionRow,
    row: ChannelinboundeventRow,
  ): Promise<string | null> {
    const p = row.payload as Partial<UdoraInboxPayload> | null;
    const orderId = p && typeof p.orderId === 'number' ? p.orderId : null;
    if (!p || orderId === null)
      throw new ChannelParseError('Udora inbox row has no order id');
    const loaded = await this.stores.load(conn.shopId);
    if (!loaded || loaded.conn.id !== conn.id) {
      throw new ChannelParseError('Udora is not connected for this shop');
    }
    const udoraShopId = loaded.store.udoraShopId as number;
    if (p.event === 'order.cancelled' || p.event === 'order.finished') {
      const link = await this.importer.findLink(conn.id, orderId);
      if (!link) return String(orderId);
      if (p.event === 'order.cancelled')
        await this.importer.cancelFromUdora(conn, link);
      else await this.importer.finishedOnUdora(conn, link);
      return String(orderId);
    }
    // order.paid and the polling fallback: read the order with our own token.
    let raw: unknown;
    try {
      raw = await this.api.viewOrder(loaded.token, udoraShopId, orderId);
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        await this.stores.markRejected(conn.shopId, { alert: true });
        throw new Error('Udora refused the saved API token');
      }
      if (e instanceof UdoraThrottledError)
        throw new Error('Udora rate limit, will retry');
      if (e instanceof UdoraApiError && e.status === 404) {
        throw new ChannelParseError('Udora does not know this order');
      }
      throw e;
    }
    await this.stores.markAccepted(conn.shopId);
    const d = parseUdoraOrder(raw, loaded.store.currency);
    if (d.id !== orderId)
      throw new ChannelParseError('Udora returned a different order');
    await this.importer.upsert(conn, loaded.store, d);
    await this.db.execute(`UPDATE udorastore SET lastSyncAt = ? WHERE id = ?`, [
      new Date(),
      loaded.store.id,
    ]);
    return String(orderId);
  }
}
