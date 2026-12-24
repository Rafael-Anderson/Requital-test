import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleInit,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2';
import {
  AuditLogService,
  staffActorLabel,
} from '../../../audit-log/audit-log.service';
import { BranchRolesService } from '../../../branch-roles/branch-roles.service';
import { createLogger } from '../../../common/logging/logger';
import { isOutletPinned } from '../../../common/outlet-scope';
import type { TenantContext } from '../../../common/tenant-context';
import { roundMoney, toMinorUnits } from '../../../common/currency-minor-units';
import { DatabaseService } from '../../../database/database.service';
import type { ChannelconnectionRow, ChannelorderRow } from '../../../db/types';
import { FeaturesService } from '../../../features/features.service';
import { SchedulerService } from '../../../jobs/scheduler.service';
import { ProductReadService } from '../../../products/product-read.service';
import { buildVariantLabel } from '../../../products/variant-generator';
import { ChannelSweepService } from '../../channel-sweep.service';
import { ChannelConnectionsService } from '../../channel-connections.service';
import {
  ChannelIngestionService,
  ChannelWebhookRejectedException,
} from '../../channel-ingestion.service';
import { DeliverooCallError, errorCodeOf } from './deliveroo-api.client';
import { DeliverooChannelProvider } from './deliveroo-channel.provider';
import {
  liveEnvironment,
  platformCredentialsFor,
  webhookSecretFor,
  webhookSecretsFor,
  type DeliverooEnv,
} from './deliveroo-environment';
import {
  buildCatalogueDocument,
  catalogueIdFor,
  catalogueItemId,
  pickingOrderInfo,
  type PickingOrderInfo,
  stableHash,
  summarizeEvent,
  unavailabilitiesBody,
  signingHeaderProblem,
  verifyDeliverooSignature,
  webhookPaths,
  type CatalogueItemInput,
  type DeliverooEventKind,
  type EventSummary,
} from './deliveroo-retail';
import {
  catalogueCountry,
  deliverooSellsIn,
  itemDescription,
  itemName,
  taxRateFor,
  validBarcode,
} from './deliveroo-catalogue-format';
import {
  explainErrors,
  explainWarnings,
  type CatalogueProblem,
  type SentItem,
} from './deliveroo-catalogue-problems';
import {
  absoluteApiUrl,
  DeliverooImagesService,
  productImagePath,
} from './deliveroo-images.service';
import { lookupSiteBrand } from './deliveroo-site-brand';
import {
  DeliverooOrderSyncService,
  type AskedChange,
  type SyncActor,
} from './deliveroo-order-sync.service';
import { orderOf, hasItemIds, orderSnapshot } from './deliveroo-order.mapper';
import type { ProviderCallResult } from '../../channel.types';

import { DeliverooWebhookLogService } from './deliveroo-webhook-log.service';
const logger = createLogger('DeliverooRetail');

// Catalogue sync pacing. Listings: Deliveroo allows 3 calls per site per 24 h
// (VERIFIED, catalogue-api-integration rate limits), so they are sent only when
// the set of items changed, after a successful catalogue upload. A master upload must not be repeated before
// its webhook (VERIFIED); an upload with no answer after an hour is retried.
const UPLOAD_PENDING_MS = 60 * 60_000;
const AUTO_SYNC_EVERY_MS = 5 * 60_000;
const MAX_ITEMS = 5000;
// A listing is asynchronous: availability waits for its webhook, but not longer
// than this. A failed listing is not repeated within the hour (3 a day allowed).
const LISTING_PENDING_MS = 10 * 60_000;
const LISTING_RETRY_MS = 60 * 60_000;
const MAX_SKIPPED_SHOWN = 200;
// start_picking must reach Deliveroo within 10 minutes or it rejects the order.
const START_PICKING_WINDOW_MS = 10 * 60_000;
// Seconds until the next try after the 1st, 2nd, ... failure (the last repeats).
const START_PICKING_BACKOFF_S = [15, 30, 60];
// Longer than one call can take, so a try lost in a restart is picked up again.
const START_PICKING_LEASE_MS = 60_000;
const EVENT_RETRY_AFTER_MS = 60_000;
const MAX_EVENT_ATTEMPTS = 5;

export interface SkippedItem {
  productId: number | null;
  name: string;
  reason: string;
}

type ConnRow = ChannelconnectionRow & RowDataPacket;

