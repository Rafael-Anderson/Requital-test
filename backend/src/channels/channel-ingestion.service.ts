import { noteForBooks } from '../books/book-note';
import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService, type QueryParam } from '../database/database.service';
import { isDuplicateKeyError, isLockConflict } from '../database/mysql-errors';
import { decrypt } from '../common/crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { minorUnitFactor } from '../common/currency-minor-units';
import { minorToDecimal } from '../drivers/cash';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { ProductsService } from '../products/products.service';
import type { ConsumedRow } from '../products/product-order-items.service';
import { OrdersService } from '../orders/orders.service';
import { withShopOrderNumber } from '../orders/order-number';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { JobsService } from '../jobs/jobs.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type {
  ChannelconnectionRow,
  ChannelinboundeventRow,
  ChannelitemmappingRow,
  ChannelorderRow,
} from '../db/types';
import { ChannelConnectionsService } from './channel-connections.service';
import { ChannelProviderRegistry } from './channel-provider.registry';
import { sourceForMarketplaceChannel } from '../orders/order-sources';
import { assertCanonicalOrder } from './canonical-order';
import { inclusiveVat } from './inclusive-vat';
import {
  ChannelParseError,
  type CanonicalChannelOrder,
  type ParsedChannelEvent,
} from './channel.types';

export const CLEARED_BUT_ACCEPTED =
  'The marketplace says this order was accepted after you cleared it here. Check it there.';

const logger = createLogger('ChannelIngestion');

// Inbox retry policy. The marketplace's own acceptance window is short (Deliveroo
// documents 7 minutes in the UAE), so the first retries are fast; the tail is
// long because a row that is still failing after that is an operations problem,
// and `dead` rows are alerted on and replayable (see replay()).
export const INBOX_MAX_ATTEMPTS = 12;
const BACKOFF_SECONDS = [5, 15, 30, 60, 120, 300, 600, 900];
export const INBOX_LOCK_STALE_SECONDS = 300;
const MAX_BODY_BYTES = 1024 * 1024;

export function inboxBackoffSeconds(attempts: number): number {
  return (
    BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)] ?? 900
  );
}

// One response for EVERY way an inbound delivery can be refused: unknown
// provider, unparseable routing key, unknown location, disabled connection, no
// usable secret, bad signature. Same class, same body, so the sender learns
// nothing about which tenants or locations exist.
export class ChannelWebhookRejectedException extends UnauthorizedException {
  // For Requital's own records; never part of the answer.
  constructor(readonly reason: string = 'other') {
    super();
  }
}

export interface ReceiveInput {
  provider: string;
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
  // Tests drive processing themselves; the webhook controller leaves this off
  // and the row is processed right after the response is on its way.
  processInline?: boolean;
  // Facts the webhook URL itself carries (Deliveroo: the environment). Passed
  // to the provider's admitWebhook; never read from the body.
  context?: Record<string, string>;
}

export interface ReceiveResult {
  inboxId: number;
  duplicate: boolean;
  connectionId: number;
  // Which platform secret matched, by its place in admitWebhook's list. NULL =
  // the connection's own secret.
  platformSecretIndex: number | null;
}

// A provider whose inbox rows are applied by its own module instead of the
// marketplace parse/ingest path (Shopify: no desk, a customer row, frozen
// amounts, write-back). The row is claimed, retried and dead-lettered by
// processInboxEvent exactly as for any provider. Returns the external order id
// the row concerned, if any. Throw ChannelParseError for a permanent failure.
export type ChannelInboxApplier = (
  conn: ChannelconnectionRow,
  row: ChannelinboundeventRow,
) => Promise<string | null>;

type MappedLine = {
  lineIndex: number;
  productId: number;
  variantId: number | null;
};

export interface LinePlan {
  // Per canonical line, in order. null = no usable mapping.
  mapped: (MappedLine | null)[];
  unmapped: { externalItemId: string; externalName: string | null }[];
  resolved: Awaited<ReturnType<ProductsService['resolveOrderItems']>> | null;
  priceMismatch: unknown[] | null;
}

// Cuts to a column's real width in CHARACTERS (code points, as MySQL counts
// them), never in the middle of a surrogate pair, and drops lone surrogates that
// would make the whole insert fail. An accepted order is never rejected for the
// length of a free-text field.
export function clip(value: string | null | undefined, max: number): string {
  if (!value) return '';
  const wf = (value as string & { toWellFormed?: () => string }).toWellFormed
    ? (value as string & { toWellFormed: () => string }).toWellFormed()
    : value;
  const chars = Array.from(wf);
  return chars.length <= max ? wf : chars.slice(0, max).join('');
}

// Talabat's baseline (owner supplied, not on a public page: INFERRED).
export const SLO_TARGETS = { ingestionSuccessPct: 98.9, failurePct: 2.5 };

function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

// The event name a marketplace puts in the body, for the delivery log only.
function eventNameOf(payload: unknown): string | null {
  const e = (payload as { event?: unknown } | null)?.event;
  return typeof e === 'string' && /^[A-Za-z0-9._ -]{1,64}$/.test(e) ? e : null;
}

function decimalOrNull(minor: number | null, currency: string): string | null {
  return minor === null ? null : minorToDecimal(minor, currency);
}

