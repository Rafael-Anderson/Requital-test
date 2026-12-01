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
  UdoraconnectionRow,
} from '../db/types';
import {
  UdoraApiError,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import { UdoraApiClient } from './udora-api.client';
import { UdoraImportService } from './udora-import.service';
import { parseUdoraOrder } from './udora-order-mapper';
import { verifyUdoraSignature, WEBHOOK_TOKEN_SHAPE } from './udora-security';
import {
  UdoraConnectionsService,
  UdoraPausedError,
  type UdoraLinkContext,
} from './udora-connections.service';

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
// A known token whose delivery fails the signature, or names a Udora shop that
// is not linked under this connection: 401 (Udora retries every 5 minutes, 28
// times, so an order for a shop linked in the meantime still arrives).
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
  // The linked Udora shop the event is for (absent on rows written before
  // several shops per Requital shop existed: then the shop's only link).
  udoraShopId?: number;
}

@Injectable()
export class UdoraWebhooksService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly ingestion: ChannelIngestionService,
    private readonly mappings: ChannelMappingsService,
    private readonly connections: UdoraConnectionsService,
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

  private async anchorOf(
    c: UdoraconnectionRow,
  ): Promise<ChannelconnectionRow | null> {
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE id = ? AND shopId = ? AND provider = 'udora'`,
      [c.channelConnectionId, c.shopId],
    );
    return rows[0] ?? null;
  }

  // 1. The connection comes ONLY from the URL token (SHA-256 lookup); 2. with a
  //    webhook secret on file the signature is mandatory and checked in
  //    constant time; 3. the body's shopId must be a Udora shop linked under
  //    THIS connection; 4. the delivery is written to the durable inbox,
  //    deduplicated on Udora's `uuid`; 5. 200 fast, processed after.
  async receive(input: {
    token: string;
    rawBody: Buffer;
    headers: Record<string, string | string[] | undefined>;
    processInline?: boolean;
  }): Promise<{ accepted: boolean; duplicate: boolean }> {
    if (!WEBHOOK_TOKEN_SHAPE.test(input.token))
      throw new UdoraWebhookNotFound();
    const conn = await this.connections.connectionByWebhookToken(input.token);
    if (!conn || !(await this.connections.isAvailable(conn.shopId)))
      throw new UdoraWebhookNotFound();
    const anchor = await this.anchorOf(conn);
    if (!anchor) throw new UdoraWebhookNotFound();
    if (
      input.rawBody.length === 0 ||
      input.rawBody.length > UDORA_WEBHOOK_MAX_BODY_BYTES
    ) {
      throw new UdoraWebhookMalformed();
    }
    const secret = this.connections.secretOf(conn);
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
    const links = await this.connections.linksOf(conn.id);
    let udoraShopId: number | null = null;
    if (body.shopId !== undefined && body.shopId !== null) {
      if (
        typeof body.shopId !== 'number' ||
        !links.some((l) => l.udoraShopId === body.shopId)
      ) {
        throw new UdoraWebhookRejected();
      }
      udoraShopId = body.shopId;
    }
    await this.connections.recordWebhook(conn.id);
    if (event === 'test') return { accepted: true, duplicate: false };
    if (udoraShopId === null) {
      // Udora documents shopId in every delivery; without it the shop is only
      // certain when this connection has exactly one linked shop.
      if (links.length !== 1) throw new UdoraWebhookMalformed();
      udoraShopId = links[0].udoraShopId;
    }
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
      udoraShopId,
    };
    const r = await this.ingestion.writeInbox(anchor, {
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

  private async contextFor(
    shopId: number,
    udoraShopId: number | undefined,
  ): Promise<UdoraLinkContext | null> {
    if (udoraShopId !== undefined)
      return this.connections.linkContext(shopId, udoraShopId);
    // A row from before several shops: the shop's only linked Udora shop.
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT udoraShopId FROM udorashoplink WHERE shopId = ? AND status = 'linked'`,
      [shopId],
    );
    if (rows.length !== 1) return null;
    return this.connections.linkContext(shopId, Number(rows[0].udoraShopId));
  }

  // The inbox applier (claimed, retried and dead-lettered by the ingestion core
  // exactly as for every provider). Throw ChannelParseError for a permanent
  // failure; any other error is retried with backoff (and a row that waited out
  // a refused token is put back in the queue once the token works again).
  async apply(
    conn: ChannelconnectionRow,
    row: ChannelinboundeventRow,
  ): Promise<string | null> {
    const p = row.payload as Partial<UdoraInboxPayload> | null;
    const orderId = p && typeof p.orderId === 'number' ? p.orderId : null;
    if (!p || orderId === null)
      throw new ChannelParseError('Udora inbox row has no order id');
    const lctx = await this.contextFor(
      conn.shopId,
      typeof p.udoraShopId === 'number' ? p.udoraShopId : undefined,
    );
    if (!lctx || lctx.anchor.id !== conn.id) {
      throw new ChannelParseError('This Udora shop is not linked');
    }
    if (p.event === 'order.cancelled' || p.event === 'order.finished') {
      const link = await this.importer.findLink(conn.id, orderId);
      if (!link) return String(orderId);
      if (p.event === 'order.cancelled')
        await this.importer.cancelFromUdora(conn.shopId, link);
      else {
        await this.db.execute(
          `UPDATE udoraorderinfo SET udoraStatus = 3, finishedOnUdoraAt = COALESCE(finishedOnUdoraAt, ?) WHERE channelOrderId = ? AND shopId = ?`,
          [new Date(), link.id, conn.shopId],
        );
        await this.importer.mirror(lctx, link, 3);
      }
      return String(orderId);
    }
    await this.refreshFromUdora(lctx, orderId);
    return String(orderId);
  }

  // order.paid, the polling fallback, the open-order sweep and the after-accept
  // phone refresh: read the order with the connection's own token
  // (GET /orders/view, through the call gate) and import or refresh it.
  async refreshFromUdora(
    lctx: UdoraLinkContext,
    orderId: number,
  ): Promise<string> {
    let raw: unknown;
    try {
      raw = await this.connections.call(
        lctx.connection.id,
        'orders/view',
        (t) => this.api.viewOrder(t, lctx.link.udoraShopId, orderId),
      );
    } catch (e) {
      // A paused / refused / throttled call is NOT a parse error: the inbox
      // retries it with backoff (and it is replayed once the token works).
      if (
        e instanceof UdoraPausedError ||
        e instanceof UdoraUnauthorizedError ||
        e instanceof UdoraThrottledError
      )
        throw e;
      if (e instanceof UdoraApiError && e.status === 404) {
        throw new ChannelParseError('Udora does not know this order');
      }
      throw e;
    }
    const d = parseUdoraOrder(raw, lctx.link.currency);
    if (d.id !== orderId)
      throw new ChannelParseError('Udora returned a different order');
    const outcome = await this.importer.upsert(lctx, d);
    await this.db.execute(
      `UPDATE udorashoplink SET lastSyncAt = ? WHERE id = ?`,
      [new Date(), lctx.link.id],
    );
    return outcome;
  }
}