// Deliveroo Retail Platform Suite on top of the shared channel framework:
// the Picking order record (Deliveroo item ids, rider status), the rider / menu /
// catalogue webhooks, and the catalogue + availability push. Everything is
// behind the shop's `marketplace_channels` flag, a retail connection, and the
// environment guard (DeliverooChannelProvider.environmentOf).
@Injectable()
export class DeliverooRetailService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly connections: ChannelConnectionsService,
    private readonly provider: DeliverooChannelProvider,
    private readonly read: ProductReadService,
    private readonly audit: AuditLogService,
    private readonly branchRoles: BranchRolesService,
    private readonly scheduler: SchedulerService,
    private readonly sweep: ChannelSweepService,
    private readonly images: DeliverooImagesService,
    private readonly ingestion: ChannelIngestionService,
    private readonly orderSync: DeliverooOrderSyncService,
    private readonly webhookLog: DeliverooWebhookLogService,
  ) {}

  onModuleInit(): void {
    this.sweep.registerPolledHandler(this.provider.name, (conn, payload) =>
      this.recordPolledOrder(conn, payload),
    );
    // Part of processing the stored webhook, so an item change that could not be
    // kept is retried with it, and the Requital order exists by then.
    this.ingestion.registerFollowUp(this.provider.name, (conn, payload) =>
      conn.apiSuite === 'retail'
        ? this.recordPolledOrder(conn, payload)
        : Promise.resolve(),
    );
  }

  // --- Picking webhook follow-up ------------------------------------------

  // Called after the core accepted (verified, inboxed) a Picking or Order API
  // webhook. Keeps Deliveroo's item ids, and starts picking a newly placed
  // retail order at once so Deliveroo does not auto-reject it after 10 minutes
  // (VERIFIED, docs/picking.md).
  async recordPickingEvent(
    connectionId: number,
    env: DeliverooEnv,
    rawBody: Buffer,
  ): Promise<void> {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return;
    }
    const info = pickingOrderInfo(payload);
    if (!info) return;
    const conn = await this.connections.findById(connectionId);
    if (!conn || conn.provider !== 'deliveroo') return;
    await this.recordOrder(conn, env, info, orderOf(payload));
  }

  // The same follow-up for an order found by polling (webhook outage), run for
  // every open order of every poll, and after each stored webhook. For an order
  // that is already recorded and started only its items are compared (changed ones
  // are applied to the Requital order), so an older poll answer never overwrites
  // what a newer webhook stored; one whose start-picking step was lost is picked up.
  async recordPolledOrder(
    conn: ChannelconnectionRow,
    payload: unknown,
  ): Promise<void> {
    const info = pickingOrderInfo(payload);
    if (!info) return;
    const known = await this.db.query<RowDataPacket[]>(
      `SELECT id, startPickingAt FROM deliverooorder WHERE connectionId = ? AND externalOrderId = ?`,
      [conn.id, info.externalOrderId],
    );
    if (known[0] && conn.apiSuite !== 'retail') return;
    const order = orderOf(payload);
    if (known[0]?.startPickingAt) {
      await this.orderSync.record(conn, info, order);
      await this.orderSync.apply(Number(known[0].id));
      return;
    }
    await this.recordOrder(
      conn,
      await this.provider.environmentOf(conn),
      info,
      order,
    );
  }

  // After an item change was sent. Deliveroo answers with the whole changed order
  // (a changed item gets a new id): it is kept and applied to the Requital order
  // at once. A refusal changes nothing. No clear answer (a timeout, a server
  // error, an answer without the order) means reading the order back, now or in a
  // minute. Returns null when the change was made, else what to tell the user.
  async settleChange(
    r: RowDataPacket,
    asked: AskedChange[],
    res: ProviderCallResult,
    actor: SyncActor,
  ): Promise<string | null> {
    const id = Number(r.id);
    if (res.ok) {
      const info = pickingOrderInfo({ order: res.order });
      const conn = await this.connections.findById(Number(r.connectionId));
      const own = info?.externalOrderId === String(r.externalOrderId);
      if (conn && info && own)
        await this.recordOrder(
          conn,
          r.environment as DeliverooEnv,
          info,
          res.order,
          actor,
          asked,
        );
      if (!own || !orderSnapshot(res.order, true) || !hasItemIds(res.order))
        await this.orderSync.readBack(id, actor, asked);
      return null;
    }
    const refused = res.message ?? 'Deliveroo did not accept the change';
    if (!res.uncertain) return refused;
    if (!(await this.orderSync.readBack(id, actor, asked)))
      return `${refused}. Requital reads the order again in a minute. Check it before you try again.`;
    const now = await this.db.query<RowDataPacket[]>(
      `SELECT itemsJson FROM deliverooorder WHERE id = ?`,
      [id],
    );
    // Deliveroo can keep the item's id, so only the old quantity means refused.
    const left = (now[0]?.itemsJson ?? []) as {
      id: string;
      quantity: number;
    }[];
    return left.some((i) =>
      asked.some((a) => a.id === i.id && a.quantity === i.quantity),
    )
      ? refused
      : null;
  }

  private async recordOrder(
    conn: ChannelconnectionRow,
    env: DeliverooEnv,
    info: PickingOrderInfo,
    order: unknown,
    actor?: SyncActor,
    asked: AskedChange[] = [],
  ): Promise<void> {
    const isRetail = conn.apiSuite === 'retail';
    const seen = isRetail
      ? await this.orderSync.record(conn, info, order, { asked })
      : null;
    // Older than what is stored: nothing in it is news.
    if (seen && !seen.fresh) return;
    const now = new Date();
    await this.db.execute(
      `INSERT INTO deliverooorder
         (shopId, connectionId, environment, externalOrderId, displayId, status, itemsJson, remakeParentId,
          riderFlow, prepareFor, moreTimeMinutes, lastEventAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         displayId = COALESCE(VALUES(displayId), displayId),
         status = COALESCE(VALUES(status), status),
         itemsJson = IF(? OR JSON_LENGTH(VALUES(itemsJson)) = 0, itemsJson, VALUES(itemsJson)),
         remakeParentId = COALESCE(VALUES(remakeParentId), remakeParentId),
         riderFlow = COALESCE(VALUES(riderFlow), riderFlow),
         prepareFor = COALESCE(VALUES(prepareFor), prepareFor),
         moreTimeMinutes = COALESCE(VALUES(moreTimeMinutes), moreTimeMinutes),
         lastEventAt = VALUES(lastEventAt),
         updatedAt = VALUES(updatedAt)`,
      [
        conn.shopId,
        conn.id,
        env,
        info.externalOrderId,
        info.displayId,
        info.status,
        JSON.stringify(isRetail && !hasItemIds(order) ? [] : info.items),
        info.remakeParentId,
        info.riderFlow,
        info.prepareFor ? new Date(info.prepareFor) : null,
        info.moreTimeMinutes,
        now,
        now,
        // A Retail order's items are kept by record(), which knows their age.
        isRetail ? 1 : 0,
      ],
    );
    if (!isRetail) return;
    if (info.status === 'placed')
      await this.startPickingOnce(conn, info.externalOrderId);
    const row = seen ?? (await this.orderSync.record(conn, info, order));
    if (row) await this.orderSync.apply(row.id, actor);
  }

  private async startPickingOnce(
    conn: ChannelconnectionRow,
    externalOrderId: string,
  ) {
    // Claim first, so the webhook, a repeated delivery and the poll between
    // them start picking once. startPickingRetryAt is the lease of this try.
    const now = new Date();
    const claim = await this.db.execute(
      `UPDATE deliverooorder
          SET startPickingAt = ?, startPickingAttempts = 1, startPickingRetryAt = ?, updatedAt = ?
        WHERE connectionId = ? AND externalOrderId = ? AND startPickingAt IS NULL`,
      [
        now,
        new Date(now.getTime() + START_PICKING_LEASE_MS),
        now,
        conn.id,
        externalOrderId,
      ],
    );
    if (claim.affectedRows !== 1) return;
    await this.tryStartPicking(conn, externalOrderId, 1, now);
  }

  // One call, already claimed. A failure is stored and planned again until ten
  // minutes after the first try. Repeating is safe: Deliveroo answers 409 for an
  // order that was already started, which counts as done.
  private async tryStartPicking(
    conn: ChannelconnectionRow,
    externalOrderId: string,
    attempt: number,
    firstAt: Date,
  ): Promise<void> {
    const res = await this.provider.startPicking(
      this.connections.bind(conn),
      externalOrderId,
    );
    const now = Date.now();
    const wait =
      START_PICKING_BACKOFF_S[
        Math.min(attempt, START_PICKING_BACKOFF_S.length) - 1
      ] * 1000;
    const again =
      !res.ok && now + wait < firstAt.getTime() + START_PICKING_WINDOW_MS
        ? new Date(now + wait)
        : null;
    await this.db.execute(
      `UPDATE deliverooorder SET startPickingError = ?, startPickingRetryAt = ?, updatedAt = ?
        WHERE connectionId = ? AND externalOrderId = ?`,
      [
        res.ok ? null : (res.message ?? 'failed').slice(0, 255),
        again,
        new Date(now),
        conn.id,
        externalOrderId,
      ],
    );
  }

  @Cron('*/15 * * * * *')
  async startPickingTick() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('deliveroo-start-picking', 55, () =>
      this.retryStartPicking(),
    );
    await this.scheduler.runLocked('deliveroo-order-sync', 55, () =>
      this.orderSync.retry(),
    );
  }

  // Tries that failed, or that a restart cut off, for orders still waiting.
  async retryStartPicking(now = new Date()): Promise<void> {
    const due = await this.db.query<RowDataPacket[]>(
      `SELECT id, connectionId, externalOrderId, status, startPickingAt, startPickingAttempts
         FROM deliverooorder WHERE startPickingRetryAt <= ?
        ORDER BY startPickingRetryAt LIMIT 20`,
      [now],
    );
    await Promise.all(
      due.map(async (r) => {
        const firstAt = dateOf(r.startPickingAt);
        const expired =
          !firstAt ||
          now.getTime() >= firstAt.getTime() + START_PICKING_WINDOW_MS;
        if (r.status !== 'placed' || expired) {
          // Accepted, rejected or cancelled meanwhile, or too late to matter.
          await this.db.execute(
            `UPDATE deliverooorder
                SET startPickingRetryAt = NULL,
                    startPickingError = IF(status = 'placed', COALESCE(startPickingError, 'no answer'), NULL)
              WHERE id = ? AND startPickingRetryAt <= ?`,
            [r.id, now],
          );
          return;
        }
        const claim = await this.db.execute(
          `UPDATE deliverooorder
              SET startPickingRetryAt = ?, startPickingAttempts = startPickingAttempts + 1
            WHERE id = ? AND status = 'placed' AND startPickingRetryAt <= ?`,
          [new Date(now.getTime() + START_PICKING_LEASE_MS), r.id, now],
        );
        if (claim.affectedRows !== 1) return;
        const conn = await this.connections.findById(Number(r.connectionId));
        if (!conn) return;
        await this.tryStartPicking(
          conn,
          String(r.externalOrderId),
          Number(r.startPickingAttempts) + 1,
          firstAt,
        );
      }),
    );
  }

  // --- rider / menu / catalogue webhooks ------------------------------------

  // Signature FIRST (the environment's webhook secret from Platform admin);
  // every refusal is the same 401. A verified delivery is stored once (UNIQUE
  // environment + kind + delivery id) with a minimal summary, answered at once,
  // and applied right after the response (or by the sweep).
  async receiveEvent(
    env: DeliverooEnv,
    kind: DeliverooEventKind,
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ duplicate: boolean; id: number | null; secretLabel: string }> {
    const secrets = webhookSecretsFor(env);
    let eventId: string | null = null;
    let secretLabel = '';
    for (const s of secrets) {
      const id = verifyDeliverooSignature(rawBody, headers, s.secret);
      if (id && !eventId) [eventId, secretLabel] = [id, s.label];
    }
    if (!eventId)
      throw new ChannelWebhookRejectedException(
        signingHeaderProblem(headers) ??
          (secrets.length ? 'signature_mismatch' : 'no_secret'),
      );
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new ChannelWebhookRejectedException('bad_json');
    }
    const summary = summarizeEvent(kind, payload);
    const res = await this.db.execute(
      `INSERT IGNORE INTO deliverooevent (environment, kind, eventId, eventType, summaryJson, receivedAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        env,
        kind,
        eventId,
        summary.eventType,
        JSON.stringify(summary),
        new Date(),
      ],
    );
    if (res.affectedRows !== 1)
      return { duplicate: true, id: null, secretLabel };
    return { duplicate: false, id: res.insertId, secretLabel };
  }

  async processEvent(id: number): Promise<void> {
    const claim = await this.db.execute(
      `UPDATE deliverooevent SET status = 'processing', attempts = attempts + 1
        WHERE id = ? AND status = 'received'`,
      [id],
    );
    if (claim.affectedRows !== 1) return;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM deliverooevent WHERE id = ?`,
      [id],
    );
    const ev = rows[0];
    if (!ev) return;
    const env = ev.environment as DeliverooEnv;
    const summary = (ev.summaryJson ?? {}) as EventSummary;
    let outcome: {
      status: string;
      reason: string | null;
      shopId: number | null;
    };
    try {
      outcome =
        ev.kind === 'riders'
          ? await this.applyRider(env, summary)
          : ev.kind === 'catalogue'
            ? await this.applyCatalogueEvent(env, summary, Number(ev.attempts))
            : await this.applyMenuEvent(env, summary);
    } catch (e) {
      const attempts = Number(ev.attempts) || 1;
      await this.db.execute(
        `UPDATE deliverooevent SET status = ?, reason = ? WHERE id = ?`,
        [
          attempts >= MAX_EVENT_ATTEMPTS ? 'failed' : 'received',
          (e instanceof Error ? e.message : 'failed').slice(0, 191),
          id,
        ],
      );
      return;
    }
    await this.db.execute(
      `UPDATE deliverooevent SET status = ?, reason = ?, shopId = ?, processedAt = ? WHERE id = ?`,
      [outcome.status, outcome.reason, outcome.shopId, new Date(), id],
    );
  }

  // The order the rider event names, only in a shop whose Deliveroo
  // environment is the one the webhook URL named.
  private async applyRider(env: DeliverooEnv, s: EventSummary) {
    if (!s.orderId)
      return { status: 'ignored', reason: 'no order id', shopId: null };
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT d.id, d.shopId, d.connectionId, co.orderId
         FROM deliverooorder d
         LEFT JOIN channelorder co
           ON co.connectionId = d.connectionId AND co.externalOrderId = d.externalOrderId
        WHERE d.environment = ? AND d.externalOrderId = ?
        LIMIT 1`,
      [env, s.orderId],
    );
    const row = rows[0];
    if (!row)
      return { status: 'ignored', reason: 'unknown order', shopId: null };
    const shopId = Number(row.shopId);
    if ((await this.envOfShop(shopId)) !== env)
      return {
        status: 'ignored',
        reason: 'environment mismatch',
        shopId: null,
      };
    await this.db.execute(
      `UPDATE deliverooorder SET riderStatus = ?, riderFirstName = COALESCE(?, riderFirstName), riderEta = ?,
              riderCollectedAt = IF(?, COALESCE(riderCollectedAt, ?), riderCollectedAt), riderUpdatedAt = ?, updatedAt = ?
        WHERE id = ?`,
      [
        s.riderStatus ?? 'unknown',
        s.riderFirstName ?? null,
        s.riderEta ? new Date(s.riderEta) : null,
        s.allCollected ? 1 : 0,
        new Date(),
        new Date(),
        new Date(),
        Number(row.id),
      ],
    );
    if (row.orderId) {
      await this.audit.log(
        { shopId, actorUserId: null, actorLabel: 'Deliveroo' },
        {
          action: 'order.deliveroo_rider_status',
          entityType: 'order',
          entityId: Number(row.orderId),
          metadata: { riderStatus: s.riderStatus ?? 'unknown' },
        },
      );
    }
    // A rider who leaves with an order nobody accepted: Deliveroo accepts it by
    // itself (VERIFIED, orca-jit-orders). Read the status now, so staff do not
    // work on an order that is gone; the order webhook does the same later.
    if (s.allCollected) {
      const open = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
        `SELECT * FROM channelorder
          WHERE connectionId = ? AND externalOrderId = ? AND state = 'pending_acceptance'`,
        [Number(row.connectionId), s.orderId],
      );
      if (open[0]) await this.sweep.reconcileOne(open[0]);
    }
    return { status: 'processed', reason: null, shopId };
  }

  private async applyCatalogueEvent(
    env: DeliverooEnv,
    s: EventSummary,
    attempts: number,
  ) {
    if (!s.uploadId)
      return { status: 'ignored', reason: 'no upload id', shopId: null };
    const listing = s.eventType === 'update_catalogue_listing';
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM deliveroocatalogue
        WHERE environment = ? AND ${listing ? 'lastListingId' : 'lastUploadId'} = ?`,
      [env, s.uploadId],
    );
    const st = rows[0];
    if (!st) {
      // The answer can overtake the row that stores its id: look once more.
      if (attempts <= 1) throw new Error('unknown upload');
      return { status: 'ignored', reason: 'unknown upload', shopId: null };
    }
    const shopId = Number(st.shopId);
    if ((await this.envOfShop(shopId)) !== env)
      return {
        status: 'ignored',
        reason: 'environment mismatch',
        shopId: null,
      };
    if (!listing && s.eventType && s.eventType !== 'catalogue_upload')
      return { status: 'processed', reason: null, shopId };
    const ok = s.status === 'success';
    const sent = (st.sentItemsJson ?? []) as SentItem[];
    const problems: CatalogueProblem[] = ok
      ? explainWarnings(
          s.warnings ?? [],
          sent,
          (await this.images.cover(shopId)).url,
        )
      : explainErrors(s.errors ?? [], sent);
    const what = listing ? 'the list of products to show' : 'the catalogue';
    const error = ok
      ? null
      : s.status === 'internal_error'
        ? `Deliveroo had a problem of its own with ${what}. Requital will try again within the hour.`
        : `Deliveroo did not accept ${what}.${problems.length ? ' See what to fix below.' : ''}`;
    // A listing success keeps the photo and barcode warnings of the upload.
    const keep = listing && ok && problems.length === 0;
    await this.db.execute(
      `UPDATE deliveroocatalogue
          SET ${listing ? 'lastListingStatus' : 'lastUploadStatus'} = ?, lastError = ?, lastErrorAt = ?,
              problemsJson = ${keep ? 'problemsJson' : '?'}, updatedAt = ?
        WHERE connectionId = ?`,
      [
        ok ? 'success' : (s.status ?? 'failed').slice(0, 32),
        error,
        ok ? null : new Date(),
        ...(keep ? [] : [JSON.stringify(problems)]),
        new Date(),
        Number(st.connectionId),
      ],
    );
    if (ok) {
      const conn = await this.connections.findById(Number(st.connectionId));
      if (conn) await this.afterCatalogueAnswer(conn);
    }
    return { status: 'processed', reason: null, shopId };
  }

  private async applyMenuEvent(env: DeliverooEnv, s: EventSummary) {
    // Retail connections publish through the Catalogue API; a menu result is
    // recorded against the one shop whose connection uses that brand, if any.
    if (!s.brandId)
      return { status: 'ignored', reason: 'no brand id', shopId: null };
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT shopId FROM channelconnection WHERE provider = 'deliveroo' AND externalBrandId = ?`,
      [s.brandId],
    );
    const shops: number[] = [];
    for (const r of rows) {
      const shopId = Number(r.shopId);
      if ((await this.envOfShop(shopId)) === env) shops.push(shopId);
    }
    if (shops.length !== 1)
      return {
        status: 'ignored',
        reason: 'no single matching shop',
        shopId: null,
      };
    return { status: 'processed', reason: null, shopId: shops[0] };
  }

  async envOfShop(shopId: number): Promise<DeliverooEnv | null> {
    try {
      return await this.provider.environmentOf({ shopId });
    } catch {
      return null;
    }
  }

  // --- catalogue and availability -----------------------------------------

  private async loadState(conn: ChannelconnectionRow, env: DeliverooEnv) {
    await this.db.execute(
      `INSERT IGNORE INTO deliveroocatalogue (connectionId, shopId, environment, catalogueId, updatedAt)
       VALUES (?, ?, ?, ?, ?)`,
      [conn.id, conn.shopId, env, catalogueIdFor(conn.shopId), new Date()],
    );
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM deliveroocatalogue WHERE connectionId = ?`,
      [conn.id],
    );
    return rows[0];
  }

  private siteOf(conn: ChannelconnectionRow): string {
    // The docs do not say whether a site id equals the location id (TODO-CONFIRM);
    // an explicit site id wins, else the location id is used.
    const site = conn.externalSiteId || conn.externalLocationId;
    if (!site)
      throw new DeliverooCallError('Set the Deliveroo location id first');
    return site;
  }

  // The shop's sellable products in Deliveroo's format, one catalogue item per
  // variant, with the outlet's availability. A product Deliveroo would refuse is
  // left out with the reason: one bad item rejects the whole catalogue.
  async buildItems(conn: ChannelconnectionRow): Promise<{
    items: CatalogueItemInput[];
    availability: Map<string, boolean>;
    skipped: SkippedItem[];
  }> {
    const shop = await this.db.query<RowDataPacket[]>(
      `SELECT currency, countryCode, taxInclusive FROM shop WHERE id = ?`,
      [conn.shopId],
    );
    const currency = (shop[0]?.currency as string) || 'AED';
    const taxInclusive = !!shop[0]?.taxInclusive;
    const country = catalogueCountry(
      shop[0]?.countryCode as string | null,
      currency,
    );
    if (!country)
      throw new DeliverooCallError(
        "Set your shop's country in Settings first: Deliveroo's tax rates depend on it",
      );
    if (!deliverooSellsIn(country))
      throw new DeliverooCallError(
        "Deliveroo does not take catalogues for shops in your shop's country",
      );
    const taxClasses = await this.db.query<RowDataPacket[]>(
      `SELECT id, rate, isDefault FROM taxclass WHERE shopId = ?`,
      [conn.shopId],
    );
    const rateOf = (taxClassId: number | null) =>
      (
        (taxClassId !== null &&
          taxClasses.find((t) => Number(t.id) === taxClassId)) ||
        taxClasses.find((t) => !!t.isDefault)
      )?.rate as string | undefined;
    const products = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, description, price, barcode, thumbnail, taxClassId
         FROM product
        WHERE shopId = ? AND status = 'Available' AND systemRole IS NULL
        ORDER BY id LIMIT ?`,
      [conn.shopId, MAX_ITEMS],
    );
    const items: CatalogueItemInput[] = [];
    const availability = new Map<string, boolean>();
    const skipped: SkippedItem[] = [];
    let overflow = products.length >= MAX_ITEMS;
    for (let i = 0; i < products.length; i += 200) {
      const chunk = products.slice(i, i + 200);
      const ids = chunk.map((p) => Number(p.id));
      const marks = ids.map(() => '?').join(', ');
      const [variants, photos, loaded] = await Promise.all([
        this.db.query<RowDataPacket[]>(
          `SELECT v.id, v.productId, v.price, v.barcode, vi.url AS image,
                  ov1.value AS ov1, ov2.value AS ov2, ov3.value AS ov3
             FROM productvariant v
             LEFT JOIN productimage vi ON vi.id = v.imageId AND vi.productId = v.productId
             LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
             LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
             LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
            WHERE v.productId IN (${marks}) ORDER BY v.productId, v.\`order\`, v.id`,
          ids,
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT productId, url FROM productimage WHERE productId IN (${marks}) ORDER BY \`order\`, id`,
          ids,
        ),
        this.read.loadProductsWithRelations(ids, conn.outletId),
      ]);
      for (const p of chunk) {
        if (items.length >= MAX_ITEMS) {
          overflow = true;
          break;
        }
        const pid = Number(p.id);
        const rawName = String(p.name);
        const skip = (reason: string) =>
          skipped.push({
            productId: pid,
            name: rawName.trim().slice(0, 120) || `Product ${pid}`,
            reason,
          });
        const tax = taxRateFor(
          country,
          rateOf(p.taxClassId === null ? null : Number(p.taxClassId)),
        );
        if (!tax.ok) {
          skip(tax.reason);
          continue;
        }
        if (!itemName(rawName, null)) {
          skip('Its name is too short. Deliveroo needs at least 2 characters.');
          continue;
        }
        const full = loaded.get(pid);
        const resp = (full ? this.read.toResponse(full) : null) as {
          trackInventory?: boolean;
          continueSellingOutOfStock?: boolean;
          stockQuantity?: number | null;
          variants?: { id: number; stockQuantity: number | null }[];
        } | null;
        const sells = (qty: number | null | undefined) =>
          !resp ||
          resp.trackInventory === false ||
          resp.continueSellingOutOfStock === true ||
          qty === null ||
          qty === undefined ||
          qty > 0;
        const description = itemDescription(p.description as string | null);
        const main =
          usableImage(p.thumbnail) ??
          usableImage(photos.find((x) => Number(x.productId) === pid)?.url);
        const own = variants.filter((v) => Number(v.productId) === pid);
        const rows: (RowDataPacket | null)[] = own.length ? own : [null];
        for (const v of rows) {
          const vid = v ? Number(v.id) : null;
          const label = v
            ? buildVariantLabel([
                v.ov1 as string | null,
                v.ov2 as string | null,
                v.ov3 as string | null,
              ])
            : null;
          const image = usableImage(v?.image) ?? main;
          // Deliveroo shows this price to the customer, so it includes VAT.
          const listed = Number(v?.price ?? p.price);
          const priceMinor = toMinorUnits(
            taxInclusive
              ? listed
              : roundMoney(listed * (1 + Number(tax.value) / 100), currency),
            currency,
          );
          if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) {
            skip(
              `${label ? `${label}: its` : 'Its'} price is not valid. Set a price and sync again.`,
            );
            continue;
          }
          items.push({
            productId: pid,
            variantId: vid,
            name: itemName(rawName, label)!,
            description,
            priceMinor,
            taxRate: tax.value,
            // A barcode names one exact pack, so options never share the
            // product's own.
            barcode: validBarcode(
              (v?.barcode as string | null | undefined) ??
                (own.length <= 1 ? (p.barcode as string | null) : null),
            ),
            image: image ? absoluteApiUrl(productImagePath(pid, image)) : null,
          });
          const qty = v
            ? resp?.variants?.find((x) => x.id === vid)?.stockQuantity
            : resp?.stockQuantity;
          availability.set(catalogueItemId(pid, vid), sells(qty));
        }
      }
    }
    if (overflow)
      skipped.unshift({
        productId: null,
        name: `Products after the first ${MAX_ITEMS} items`,
        reason: `Requital sends at most ${MAX_ITEMS} items to Deliveroo.`,
      });
    return { items: items.slice(0, MAX_ITEMS), availability, skipped };
  }

  // Push what changed: a new master catalogue when anything in the document
  // changed (async; its webhook then triggers the listing, and that webhook the
  // availability), or only the availability when stock changed. `force` re-sends.
  async syncConnection(
    conn: ChannelconnectionRow,
    force = false,
  ): Promise<{
    uploaded: boolean;
    availability: boolean;
    // The last upload is still being checked, so nothing was sent.
    pending: boolean;
    skipped: number;
    message: string | null;
  }> {
    const result = {
      uploaded: false,
      availability: false,
      pending: false,
      skipped: 0,
      message: null as string | null,
    };
    try {
      if (conn.apiSuite !== 'retail')
        throw new DeliverooCallError(
          'This connection does not use the Retail suite',
        );
      if (!conn.externalBrandId)
        throw new DeliverooCallError('Set the Deliveroo brand id first');
      this.siteOf(conn);
      const x = await this.provider.session(this.connections.bind(conn));
      const state = await this.loadState(conn, x.env);
      const { items, availability, skipped } = await this.buildItems(conn);
      result.skipped = skipped.length;
      await this.db.execute(
        `UPDATE deliveroocatalogue SET skippedItemsJson = ? WHERE connectionId = ?`,
        [
          JSON.stringify({
            total: skipped.length,
            items: skipped.slice(0, MAX_SKIPPED_SHOWN),
          }),
          conn.id,
        ],
      );
      if (items.length === 0)
        throw new DeliverooCallError(
          skipped.length
            ? 'None of your products can be sent to Deliveroo yet. See why below.'
            : 'There are no available products to send',
        );
      const doc = buildCatalogueDocument(
        catalogueIdFor(conn.shopId),
        (await this.images.cover(conn.shopId)).url,
        items,
      );
      const catalogueHash = stableHash(doc);
      const age = ageOf(state.lastUploadAt);
      const pending =
        state.lastUploadStatus === 'uploaded' && age < UPLOAD_PENDING_MS;
      result.pending = pending;
      // Deliveroo's own failure: the same document again, an hour later.
      const retry =
        state.lastUploadStatus === 'internal_error' && age >= UPLOAD_PENDING_MS;
      if (
        (force || retry || catalogueHash !== state.lastCatalogueHash) &&
        !pending
      ) {
        const brand = encodeURIComponent(conn.externalBrandId);
        const res = await this.provider.api.request(
          x.creds,
          'POST',
          `${x.bases.apiBase}/brands/${brand}/catalogue/uploads`,
          {},
          x.env,
        );
        const j = res.json as {
          upload_url?: unknown;
          upload_id?: unknown;
        } | null;
        if (
          res.status >= 300 ||
          typeof j?.upload_url !== 'string' ||
          typeof j?.upload_id !== 'string'
        ) {
          throw new DeliverooCallError(
            `Deliveroo did not start the catalogue upload (${res.status}${errorCodeOf(res.json) ? `, ${errorCodeOf(res.json)}` : ''})`,
          );
        }
        const put = await this.provider.api.uploadPresigned(
          j.upload_url,
          JSON.stringify(doc),
        );
        if (put < 200 || put >= 300)
          throw new DeliverooCallError(`The catalogue upload failed (${put})`);
        await this.ensureMappings(conn, items);
        const sent: SentItem[] = items.map((i) => ({
          id: catalogueItemId(i.productId, i.variantId),
          productId: i.productId,
          name: i.name,
          image: i.image,
          barcode: i.barcode,
        }));
        await this.db.execute(
          `UPDATE deliveroocatalogue
              SET lastUploadId = ?, lastUploadStatus = 'uploaded', lastUploadAt = ?, lastCatalogueHash = ?,
                  sentItemsJson = ?, problemsJson = NULL, catalogueId = ?,
                  lastListingHash = IF(lastListingStatus IN ('sent', 'success'), lastListingHash, NULL),
                  lastAvailabilityHash = ${force ? 'NULL' : 'lastAvailabilityHash'},
                  itemCount = ?, environment = ?, lastError = NULL, lastErrorAt = NULL, updatedAt = ?
            WHERE connectionId = ?`,
          [
            j.upload_id.slice(0, 191),
            new Date(),
            catalogueHash,
            JSON.stringify(sent),
            doc.catalogue.id,
            items.length,
            x.env,
            new Date(),
            conn.id,
          ],
        );
        result.uploaded = true;
      } else if (state.lastUploadStatus === 'success') {
        result.availability = await this.publishToSite(
          conn,
          state,
          availability,
        );
      }
    } catch (e) {
      result.message = await this.saveSyncError(conn, e);
    }
    return result;
  }

  private async saveSyncError(
    conn: ChannelconnectionRow,
    e: unknown,
  ): Promise<string> {
    const message =
      e instanceof DeliverooCallError ? e.message : 'Deliveroo sync failed';
    if (!(e instanceof DeliverooCallError))
      logger.warn('deliveroo catalogue sync failed', {
        connectionId: conn.id,
        error: e instanceof Error ? e.name : 'unknown',
      });
    await this.db.execute(
      `UPDATE deliveroocatalogue SET lastError = ?, lastErrorAt = ?, updatedAt = ? WHERE connectionId = ?`,
      [message.slice(0, 500), new Date(), new Date(), conn.id],
    );
    return message;
  }

  // Deliveroo accepted an upload or a listing: take the next step now.
  private async afterCatalogueAnswer(
    conn: ChannelconnectionRow,
  ): Promise<void> {
    try {
      const x = await this.provider.session(this.connections.bind(conn));
      const state = await this.loadState(conn, x.env);
      if (state.lastUploadStatus !== 'success') return;
      const { availability } = await this.buildItems(conn);
      await this.publishToSite(conn, state, availability);
    } catch (e) {
      await this.saveSyncError(conn, e);
    }
  }

  // The accepted catalogue at the site: list its items when the set changed,
  // then, once Deliveroo has processed the listing, send the availability (an
  // item that is not listed yet answers 400). Returns whether it was sent.
  private async publishToSite(
    conn: ChannelconnectionRow,
    state: RowDataPacket,
    all: Map<string, boolean>,
  ): Promise<boolean> {
    const site = this.siteOf(conn);
    const catalogueId = String(state.catalogueId);
    // Only what the accepted catalogue holds: a product added since then is
    // unknown to Deliveroo and would fail the whole call.
    const sent = state.sentItemsJson
      ? new Set((state.sentItemsJson as SentItem[]).map((s) => s.id))
      : null;
    const availability = new Map(
      [...all].filter(([id]) => !sent || sent.has(id)),
    );
    if (availability.size === 0) return false;
    const ids = [...availability.keys()];
    const listingHash = stableHash([catalogueId, site, [...ids].sort()]);
    const same = listingHash === state.lastListingHash;
    const status = state.lastListingStatus as string | null;
    const age = ageOf(state.lastListingsAt);
    const listed = same && (status === 'success' || status === 'sent');
    if (status === 'sent' && age < LISTING_PENDING_MS) return false;
    if (!listed) {
      if (same && age < LISTING_RETRY_MS) return false;
      await this.sendListing(conn, site, catalogueId, ids, listingHash);
      return false;
    }
    const hash = stableHash([...availability.entries()]);
    if (hash === state.lastAvailabilityHash) return false;
    await this.pushAvailability(conn, site, catalogueId, availability);
    await this.db.execute(
      `UPDATE deliveroocatalogue SET lastAvailabilityHash = ?, lastAvailabilityAt = ?, lastError = NULL, updatedAt = ? WHERE connectionId = ?`,
      [hash, new Date(), new Date(), conn.id],
    );
    return true;
  }

  private async sendListing(
    conn: ChannelconnectionRow,
    site: string,
    catalogueId: string,
    ids: string[],
    hash: string,
  ): Promise<void> {
    const x = await this.provider.session(this.connections.bind(conn));
    const brand = encodeURIComponent(conn.externalBrandId ?? '');
    const res = await this.provider.api.request(
      x.creds,
      'PUT',
      `${x.bases.apiBase}/brands/${brand}/catalogue/${encodeURIComponent(catalogueId)}/listings`,
      {
        version: 'catalogue-listing-v1',
        site_ids: [site],
        listed_items: ids.map((id) => ({ id })),
      },
      x.env,
    );
    const ok = res.status < 300;
    const id = (res.json as { update_catalogue_listing_id?: unknown } | null)
      ?.update_catalogue_listing_id;
    await this.db.execute(
      `UPDATE deliveroocatalogue
          SET lastListingHash = ?, lastListingId = ?, lastListingStatus = ?, lastListingsAt = ?,
              lastAvailabilityHash = NULL, updatedAt = ?
        WHERE connectionId = ?`,
      [
        hash,
        ok && typeof id === 'string' ? id.slice(0, 191) : null,
        ok ? 'sent' : 'failed',
        new Date(),
        new Date(),
        conn.id,
      ],
    );
    if (res.status === 429)
      throw new DeliverooCallError(
        'Deliveroo allows only 3 product list changes a day. Requital will try again later.',
      );
    if (!ok)
      throw new DeliverooCallError(
        `Deliveroo did not accept the list of products to show (${res.status}${errorCodeOf(res.json) ? `, ${errorCodeOf(res.json)}` : ''})`,
      );
  }

  // PATCH .../catalogue/{catalogue}/item_unavailabilities/{site}: 1 call per
  // site per 100 ms (VERIFIED). Items are sent in batches of 500.
  private async pushAvailability(
    conn: ChannelconnectionRow,
    site: string,
    catalogueId: string,
    availability: Map<string, boolean>,
  ): Promise<void> {
    const x = await this.provider.session(this.connections.bind(conn));
    const brand = encodeURIComponent(conn.externalBrandId ?? '');
    const entries = [...availability.entries()];
    for (let i = 0; i < entries.length; i += 500) {
      if (i > 0) await new Promise((r) => setTimeout(r, 150));
      const res = await this.provider.api.request(
        x.creds,
        'PATCH',
        `${x.bases.apiBase}/brands/${brand}/catalogue/${encodeURIComponent(catalogueId)}/item_unavailabilities/${encodeURIComponent(site)}`,
        unavailabilitiesBody(new Map(entries.slice(i, i + 500))),
        x.env,
      );
      if (res.status >= 300)
        throw new DeliverooCallError(
          `Deliveroo did not accept the availability (${res.status}${errorCodeOf(res.json) ? `, ${errorCodeOf(res.json)}` : ''})`,
        );
    }
  }

  // An incoming Picking order's pos_item_id is our catalogue id, so each pushed
  // item maps straight back to its product (and variant).
  private async ensureMappings(
    conn: ChannelconnectionRow,
    items: CatalogueItemInput[],
  ) {
    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      await this.db.execute(
        `INSERT IGNORE INTO channelitemmapping (shopId, provider, externalItemId, productId, variantId, externalName)
         VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
        chunk.flatMap((it) => [
          conn.shopId,
          'deliveroo',
          catalogueItemId(it.productId, it.variantId),
          it.productId,
          it.variantId,
          it.name.slice(0, 255),
        ]),
      );
    }
  }

  // --- sweep -----------------------------------------------------------------

  @Cron('* * * * *')
  async tick() {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('deliveroo-retail-sweep', 55, () =>
      this.runOnce(),
    );
  }

  async runOnce(now = Date.now()): Promise<void> {
    // Hourly: the age limit of the webhook call record.
    if (new Date(now).getUTCMinutes() === 0)
      await this.webhookLog.prune().catch(() => undefined);
    const due = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM deliverooevent WHERE status = 'received' AND receivedAt < ? ORDER BY id LIMIT 50`,
      [new Date(now - EVENT_RETRY_AFTER_MS)],
    );
    for (const r of due) await this.processEvent(Number(r.id));
    const conns = await this.db.query<ConnRow[]>(
      `SELECT c.* FROM channelconnection c
         LEFT JOIN deliveroocatalogue d ON d.connectionId = c.id
        WHERE c.provider = 'deliveroo' AND c.apiSuite = 'retail' AND c.enabled = 1
          AND (d.updatedAt IS NULL OR d.updatedAt < ? OR d.syncRequestedAt IS NOT NULL)
        ORDER BY c.id LIMIT 20`,
      [new Date(now - AUTO_SYNC_EVERY_MS)],
    );
    for (const c of conns) {
      if (!(await this.features.isEnabled(c.shopId, 'marketplace_channels')))
        continue;
      const force = !!(
        await this.db.query<RowDataPacket[]>(
          `SELECT 1 FROM deliveroocatalogue WHERE connectionId = ? AND syncRequestedAt IS NOT NULL`,
          [c.id],
        )
      )[0];
      await this.syncConnection(c, force);
      await this.db.execute(
        `UPDATE deliveroocatalogue SET syncRequestedAt = NULL, updatedAt = ? WHERE connectionId = ?`,
        [new Date(), c.id],
      );
    }
  }

  // --- staff -----------------------------------------------------------------

  private async assertFlag(shopId: number) {
    if (!(await this.features.isEnabled(shopId, 'marketplace_channels')))
      throw new NotFoundException();
  }

  // Integrations > Deliveroo "Get brand ID": Deliveroo's Get Site Brand ID for
  // a site / location id, in THIS shop's environment (sandbox only for a shop in
  // sandbox mode, production only once the platform is live), with Requital's
  // platform credentials for that environment. Reads nothing from Deliveroo but
  // that one site, stores nothing, and only ever answers fixed messages.
  async siteBrand(ctx: TenantContext, siteId: string) {
    await this.assertFlag(ctx.shopId);
    const fail = (status: number, message: string, code: string) =>
      new HttpException({ statusCode: status, message, code }, status);
    const env = await this.envOfShop(ctx.shopId);
    if (!env)
      throw fail(
        HttpStatus.CONFLICT,
        "Deliveroo isn't live for your shop yet. Contact Requital support.",
        'not_live',
      );
    const creds = platformCredentialsFor(env);
    if (!creds)
      throw fail(
        HttpStatus.CONFLICT,
        'Requital has not finished setting up its Deliveroo connection. Contact Requital support.',
        'not_configured',
      );
    const r = await lookupSiteBrand(this.provider.api, env, creds, siteId);
    if (r.ok) return { siteId, brandId: r.brandId, environment: env };
    logger.warn('Deliveroo site brand lookup failed', {
      shopId: ctx.shopId,
      env,
      reason: r.reason,
      status: r.status,
      code: r.code,
    });
    switch (r.reason) {
      case 'invalid_site':
        throw fail(
          HttpStatus.BAD_REQUEST,
          'Enter a valid Deliveroo location id.',
          'invalid_site',
        );
      case 'not_found':
        throw fail(
          HttpStatus.NOT_FOUND,
          `Deliveroo could not find a site with id ${siteId}. Check the location id in the Deliveroo Developer Portal.`,
          'site_not_found',
        );
      case 'auth':
        throw fail(
          HttpStatus.BAD_GATEWAY,
          "Deliveroo did not accept Requital's credentials. Contact Requital support.",
          'auth_failed',
        );
      case 'forbidden':
        throw fail(
          HttpStatus.BAD_GATEWAY,
          "Deliveroo refused the brand lookup: the Site API is not included in the Deliveroo API suite Requital's credentials are enabled for. Contact Requital support.",
          'not_in_suite',
        );
      case 'rate_limited':
        throw fail(
          HttpStatus.TOO_MANY_REQUESTS,
          'Deliveroo is busy. Try again in a minute.',
          'rate_limited',
        );
      default:
        throw fail(
          HttpStatus.BAD_GATEWAY,
          'Could not get the brand id from Deliveroo. Try again, or enter it by hand.',
          'lookup_failed',
        );
    }
  }

  async overview(ctx: TenantContext) {
    const available = await this.features.isEnabled(
      ctx.shopId,
      'marketplace_channels',
    );
    if (!available) return { available: false };
    const environment = await this.envOfShop(ctx.shopId);
    const conns = await this.db.query<RowDataPacket[]>(
      `SELECT c.id, c.outletId, o.name AS outletName, c.externalLocationId, c.externalBrandId, c.externalSiteId,
              c.apiSuite, c.enabled, c.locationVerifiedAt, c.lastSyncAt, c.lastSyncStatus, c.lastError,
              d.catalogueId, d.itemCount, d.skippedItemsJson, d.problemsJson, d.lastListingStatus, d.lastUploadStatus, d.lastUploadAt, d.lastListingsAt,
              d.lastAvailabilityAt, d.lastError AS syncError, d.lastErrorAt AS syncErrorAt
         FROM channelconnection c
         JOIN outlet o ON o.id = c.outletId AND o.shopId = c.shopId
         LEFT JOIN deliveroocatalogue d ON d.connectionId = c.id
        WHERE c.shopId = ? AND c.provider = 'deliveroo'
        ORDER BY c.id`,
      [ctx.shopId],
    );
    const ids = conns.map((c) => Number(c.id));
    const inbox = ids.length
      ? await this.db.query<RowDataPacket[]>(
          `SELECT COALESCE(eventType, LEFT(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.event')), 64)) AS eventType,
                  status, receivedAt, processedAt, externalOrderId
             FROM channelinboundevent WHERE connectionId IN (${ids.map(() => '?').join(', ')})
            ORDER BY id DESC LIMIT 20`,
          ids,
        )
      : [];
    const events = await this.db.query<RowDataPacket[]>(
      `SELECT kind, eventType, status, reason, receivedAt, processedAt
         FROM deliverooevent WHERE shopId = ? ORDER BY id DESC LIMIT 20`,
      [ctx.shopId],
    );
    return {
      available: true,
      environment,
      liveEnvironment: liveEnvironment(),
      platform: environment
        ? {
            hasCredentials: !!platformCredentialsFor(environment),
            hasWebhookSecret: !!webhookSecretFor(environment),
          }
        : null,
      webhookPaths: environment ? webhookPaths(environment) : null,
      cover: await this.coverInfo(ctx.shopId),
      connections: conns.map((c) => ({
        id: Number(c.id),
        outletId: Number(c.outletId),
        outletName: c.outletName as string,
        locationId: (c.externalLocationId as string | null) ?? null,
        brandId: (c.externalBrandId as string | null) ?? null,
        siteId: (c.externalSiteId as string | null) ?? null,
        apiSuite: (c.apiSuite as string | null) ?? null,
        enabled: !!c.enabled,
        verified: !!c.locationVerifiedAt,
        lastSyncAt: dateOf(c.lastSyncAt),
        lastError: (c.lastError as string | null) ?? null,
        catalogue: c.catalogueId
          ? {
              itemCount: c.itemCount === null ? null : Number(c.itemCount),
              lastUploadStatus: (c.lastUploadStatus as string | null) ?? null,
              lastUploadAt: dateOf(c.lastUploadAt),
              lastListingsAt: dateOf(c.lastListingsAt),
              lastAvailabilityAt: dateOf(c.lastAvailabilityAt),
              lastError: (c.syncError as string | null) ?? null,
              lastErrorAt: dateOf(c.syncErrorAt),
              problems: (c.problemsJson ?? []) as CatalogueProblem[],
              skipped: (c.skippedItemsJson ?? { total: 0, items: [] }) as {
                total: number;
                items: SkippedItem[];
              },
            }
          : null,
      })),
      deliveries: [
        ...inbox.map((r) => ({
          source: 'orders',
          eventType: (r.eventType as string | null) ?? null,
          status: r.status as string,
          receivedAt: dateOf(r.receivedAt),
          processedAt: dateOf(r.processedAt),
          orderRef: (r.externalOrderId as string | null) ?? null,
        })),
        ...events.map((r) => ({
          source: r.kind as string,
          eventType: (r.eventType as string | null) ?? null,
          status: r.status as string,
          receivedAt: dateOf(r.receivedAt),
          processedAt: dateOf(r.processedAt),
          orderRef: null,
        })),
      ]
        .sort(
          (a, b) =>
            (b.receivedAt?.getTime() ?? 0) - (a.receivedAt?.getTime() ?? 0),
        )
        .slice(0, 30),
    };
  }

  // The cover image: `path` is relative to the API (or absolute, on S3).
  private async coverInfo(shopId: number) {
    const { path, isDefault } = await this.images.cover(shopId);
    return { path, isDefault };
  }

  async uploadCover(ctx: TenantContext, file: Express.Multer.File) {
    await this.assertFlag(ctx.shopId);
    await this.images.uploadCover(ctx.shopId, file);
    return this.coverChanged(ctx, 'uploaded');
  }

  async resetCover(ctx: TenantContext) {
    await this.assertFlag(ctx.shopId);
    await this.images.setCover(ctx.shopId, null);
    return this.coverChanged(ctx, 'default');
  }

  // The next sync (within 5 minutes) sends it: the document changed.
  private async coverChanged(ctx: TenantContext, to: string) {
    await this.audit.logCtx(ctx, {
      action: 'channel.deliveroo_cover_changed',
      entityType: 'shop',
      entityId: ctx.shopId,
      metadata: { to },
    });
    return this.coverInfo(ctx.shopId);
  }

  async requestSync(ctx: TenantContext, connectionId: number) {
    await this.assertFlag(ctx.shopId);
    const rows = await this.db.query<ConnRow[]>(
      `SELECT * FROM channelconnection WHERE id = ? AND shopId = ? AND provider = 'deliveroo'`,
      [connectionId, ctx.shopId],
    );
    const conn = rows[0];
    if (!conn) throw new NotFoundException();
    if (!conn.enabled)
      throw new ConflictException('Enable the connection before syncing');
    const result = await this.syncConnection(conn, true);
    await this.audit.logCtx(ctx, {
      action: 'channel.deliveroo_sync',
      entityType: 'channelconnection',
      entityId: conn.id,
      metadata: {
        uploaded: result.uploaded,
        availability: result.availability,
        skipped: result.skipped,
        ok: !result.message,
      },
    });
    return result;
  }

  // The order's Deliveroo record, for the order panel. The order must be this
  // shop's and readable at its outlet; nothing about the customer is returned.
  async orderRecord(ctx: TenantContext, orderId: number, manage: boolean) {
    await this.assertFlag(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id AS orderId, o.outletId, d.*, c.apiSuite
         FROM \`order\` o
         JOIN channelorder co ON co.orderId = o.id AND co.shopId = o.shopId
         JOIN deliverooorder d ON d.connectionId = co.connectionId AND d.externalOrderId = co.externalOrderId
         JOIN channelconnection c ON c.id = d.connectionId AND c.shopId = o.shopId
        WHERE o.id = ? AND o.shopId = ?
        LIMIT 1`,
      [orderId, ctx.shopId],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException();
    if (isOutletPinned(ctx) && ctx.outletId !== Number(r.outletId))
      throw new NotFoundException();
    await this.branchRoles.assertPermission(
      ctx,
      Number(r.outletId),
      manage ? 'orders.manage' : 'orders.view',
    );
    return r;
  }

  private async barcodesOf(shopId: number, itemIds: string[]) {
    const found = new Map<string, string[]>();
    if (!itemIds.length) return found;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT m.externalItemId AS id, v.barcode AS vBarcode, v.sku AS vSku, p.barcode AS pBarcode, p.sku AS pSku
         FROM channelitemmapping m
         JOIN product p ON p.id = m.productId AND p.shopId = m.shopId
         LEFT JOIN productvariant v ON v.id = m.variantId AND v.productId = p.id
        WHERE m.shopId = ? AND m.provider = 'deliveroo' AND m.externalItemId IN (${itemIds.map(() => '?').join(', ')})`,
      [shopId, ...itemIds],
    );
    for (const r of rows) {
      // A variant is only itself: the product's own code would match its sisters too.
      const own =
        r.vBarcode || r.vSku ? [r.vBarcode, r.vSku] : [r.pBarcode, r.pSku];
      found.set(
        r.id as string,
        (own as (string | null)[]).filter((c): c is string => !!c?.trim()),
      );
    }
    return found;
  }

  async orderPanel(ctx: TenantContext, orderId: number) {
    const r = await this.orderRecord(ctx, orderId, false);
    const items = (Array.isArray(r.itemsJson) ? r.itemsJson : []) as {
      id: string;
      quantity: number;
      name: string;
      plu?: string | null;
    }[];
    const picked = (r.pickedJson ?? {}) as Record<string, boolean>;
    const codes = await this.barcodesOf(
      ctx.shopId,
      items.flatMap((i) => i.plu ?? []),
    );
    return {
      externalOrderId: r.externalOrderId as string,
      displayId: (r.displayId as string | null) ?? null,
      status: (r.status as string | null) ?? null,
      environment: r.environment as string,
      remakeParentId: (r.remakeParentId as string | null) ?? null,
      startPickingAt: dateOf(r.startPickingAt),
      startPickingError: (r.startPickingError as string | null) ?? null,
      startPickingRetrying: !!r.startPickingRetryAt,
      rider: r.riderStatus
        ? {
            status: r.riderStatus as string,
            firstName: (r.riderFirstName as string | null) ?? null,
            updatedAt: dateOf(r.riderUpdatedAt),
          }
        : null,
      riderEta: dateOf(r.riderEta),
      riderCollectedAt: dateOf(r.riderCollectedAt),
      justInTime: r.riderFlow === 'JUST_IN_TIME',
      prepareFor: dateOf(r.prepareFor),
      moreTimeMinutes:
        r.moreTimeMinutes === null ? null : Number(r.moreTimeMinutes),
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        picked: picked[i.id] === true,
        // What a scanner reads on it, for picking with the phone.
        codes: (i.plu && codes.get(i.plu)) || [],
      })),
      // Why a change Deliveroo confirmed is not on the Requital order yet.
      itemsError: (r.syncError as string | null) ?? null,
      itemsPending:
        Number(r.appliedVersion) !== Number(r.snapshotVersion) || !!r.readBack,
      canAmend: r.apiSuite === 'retail' && r.status === 'placed',
      canAskMoreTime:
        r.apiSuite === 'retail' &&
        r.status === 'placed' &&
        r.riderFlow === 'JUST_IN_TIME' &&
        r.moreTimeMinutes === null &&
        (!r.riderStatus || /unassigned$/.test(String(r.riderStatus))),
    };
  }

  async boundFor(r: RowDataPacket) {
    const conn = await this.connections.findById(Number(r.connectionId));
    if (!conn) throw new NotFoundException();
    return this.connections.bind(conn);
  }

  async updateItems(
    ctx: TenantContext,
    orderId: number,
    amendments: { itemId: string; finalQuantity: number }[],
  ) {
    const r = await this.orderRecord(ctx, orderId, true);
    if (r.apiSuite !== 'retail' || r.status !== 'placed')
      throw new ConflictException(
        'Items can only be changed before the order is accepted',
      );
    const items = (Array.isArray(r.itemsJson) ? r.itemsJson : []) as {
      id: string;
      quantity: number;
      name: string;
    }[];
    const list = amendments.map((a) => {
      const item = items.find((i) => i.id === a.itemId);
      if (!item) throw new BadRequestException('Unknown item');
      if (a.finalQuantity < 0 || a.finalQuantity >= item.quantity)
        throw new BadRequestException(
          'The new quantity must be lower than the ordered quantity',
        );
      return {
        itemId: item.id,
        quantity: item.quantity,
        finalQuantity: a.finalQuantity,
        name: item.name,
      };
    });
    const res = await this.provider.updateItemQuantities(
      await this.boundFor(r),
      String(r.externalOrderId),
      list,
    );
    const failed = await this.settleChange(
      r,
      list.map((l) => ({
        id: l.itemId,
        quantity: l.quantity,
        leaves: l.finalQuantity === 0,
      })),
      res,
      actorOf(ctx),
    );
    if (failed) throw new ConflictException(failed);
    await this.audit.logCtx(ctx, {
      action: 'order.deliveroo_items_changed',
      entityType: 'order',
      entityId: orderId,
      metadata: {
        items: list.map((l) => ({
          name: l.name,
          from: l.quantity,
          to: l.finalQuantity,
        })),
      },
    });
    return { ok: true };
  }

  // Replacements for one item. Deliveroo wants to know how many are needed, and
  // its sandbox also wants a word to search for.
  async substitutions(
    ctx: TenantContext,
    orderId: number,
    itemId: string,
    q: { quantity?: number; needle?: string } = {},
  ) {
    const { r, item, quantity } = await this.replaceable(
      ctx,
      orderId,
      itemId,
      q.quantity,
    );
    try {
      return await this.provider.listSubstitutions(
        await this.boundFor(r),
        String(r.externalOrderId),
        item.id,
        { quantity, needle: q.needle?.trim() || undefined },
      );
    } catch (e) {
      throw new ConflictException(
        e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      );
    }
  }

  // The open order, its item, and how many replacements were asked for: at least
  // one, and never more than the customer ordered.
  private async replaceable(
    ctx: TenantContext,
    orderId: number,
    itemId: string,
    wanted?: number,
  ) {
    const r = await this.orderRecord(ctx, orderId, true);
    if (r.apiSuite !== 'retail' || r.status !== 'placed')
      throw new ConflictException(
        'Items can only be changed before the order is accepted',
      );
    const items = (Array.isArray(r.itemsJson) ? r.itemsJson : []) as {
      id: string;
      quantity: number;
      name: string;
    }[];
    const item = items.find((i) => i.id === itemId);
    if (!item) throw new BadRequestException('Unknown item');
    const quantity = wanted ?? item.quantity;
    if (quantity < 1 || quantity > item.quantity)
      throw new BadRequestException(
        `Choose a quantity from 1 to ${item.quantity}`,
      );
    return { r, item, quantity };
  }

  async substitute(
    ctx: TenantContext,
    orderId: number,
    itemId: string,
    substitutionId: string,
    wanted?: number,
  ) {
    const { r, item, quantity } = await this.replaceable(
      ctx,
      orderId,
      itemId,
      wanted,
    );
    const res = await this.provider.substituteWith(
      await this.boundFor(r),
      String(r.externalOrderId),
      item.id,
      item.quantity,
      quantity,
      substitutionId,
    );
    const failed = await this.settleChange(
      r,
      [{ id: item.id, quantity: item.quantity, leaves: true }],
      res,
      actorOf(ctx),
    );
    if (failed) throw new ConflictException(failed);
    await this.audit.logCtx(ctx, {
      action: 'order.deliveroo_item_substituted',
      entityType: 'order',
      entityId: orderId,
      metadata: { name: item.name, quantity },
    });
    return { ok: true };
  }
}

function actorOf(ctx: TenantContext): SyncActor {
  return { userId: ctx.userId, label: staffActorLabel(ctx) ?? null };
}

function dateOf(v: unknown): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

// Milliseconds since then; Infinity when it never happened.
function ageOf(v: unknown): number {
  const d = dateOf(v);
  return d ? Date.now() - d.getTime() : Infinity;
}

function usableImage(url: unknown): string | null {
  return typeof url === 'string' && /^(https?:\/\/|\/uploads\/)/.test(url)
    ? url
    : null;
}