@Injectable()
export class ChannelIngestionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly registry: ChannelProviderRegistry,
    private readonly connections: ChannelConnectionsService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
    private readonly notifications: OrderNotificationsService,
    private readonly currencyRates: CurrencyRatesService,
    private readonly jobs: JobsService,
    private readonly audit: AuditLogService,
  ) {}

  private readonly appliers = new Map<string, ChannelInboxApplier>();
  private readonly followUps = new Map<
    string,
    (conn: ChannelconnectionRow, payload: unknown) => Promise<void>
  >();

  // A provider's own work on a delivery AFTER it was applied (the order exists
  // by then). It is part of processing the inbox row: if it throws, the row is
  // retried like any other failure, so it must be idempotent.
  registerFollowUp(
    provider: string,
    fn: (conn: ChannelconnectionRow, payload: unknown) => Promise<void>,
  ): void {
    this.followUps.set(provider, fn);
  }

  registerApplier(provider: string, applier: ChannelInboxApplier): void {
    this.appliers.set(provider, applier);
  }

  // ---------------------------------------------------------------------------
  // 1. Receive. The only thing that happens before the acknowledgement is: route,
  //    verify, and write the delivery to the DURABLE inbox. Processing is after.
  // ---------------------------------------------------------------------------
  async receive(input: ReceiveInput): Promise<ReceiveResult> {
    const reject = (reason: string): never => {
      throw new ChannelWebhookRejectedException(reason);
    };
    const provider = this.registry.find(input.provider);
    if (!provider) return reject('other');
    if (input.rawBody.length > MAX_BODY_BYTES) return reject('too_big');

    let routingKey: string | null = null;
    try {
      routingKey = provider.extractRoutingKey(input.rawBody, input.headers);
    } catch {
      routingKey = null;
    }
    if (!routingKey || routingKey.length > 191) return reject('no_location');

    // routingKey is non-NULL only for an ENABLED connection and UNIQUE, so this
    // finds at most one row, and never a disabled or foreign-provider one.
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE routingKey = ?`,
      [`${provider.name}:${routingKey}`],
    );
    const conn = rows[0];
    // Best-effort timing equaliser: an unknown or disabled location does the same
    // HMAC work a known one does, so the response time does not say which exist.
    const burn = (reason: string): never => {
      try {
        provider.verifyWebhook({
          rawBody: input.rawBody,
          headers: input.headers,
          secrets: ['unknown-location-timing-equaliser'],
        });
      } catch {
        /* nothing to learn from it */
      }
      return reject(reason);
    };
    if (!conn) return burn('unknown_location');
    // (Ownership was proven when the connection was ENABLED, and its ids cannot
    // change while enabled, so nothing here may reject an enabled connection
    // for a later verification change: that would drop accepted orders.)

    // A connection's OWN secret is the only candidate when it has one: the
    // platform-level secret (shared by every merchant of an integrator) is used
    // only for a connection that has none, so one merchant holding the shared
    // secret can never sign for another merchant's connection. An undecryptable
    // own secret fails closed (no fallback).
    // A provider that decides per connection which platform secret applies
    // (Deliveroo: by the environment in the URL against the shop's own
    // environment) refuses here, before any signature work is trusted.
    let admitted: string[] | null = null;
    if (provider.admitWebhook) {
      admitted = await provider.admitWebhook(conn, input.context);
      if (admitted === null) return burn('wrong_environment');
    }
    const secrets: string[] = [];
    if (conn.webhookSecret) {
      try {
        secrets.push(sanitizeCredentialValue(decrypt(conn.webhookSecret)));
      } catch {
        /* an undecryptable secret is simply not a usable secret */
      }
    } else if (admitted) {
      secrets.push(...admitted.filter(Boolean));
    } else if (provider.capabilities.platformWebhookSecret) {
      secrets.push(
        ...(provider.platformWebhookSecrets?.() ?? []).filter(Boolean),
      );
    }
    if (secrets.length === 0) return burn('no_secret');

    const verified = provider.verifyWebhook({
      rawBody: input.rawBody,
      headers: input.headers,
      secrets,
    });
    if (!verified.valid) return reject(verified.reason ?? 'signature_mismatch');

    // The sender is authenticated from here on, so a precise error is fine.
    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Body is not valid JSON');
    }
    const payloadHash = sha256(input.rawBody);
    const result = await this.writeInbox(conn, {
      eventId: verified.eventId ?? payloadHash,
      source: 'webhook',
      eventType: eventNameOf(payload),
      signatureVerified: true,
      payload,
      payloadHash,
    });
    if (input.processInline && !result.duplicate) {
      await this.processInboxEvent(result.inboxId);
    } else if (!result.duplicate) {
      // After the response: a crash here loses nothing, the row is durable and
      // the sweep picks it up.
      setImmediate(() => {
        this.processInboxEvent(result.inboxId).catch((err: unknown) =>
          logger.error('inbox processing crashed', {
            inboxId: result.inboxId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      });
    }
    return {
      ...result,
      connectionId: conn.id,
      platformSecretIndex: conn.webhookSecret
        ? null
        : (verified.secretIndex ?? null),
    };
  }

  // Shared by the webhook path and the polling fallback. UNIQUE (connectionId,
  // eventId) turns a duplicate delivery (and a concurrent duplicate) into a no-op.
  async writeInbox(
    conn: ChannelconnectionRow,
    e: {
      eventId: string;
      source: 'webhook' | 'poll';
      signatureVerified: boolean;
      payload: unknown;
      payloadHash: string;
      // The provider's event/topic name when it is not inside the payload
      // (Shopify sends it in a header).
      eventType?: string | null;
    },
  ): Promise<{ inboxId: number; duplicate: boolean }> {
    try {
      const res = await this.db.execute(
        `INSERT INTO channelinboundevent
           (shopId, connectionId, provider, eventId, source, eventType, signatureVerified, payloadHash, payload, receivedAt, nextAttemptAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          conn.shopId,
          conn.id,
          conn.provider,
          e.eventId.slice(0, 191),
          e.source,
          e.eventType ? e.eventType.slice(0, 64) : null,
          e.signatureVerified,
          e.payloadHash,
          JSON.stringify(e.payload),
          // The JS clock, not the column default: every comparison in this
          // module (claim, backoff, stale sweep) is against Date.now(), and the
          // DB server's clock/timezone can differ (see JobsService.claimNextJob).
          new Date(),
          new Date(),
        ],
      );
      return { inboxId: res.insertId, duplicate: false };
    } catch (err) {
      if (isDuplicateKeyError(err) || isLockConflict(err)) {
        const rows = await this.db.query<RowDataPacket[]>(
          `SELECT id FROM channelinboundevent WHERE connectionId = ? AND eventId = ?`,
          [conn.id, e.eventId.slice(0, 191)],
        );
        if (rows[0]) return { inboxId: rows[0].id as number, duplicate: true };
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Process one inbox row. Claimed by CAS, so a webhook-triggered run, the
  //    sweep and a second instance can never process the same delivery twice.
  // ---------------------------------------------------------------------------
  async processInboxEvent(
    inboxId: number,
  ): Promise<'processed' | 'failed' | 'dead' | 'skipped'> {
    const now = new Date();
    const staleBefore = new Date(
      now.getTime() - INBOX_LOCK_STALE_SECONDS * 1000,
    );
    const claim = await this.db.execute(
      `UPDATE channelinboundevent
          SET status = 'processing', attempts = attempts + 1, lockedAt = ?
        WHERE id = ?
          AND ((status IN ('received', 'failed') AND nextAttemptAt <= ?)
               OR (status = 'processing' AND lockedAt < ?))`,
      [now, inboxId, now, staleBefore],
    );
    if (claim.affectedRows === 0) return 'skipped';

    const rows = await this.db.query<
      (ChannelinboundeventRow & RowDataPacket)[]
    >(`SELECT * FROM channelinboundevent WHERE id = ?`, [inboxId]);
    const row = rows[0];
    const conn = await this.connections.findById(row.connectionId);
    // The shop comes from the inbox row, written by receive() from the verified
    // connection. A payload can never choose it.
    if (!conn || conn.shopId !== row.shopId) {
      return this.settle(row, 'dead', 'connection no longer exists');
    }
    const applier = this.appliers.get(row.provider);
    if (applier) {
      if (row.payload === null || row.payload === undefined) {
        return this.settle(row, 'dead', 'payload was purged');
      }
      try {
        const externalOrderId = await applier(conn, row);
        await this.db.execute(
          `UPDATE channelinboundevent
              SET status = 'processed', processedAt = ?, lastError = NULL, externalOrderId = ?
            WHERE id = ?`,
          [
            new Date(),
            externalOrderId ? clip(externalOrderId, 191) : null,
            inboxId,
          ],
        );
        return 'processed';
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return this.settle(
          row,
          e instanceof ChannelParseError ? 'dead' : 'failed',
          message,
        );
      }
    }
    const provider = this.registry.find(row.provider);
    if (!provider) {
      return this.settle(row, 'failed', 'provider is not registered');
    }
    if (row.payload === null || row.payload === undefined) {
      return this.settle(row, 'dead', 'payload was purged');
    }
    let parsed: ParsedChannelEvent;
    try {
      parsed = provider.parseEvent(row.payload);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Deterministic: retrying the same bytes cannot succeed.
      return this.settle(
        row,
        e instanceof ChannelParseError ? 'dead' : 'failed',
        message,
      );
    }
    try {
      const externalOrderId = await this.applyEvent(conn, row, parsed);
      await this.followUps.get(row.provider)?.(conn, row.payload);
      await this.db.execute(
        `UPDATE channelinboundevent
            SET status = 'processed', processedAt = ?, lastError = NULL, externalOrderId = ?
          WHERE id = ?`,
        [
          new Date(),
          externalOrderId ? clip(externalOrderId, 191) : null,
          inboxId,
        ],
      );
      return 'processed';
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const permanent = e instanceof ChannelParseError;
      return this.settle(row, permanent ? 'dead' : 'failed', message);
    }
  }

  private async settle(
    row: ChannelinboundeventRow,
    outcome: 'failed' | 'dead',
    message: string,
  ): Promise<'failed' | 'dead'> {
    const exhausted = row.attempts >= INBOX_MAX_ATTEMPTS;
    const status = outcome === 'dead' || exhausted ? 'dead' : 'failed';
    await this.db.execute(
      `UPDATE channelinboundevent
          SET status = ?, lastError = ?, nextAttemptAt = ?, lockedAt = NULL
        WHERE id = ?`,
      [
        status,
        clip(message, 500),
        new Date(Date.now() + inboxBackoffSeconds(row.attempts) * 1000),
        row.id,
      ],
    );
    if (status === 'dead') {
      logger.error('channel inbox event is dead', {
        inboxId: row.id,
        shopId: row.shopId,
        provider: row.provider,
        error: message.slice(0, 200),
      });
    }
    return status;
  }

  private async applyEvent(
    conn: ChannelconnectionRow,
    row: ChannelinboundeventRow,
    parsed: ParsedChannelEvent,
  ): Promise<string | null> {
    switch (parsed.kind) {
      case 'ignored':
        return null;
      case 'order_new':
        await this.ingestOrder(conn, parsed.order, row.payloadHash);
        return parsed.order.externalOrderId;
      case 'order_status':
        await this.applyStatus(conn, row, parsed);
        return parsed.externalOrderId;
    }
  }

  // ---------------------------------------------------------------------------
  // 3. A new order.
  // ---------------------------------------------------------------------------
  async ingestOrder(
    conn: ChannelconnectionRow,
    order: CanonicalChannelOrder,
    payloadHash: string,
    // A provider whose orders are acknowledged automatically (noon) says so in
    // the merchant alert instead of "waiting for you to accept it".
    opts: { autoAccepted?: boolean } = {},
  ): Promise<'created' | 'needs_mapping' | 'duplicate'> {
    assertCanonicalOrder(order);
    // Cheap short-circuit only. The UNIQUE (connectionId, externalOrderId) insert
    // inside the transaction is the real arbiter.
    const existing = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM channelorder WHERE connectionId = ? AND externalOrderId = ?`,
      [conn.id, order.externalOrderId],
    );
    if (existing.length > 0) return 'duplicate';

    // Pool reads happen BEFORE the transaction (nested-pool rule).
    const plan = await this.planLines(conn, order);
    const alertTo = await this.notifications.resolveMerchantAlertRecipient(
      conn.shopId,
      conn.outletId,
    );
    const complete = plan.unmapped.length === 0 && plan.resolved !== null;
    const acceptBy = order.acceptBy ? new Date(order.acceptBy) : null;

    const outcome = await this.db.transaction(async (c) => {
      let channelOrderId: number;
      try {
        const [res] = await c.query(
          `INSERT INTO channelorder
             (shopId, connectionId, outletId, provider, externalOrderId, displayId, state, externalStatus,
              acceptBy, scheduledFor, confirmBy, currency, commissionAmount, cashDueAmount, priceMismatch, canonical,
              handover, payloadHash, receivedAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            conn.shopId,
            conn.id,
            conn.outletId,
            conn.provider,
            order.externalOrderId,
            order.displayId ? clip(order.displayId, 64) : null,
            complete ? 'pending_acceptance' : 'needs_mapping',
            order.externalStatus.slice(0, 32),
            acceptBy,
            order.scheduledFor ? new Date(order.scheduledFor) : null,
            order.confirmBy ? new Date(order.confirmBy) : null,
            order.currency,
            decimalOrNull(order.totals.commissionMinor, order.currency),
            decimalOrNull(order.totals.cashDueMinor, order.currency),
            plan.priceMismatch ? JSON.stringify(plan.priceMismatch) : null,
            JSON.stringify(order),
            order.handover,
            payloadHash,
            new Date(),
            new Date(),
          ],
        );
        channelOrderId = (res as { insertId: number }).insertId;
      } catch (e) {
        if (isDuplicateKeyError(e)) return 'duplicate' as const;
        throw e;
      }

      if (complete) {
        await this.createOrderRows(c, conn, order, plan, channelOrderId);
      } else {
        await this.recordUnmapped(c, conn, channelOrderId, plan.unmapped);
      }

      // No outlet number: the alert still goes, by email to the owner.
      {
        const label = clip(order.displayId ?? order.externalOrderId, 64);
        const body = complete
          ? opts.autoAccepted
            ? `New ${conn.provider} order ${label} arrived. Open Requital to prepare and ship it.`
            : `New ${conn.provider} order ${label} is waiting for you to accept it.`
          : `New ${conn.provider} order ${label} has items that are not set up yet. Map them in Requital so the order can be accepted.`;
        await this.jobs.enqueue(
          conn.shopId,
          'send_merchant_whatsapp_alert',
          { to: alertTo, body },
          `channelorder:${channelOrderId}:alert`,
          { tx: c },
        );
        await c.query(`UPDATE channelorder SET alertedAt = ? WHERE id = ?`, [
          new Date(),
          channelOrderId,
        ]);
      }
      return complete ? ('created' as const) : ('needs_mapping' as const);
    });

    if (outcome !== 'duplicate') {
      await this.audit.log(
        { shopId: conn.shopId, actorUserId: null, actorLabel: conn.provider },
        {
          action: 'channel_order.received',
          entityType: 'channelorder',
          after: {
            provider: conn.provider,
            externalOrderId: order.externalOrderId,
            state:
              outcome === 'created' ? 'pending_acceptance' : 'needs_mapping',
          },
        },
      );
    }
    return outcome;
  }

  // Looks up mappings and resolves the mapped lines through the same resolver
  // the storefront and admin use (variant label, unit cost capture, product
  // existence per shop). The payload's price always wins: resolveOrderItems is
  // handed it as the override, so a catalogue price or auto-discount can never
  // silently re-price what the marketplace charged.
  async planLines(
    conn: ChannelconnectionRow,
    order: Pick<CanonicalChannelOrder, 'lines' | 'currency'>,
  ): Promise<LinePlan> {
    // Every item was removed: nothing to look up.
    if (order.lines.length === 0)
      return { mapped: [], unmapped: [], resolved: [], priceMismatch: null };
    const ids = [...new Set(order.lines.map((l) => l.externalItemId))];
    const maps = await this.db.query<(ChannelitemmappingRow & RowDataPacket)[]>(
      `SELECT * FROM channelitemmapping
        WHERE shopId = ? AND provider = ? AND externalItemId IN (${ids.map(() => '?').join(', ')})`,
      [conn.shopId, conn.provider, ...ids],
    );
    const byId = new Map(maps.map((m) => [m.externalItemId, m]));
    const mapped: (MappedLine | null)[] = order.lines.map((l, lineIndex) => {
      const m = byId.get(l.externalItemId);
      return m
        ? { lineIndex, productId: m.productId, variantId: m.variantId }
        : null;
    });
    const itemFor = (i: number) => ({
      productId: mapped[i]!.productId,
      quantity: order.lines[i].quantity,
      variantId: mapped[i]!.variantId ?? undefined,
      priceOverride: Number(
        minorToDecimal(order.lines[i].unitPriceMinor, order.currency),
      ),
    });
    const markUnmapped = (i: number) => {
      mapped[i] = null;
    };

    // Resolve the mapped lines. A line whose mapping no longer works (product
    // deleted, a variant now required, a gift card) must not hide which lines are
    // fine: it is demoted to "unmapped" and the rest are resolved again.
    let resolved: LinePlan['resolved'] = null;
    for (;;) {
      const idx = mapped.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
      if (idx.length === 0) break;
      try {
        const r = await this.products.resolveOrderItems(
          conn.shopId,
          idx.map(itemFor),
        );
        const gifts = idx.filter((_, k) => r[k].product.isGiftCard);
        if (gifts.length > 0) {
          gifts.forEach(markUnmapped);
          continue;
        }
        resolved = r;
        break;
      } catch (e) {
        let demoted = false;
        for (const i of idx) {
          try {
            await this.products.resolveOrderItems(conn.shopId, [itemFor(i)]);
          } catch {
            markUnmapped(i);
            demoted = true;
          }
        }
        if (!demoted) throw e;
      }
    }

    const unmapped = order.lines
      .map((l, i) => ({ l, i }))
      .filter(({ i }) => mapped[i] === null)
      .map(({ l }) => ({
        externalItemId: l.externalItemId,
        externalName: clip(l.name, 255) || null,
      }));
    const dedup = [
      ...new Map(unmapped.map((u) => [u.externalItemId, u])).values(),
    ];

    return {
      mapped,
      unmapped: dedup,
      resolved,
      priceMismatch: await this.priceMismatch(conn, order, mapped, resolved),
    };
  }

  // Payload price vs the catalogue price of the mapped product. Only a flag:
  // the order keeps the payload's price. A line price includes modifiers, so a
  // difference is information for the merchant, not an error.
  private async priceMismatch(
    conn: ChannelconnectionRow,
    order: Pick<CanonicalChannelOrder, 'lines' | 'currency'>,
    mapped: (MappedLine | null)[],
    resolved: LinePlan['resolved'],
  ): Promise<unknown[] | null> {
    if (!resolved) return null;
    const shop = await this.db.query<RowDataPacket[]>(
      `SELECT currency, taxInclusive FROM shop WHERE id = ?`,
      [conn.shopId],
    );
    if ((shop[0]?.currency as string | undefined) !== order.currency)
      return null;
    const factor = minorUnitFactor(order.currency);
    const addTax =
      !shop[0].taxInclusive &&
      !!this.registry.find(conn.provider)?.sendsTaxInclusivePrices;
    const out: unknown[] = [];
    let k = 0;
    mapped.forEach((m, i) => {
      if (!m) return;
      const r = resolved[k++];
      const catalog =
        (r.variant?.price as string | undefined) ?? (r.product.price as string);
      const catalogMinor = Math.round(
        Number(catalog) *
          (addTax ? 1 + Number(r.taxRate ?? 0) / 100 : 1) *
          factor,
      );
      if (catalogMinor !== order.lines[i].unitPriceMinor) {
        out.push({
          externalItemId: order.lines[i].externalItemId,
          productId: m.productId,
          payloadMinor: order.lines[i].unitPriceMinor,
          catalogMinor,
        });
      }
    });
    return out.length > 0 ? out : null;
  }

  async recordUnmapped(
    c: PoolConnection,
    conn: ChannelconnectionRow,
    channelOrderId: number,
    unmapped: LinePlan['unmapped'],
  ): Promise<void> {
    for (const u of unmapped) {
      await c.query(
        `INSERT INTO channelunmappeditem (shopId, provider, externalItemId, externalName)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE occurrences = occurrences + 1, lastSeenAt = CURRENT_TIMESTAMP(3),
           resolvedAt = NULL, externalName = COALESCE(VALUES(externalName), externalName)`,
        [conn.shopId, conn.provider, u.externalItemId, u.externalName],
      );
      await c.query(
        `INSERT IGNORE INTO channelorderunmapped (channelOrderId, unmappedItemId)
         SELECT ?, id FROM channelunmappeditem WHERE shopId = ? AND provider = ? AND externalItemId = ?`,
        [channelOrderId, conn.shopId, conn.provider, u.externalItemId],
      );
    }
  }

  // The order, its lines, its stock hold and the link, on the caller's
  // transaction. No gateway session, no customer row, no customer notification.
  private async createOrderRows(
    c: PoolConnection,
    conn: ChannelconnectionRow,
    order: CanonicalChannelOrder,
    plan: LinePlan,
    channelOrderId: number,
  ): Promise<void> {
    const resolved = plan.resolved!;
    const lineIdx = plan.mapped
      .map((m, i) => (m ? i : -1))
      .filter((i) => i >= 0);
    const currency = order.currency;
    const captured = await this.currencyRates.resolveForCapture(currency, c);

    // Stock: held from arrival, exactly like checkout (CAS record + ledger), but
    // never refused. The aggregator has already taken the customer's money, and
    // turning an accepted order away because a count is stale would lose a sale
    // (accepted orders are never lost): the merchant sees the negative stock.
    const consumed: ConsumedRow[] = [];
    const ingredientsConsumed = await this.products.consumeForOrderItems(
      c,
      conn.shopId,
      conn.outletId,
      resolved.map(({ product, variant, quantity }) => ({
        productId: product.id as number,
        variantId: (variant?.id as number | undefined) ?? null,
        quantity,
        allowNegative: true,
      })),
      -1,
      { throwOnInsufficientStock: false, actorUserId: null, collect: consumed },
    );

    const t = order.totals;
    const cash = t.cashDueMinor ?? 0;
    // Retail prices contain the VAT Requital added to them, so it is captured
    // now at each product's own rate. Deliveroo itself sends no VAT figure.
    const vat =
      t.taxMinor === null &&
      conn.apiSuite === 'retail' &&
      this.registry.find(conn.provider)?.sendsTaxInclusivePrices
        ? inclusiveVat(
            resolved.map((r, k) => ({
              amountMinor: order.lines[lineIdx[k]].unitPriceMinor * r.quantity,
              taxRate: r.taxRate,
            })),
            t.discountMinor,
            currency,
          )
        : null;
    const customer = order.customer;
    const [res] = await withShopOrderNumber(c, conn.shopId, (shopOrderNumber) =>
      c.query(
        `INSERT INTO \`order\` (
           shopId, outletId, ingredientsConsumedAt, consumptionRecordedAt, customerId,
           customerName, customerPhone, customerEmail, customerAddress, deliveryNotes,
           channel, source, orderType, paymentMethod, status, paymentStatus, deliveryFee, taxAmount,
           discountAmount, total, trackingToken, shopOrderNumber, currency, rateBaseCurrency, exchangeRate
         ) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        [
          conn.shopId,
          conn.outletId,
          ingredientsConsumed ? new Date() : null,
          new Date(),
          // Minimal personal data: only what the marketplace sent. The NOT NULL
          // columns get '' (never a placeholder that looks like data).
          // Cut to the real column widths (order.customerName/Phone are
          // VARCHAR(191), address and notes TEXT).
          clip(customer.name, 191),
          clip(customer.phone, 191),
          clip(customer.address, 10000),
          customer.notes ? clip(customer.notes, 10000) : null,
          conn.provider,
          // The marketplace's own source entry; NULL (unknown) for a provider
          // with none (the test marketplace). orders/order-sources.ts.
          sourceForMarketplaceChannel(conn.provider),
          order.handover === 'merchant_delivery' ? 'delivery' : 'pickup',
          conn.provider,
          cash > 0 ? 'unpaid' : 'paid',
          decimalOrNull(t.deliveryFeeMinor, currency),
          vat ? vat.taxAmount : decimalOrNull(t.taxMinor, currency),
          decimalOrNull(t.discountMinor, currency),
          minorToDecimal(t.totalMinor, currency),
          shopOrderNumber,
          currency,
          captured?.rateBaseCurrency ?? null,
          captured?.exchangeRate ?? null,
        ],
      ),
    );
    const newOrderId = (res as { insertId: number }).insertId;

    const placeholders = resolved
      .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .join(', ');
    await c.query(
      `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase, autoDiscountAmount, unitCost, taxClassId, taxRate, taxAmount, note, marketplaceDiscountAmount)
       VALUES ${placeholders}`,
      resolved.flatMap((r, k) => {
        const line = order.lines[lineIdx[k]];
        return [
          newOrderId,
          r.product.id as number,
          r.product.name as string,
          (r.variant?.id as number | undefined) ?? null,
          r.variantLabel ?? null,
          r.quantity,
          // What the marketplace charged per unit, never the catalogue price.
          minorToDecimal(line.unitPriceMinor, currency),
          null,
          r.unitCost,
          vat ? r.taxClassId : null,
          vat ? r.taxRate : null,
          vat ? vat.lines[k] : decimalOrNull(line.taxMinor, currency),
          line.note ? clip(line.note, 255) : null,
          // What the marketplace says it discounted on this line (all units);
          // NULL when the payload did not say.
          decimalOrNull(line.discountMinor, currency),
        ];
      }),
    );
    await this.products.recordOrderConsumption(
      c,
      conn.shopId,
      newOrderId,
      consumed,
    );

    // Link, and drop the canonical snapshot now that the order holds the data.
    await c.query(
      `UPDATE channelorder SET orderId = ?, canonical = NULL, state = 'pending_acceptance', taxInclusive = ?, updatedAt = ?
        WHERE id = ?`,
      [newOrderId, vat ? 1 : null, new Date(), channelOrderId],
    );
    await noteForBooks(c, conn.shopId, 'order', newOrderId, 'placed');
  }

  // After a mapping is added or changed: try again every needs_mapping order of
  // this shop that was waiting on the item. Returns how many became real orders.
  async reevaluateWaiting(
    shopId: number,
    provider: string,
    externalItemIds: string[],
  ): Promise<number> {
    if (externalItemIds.length === 0) return 0;
    const waiting = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT co.id
         FROM channelorder co
         JOIN channelorderunmapped cu ON cu.channelOrderId = co.id
         JOIN channelunmappeditem ui ON ui.id = cu.unmappedItemId
        WHERE co.shopId = ? AND co.provider = ? AND co.state = 'needs_mapping'
          AND ui.shopId = co.shopId
          AND ui.externalItemId IN (${externalItemIds.map(() => '?').join(', ')})`,
      [shopId, provider, ...externalItemIds],
    );
    let created = 0;
    for (const w of waiting) {
      if (await this.retryNeedsMapping(shopId, w.id as number)) created += 1;
    }
    return created;
  }

  async retryNeedsMapping(
    shopId: number,
    channelOrderId: number,
  ): Promise<boolean> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE id = ? AND shopId = ? AND state = 'needs_mapping'`,
      [channelOrderId, shopId],
    );
    const co = rows[0];
    if (!co || !co.canonical) return false;
    const conn = await this.connections.findById(co.connectionId);
    if (!conn || conn.shopId !== shopId) return false;
    const order = co.canonical as CanonicalChannelOrder;
    const plan = await this.planLines(conn, order);
    if (plan.unmapped.length > 0 || plan.resolved === null) return false;

    return this.db.transaction(async (c) => {
      // The CAS is the arbiter: an upstream cancel (or a second retry) that got
      // here first leaves nothing to do.
      const [claim] = await c.query(
        `UPDATE channelorder SET priceMismatch = ?, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state = 'needs_mapping' AND orderId IS NULL`,
        [
          plan.priceMismatch ? JSON.stringify(plan.priceMismatch) : null,
          new Date(),
          channelOrderId,
          shopId,
        ],
      );
      if ((claim as { affectedRows: number }).affectedRows === 0) return false;
      await this.createOrderRows(c, conn, order, plan, channelOrderId);
      return true;
    });
  }

  // The marketplace changed the items of an order that is still waiting for a
  // mapping: the stored order takes the new lines and total, a new unknown item
  // is listed for mapping, and the order is made if nothing is unknown any more.
  // Safe against a mapping made at the same moment: the caller compares the order
  // with the marketplace once it exists.
  async changeWaitingOrder(
    conn: ChannelconnectionRow,
    channelOrderId: number,
    change: {
      lines: CanonicalChannelOrder['lines'];
      totalMinor: number | null;
      discountMinor: number | null;
    },
  ): Promise<void> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE id = ? AND shopId = ? AND state = 'needs_mapping'`,
      [channelOrderId, conn.shopId],
    );
    const before = rows[0]?.canonical as CanonicalChannelOrder | null;
    if (!before || change.lines.length === 0) return;
    const goods = (lines: CanonicalChannelOrder['lines']) =>
      lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
    const order: CanonicalChannelOrder = {
      ...before,
      lines: change.lines,
      totals: {
        ...before.totals,
        subtotalMinor: goods(change.lines),
        discountMinor: change.discountMinor ?? before.totals.discountMinor,
        totalMinor:
          change.totalMinor ??
          Math.max(
            0,
            before.totals.totalMinor -
              goods(before.lines) +
              goods(change.lines),
          ),
      },
    };
    const plan = await this.planLines(conn, order);
    await this.db.transaction(async (c) => {
      const [res] = await c.query(
        `UPDATE channelorder SET canonical = ?, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state = 'needs_mapping' AND orderId IS NULL`,
        [JSON.stringify(order), new Date(), channelOrderId, conn.shopId],
      );
      if ((res as { affectedRows: number }).affectedRows === 0) return;
      await this.recordUnmapped(c, conn, channelOrderId, plan.unmapped);
    });
    if (plan.unmapped.length === 0)
      await this.retryNeedsMapping(conn.shopId, channelOrderId);
  }

  // ---------------------------------------------------------------------------
  // 4. A status change from the marketplace.
  // ---------------------------------------------------------------------------
  private async applyStatus(
    conn: ChannelconnectionRow,
    row: ChannelinboundeventRow,
    ev: Extract<ParsedChannelEvent, { kind: 'order_status' }>,
  ): Promise<void> {
    let co = await this.findLink(conn.id, ev.externalOrderId);
    if (!co && ev.order) {
      await this.ingestOrder(conn, ev.order, row.payloadHash);
      co = await this.findLink(conn.id, ev.externalOrderId);
    }
    // Out of order: the status event beat `order.new`. Fail so the inbox retries
    // it shortly (and `dead` after the cap), never drop it.
    if (!co) throw new Error('order is not known yet');

    if (ev.status === 'accepted') {
      await this.markAcceptedExternally(co, ev.externalStatus);
      // The marketplace says a scheduled order is confirmed (done on its tablet,
      // or echoing our own confirm): record it so no alert or auto-confirm follows.
      // Keyed on confirmedAt, never on externalStatus, which a late 'accepted'
      // event overwrites.
      if (ev.externalStatus === 'confirmed') {
        await this.db.execute(
          `UPDATE channelorder SET confirmedAt = ?, updatedAt = ?
            WHERE id = ? AND shopId = ? AND state = 'accepted' AND confirmedAt IS NULL`,
          [new Date(), new Date(), co.id, co.shopId],
        );
      }
    } else if (ev.status === 'rejected' || ev.status === 'cancelled') {
      await this.closeUpstream(
        co,
        ev.status === 'rejected' ? 'rejected' : 'cancelled_upstream',
        ev.externalStatus,
      );
    } else {
      await this.db.execute(
        `UPDATE channelorder SET externalStatus = ?, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state NOT IN ('rejected', 'cancelled_upstream', 'cleared_late')`,
        [ev.externalStatus.slice(0, 32), new Date(), co.id, co.shopId],
      );
    }
  }

  private async findLink(connectionId: number, externalOrderId: string) {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ?`,
      [connectionId, externalOrderId],
    );
    return rows[0] ?? null;
  }

  // The marketplace says the order is accepted (accepted on its own tablet, or
  // by us a moment ago). Confirms our order; idempotent.
  async markAcceptedExternally(
    co: ChannelorderRow,
    externalStatus: string,
    actor?: TenantContext,
  ): Promise<void> {
    const res = await this.db.execute(
      `UPDATE channelorder SET state = 'accepted', externalStatus = ?, updatedAt = ?
        WHERE id = ? AND shopId = ? AND state = 'pending_acceptance'`,
      [externalStatus.slice(0, 32), new Date(), co.id, co.shopId],
    );
    if (res.affectedRows === 0) {
      // Cleared here as too late, but live on the marketplace after all: say so.
      await this.db.execute(
        `UPDATE channelorder SET externalStatus = ?, lastError = ?, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state = 'cleared_late'`,
        [
          externalStatus.slice(0, 32),
          CLEARED_BUT_ACCEPTED,
          new Date(),
          co.id,
          co.shopId,
        ],
      );
      await this.db.execute(
        `UPDATE channelorder SET externalStatus = ?, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state NOT IN ('rejected', 'cancelled_upstream', 'cleared_late')`,
        [externalStatus.slice(0, 32), new Date(), co.id, co.shopId],
      );
      return;
    }
    await this.confirmOrder(co, actor);
  }

  async confirmOrder(
    co: ChannelorderRow,
    actor?: TenantContext,
  ): Promise<void> {
    if (co.orderId === null) return;
    const ctx = actor ?? (await this.systemContext(co.shopId));
    try {
      await this.orders.updateStatus(
        ctx,
        co.orderId,
        { status: 'confirmed' },
        { channelDesk: true },
      );
    } catch (e) {
      // Already confirmed / moved on / cancelled: the state machine said no,
      // which is the idempotent answer.
      if (!(e instanceof ConflictException || e instanceof BadRequestException))
        throw e;
    }
  }

  // Staff cleared an order whose time to accept has passed. The marketplace is not
  // told, so externalStatus keeps its last word and the state says who closed it.
  // false = the order was answered, settled or already cleared meanwhile.
  async clearLate(co: ChannelorderRow, actor: TenantContext): Promise<boolean> {
    const now = new Date();
    const res = await this.db.execute(
      `UPDATE channelorder SET state = 'cleared_late', canonical = NULL, updatedAt = ?
        WHERE id = ? AND shopId = ? AND acceptBy < ?
          AND state IN ('needs_mapping', 'pending_acceptance')`,
      [now, co.id, co.shopId, now],
    );
    if (res.affectedRows === 0) return false;
    await this.cancelOrderOfClosedLink(co.id, co.shopId, actor);
    return true;
  }

  // Rejected or cancelled upstream: the state moves by CAS and the order goes
  // through the ordinary cancel path (status CAS + stock release by the
  // consumption record + invoice marker).
  async closeUpstream(
    co: ChannelorderRow,
    newState: 'rejected' | 'cancelled_upstream',
    externalStatus: string,
    actor?: TenantContext,
  ): Promise<void> {
    // canonical is dropped with the close: a never-mapped order that is now
    // finished has no use for the customer details it still holds.
    await this.db.execute(
      `UPDATE channelorder SET state = ?, externalStatus = ?, canonical = NULL, updatedAt = ?
        WHERE id = ? AND shopId = ? AND state IN ('needs_mapping', 'pending_acceptance', 'accepted', 'cleared_late')`,
      [newState, externalStatus.slice(0, 32), new Date(), co.id, co.shopId],
    );
    await this.cancelOrderOfClosedLink(co.id, co.shopId, actor);
  }

  // Cancels the order behind a link that is closed (rejected / cancelled
  // upstream). Deliberately does NOT depend on whether THIS call won the state
  // CAS: a first attempt that moved the state and then failed to cancel must be
  // finished by the retry (and by the sweep), or the order would be live on a
  // closed link forever. orderId is read AFTER the state is closed, so an order
  // a concurrent mapping retry created in between is seen.
  async cancelOrderOfClosedLink(
    channelOrderId: number,
    shopId: number,
    actor?: TenantContext,
  ): Promise<void> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT orderId, state FROM channelorder WHERE id = ? AND shopId = ?`,
      [channelOrderId, shopId],
    );
    const link = rows[0];
    if (
      !link ||
      link.orderId === null ||
      !['rejected', 'cancelled_upstream', 'cleared_late'].includes(
        link.state as string,
      )
    )
      return;
    const ctx = actor ?? (await this.systemContext(shopId));
    try {
      await this.orders.cancel(ctx, link.orderId as number, {
        channelDesk: true,
      });
    } catch (e) {
      if (e instanceof BadRequestException || e instanceof ConflictException) {
        // Already cancelled is what was wanted: nothing to tell. Delivered is
        // worth a visible note: the marketplace cancelled something the kitchen
        // already sent.
        const now = await this.db.query<RowDataPacket[]>(
          `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
          [link.orderId as number, shopId],
        );
        if (now[0]?.status === 'cancelled') return;
        await this.db.execute(
          `UPDATE channelorder SET lastError = ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
          [clip(e.message, 500), new Date(), channelOrderId, shopId],
        );
        return;
      }
      throw e;
    }
  }

  // The same synthetic context PaymentsService uses for webhook-driven status
  // changes: every shop has an admin to attribute the audit row to.
  async systemContext(shopId: number): Promise<TenantContext> {
    const adminRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM user WHERE shopId = ? AND role = 'admin' ORDER BY isOwner DESC, id ASC LIMIT 1`,
      [shopId],
    );
    if (!adminRows[0])
      throw new Error('shop has no admin user to attribute the change to');
    return {
      userId: adminRows[0].id as number,
      shopId,
      role: 'admin',
      outletId: null,
      // Recorded as the sync, never as the admin whose id it borrows.
      systemActorLabel: 'system (channel sync)',
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Operations: replay and the SLO numbers.
  // ---------------------------------------------------------------------------
  // Puts dead or failed rows of ONE shop back in the queue and runs them.
  async replay(
    shopId: number,
    inboxIds?: number[],
  ): Promise<{ requeued: number }> {
    const idClause = inboxIds?.length
      ? `AND id IN (${inboxIds.map(() => '?').join(', ')})`
      : '';
    const res = await this.db.execute(
      `UPDATE channelinboundevent
          SET status = 'failed', attempts = 0, nextAttemptAt = ?, lockedAt = NULL
        WHERE shopId = ? AND status IN ('failed', 'dead') AND payload IS NOT NULL ${idClause}`,
      [new Date(), shopId, ...(inboxIds ?? [])],
    );
    return { requeued: res.affectedRows };
  }

  // SLO hooks: Talabat asks for >= 98.9% order ingestion success and <= 2.5%
  // failure. Computed from the inbox only. A row counts as finished when it is
  // `processed` (success) or `failed`/`dead` (failure: a `failed` row is still
  // retrying, so the figure is the conservative one); `inFlight` counts toward
  // neither side. Which events Talabat itself counts is its to define (Q9).
  private summarise(by: Record<string, number>, sinceMinutes: number) {
    const processed = by.processed ?? 0;
    const failed = (by.failed ?? 0) + (by.dead ?? 0);
    const final = processed + failed;
    // null (never 100) when nothing has finished: no data is not perfect data.
    const pct = (n: number) =>
      final === 0 ? null : Math.round((n / final) * 1000) / 10;
    return {
      sinceMinutes,
      received: Object.values(by).reduce((a, b) => a + b, 0),
      processed,
      failed,
      dead: by.dead ?? 0,
      inFlight: (by.received ?? 0) + (by.processing ?? 0),
      ingestionSuccessPct: pct(processed),
      failurePct: pct(failed),
    };
  }

  async stats(opts: {
    shopId?: number;
    connectionId?: number;
    sinceMinutes: number;
  }) {
    const since = new Date(Date.now() - opts.sinceMinutes * 60_000);
    const where = ['receivedAt >= ?'];
    const params: QueryParam[] = [since];
    if (opts.shopId !== undefined) {
      where.push('shopId = ?');
      params.push(opts.shopId);
    }
    if (opts.connectionId !== undefined) {
      where.push('connectionId = ?');
      params.push(opts.connectionId);
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT status, COUNT(*) AS n FROM channelinboundevent
        WHERE ${where.join(' AND ')} GROUP BY status`,
      params,
    );
    return this.summarise(
      Object.fromEntries(rows.map((r) => [r.status as string, Number(r.n)])),
      opts.sinceMinutes,
    );
  }

  // One row per connection of the shop (including ones with no traffic), each
  // checked against the Talabat targets. Shop-scoped on BOTH tables.
  async statsByConnection(opts: { shopId: number; sinceMinutes: number }) {
    const since = new Date(Date.now() - opts.sinceMinutes * 60_000);
    const [conns, rows] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT id, provider, outletId, enabled FROM channelconnection WHERE shopId = ? ORDER BY id`,
        [opts.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT connectionId, status, COUNT(*) AS n FROM channelinboundevent
          WHERE receivedAt >= ? AND shopId = ? GROUP BY connectionId, status`,
        [since, opts.shopId],
      ),
    ]);
    const byConn = new Map<number, Record<string, number>>();
    for (const r of rows) {
      const m = byConn.get(r.connectionId as number) ?? {};
      m[r.status as string] = Number(r.n);
      byConn.set(r.connectionId as number, m);
    }
    return conns.map((c) => {
      const s = this.summarise(
        byConn.get(c.id as number) ?? {},
        opts.sinceMinutes,
      );
      return {
        connectionId: c.id as number,
        provider: c.provider as string,
        outletId: c.outletId as number,
        enabled: !!c.enabled,
        ...s,
        // null = nothing finished yet, so no verdict.
        meetsIngestionTarget:
          s.ingestionSuccessPct === null
            ? null
            : s.ingestionSuccessPct >= SLO_TARGETS.ingestionSuccessPct,
        meetsFailureTarget:
          s.failurePct === null ? null : s.failurePct <= SLO_TARGETS.failurePct,
      };
    });
  }
}
