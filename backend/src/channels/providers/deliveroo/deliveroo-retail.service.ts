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
import { AuditLogService } from '../../../audit-log/audit-log.service';
import { BranchRolesService } from '../../../branch-roles/branch-roles.service';
import { createLogger } from '../../../common/logging/logger';
import type { TenantContext } from '../../../common/tenant-context';
import { toMinorUnits } from '../../../common/currency-minor-units';
import { DatabaseService } from '../../../database/database.service';
import type { ChannelconnectionRow } from '../../../db/types';
import { FeaturesService } from '../../../features/features.service';
import { SchedulerService } from '../../../jobs/scheduler.service';
import { ProductReadService } from '../../../products/product-read.service';
import { buildVariantLabel } from '../../../products/variant-generator';
import { ChannelSweepService } from '../../channel-sweep.service';
import { ChannelConnectionsService } from '../../channel-connections.service';
import { ChannelWebhookRejectedException } from '../../channel-ingestion.service';
import { DeliverooCallError, errorCodeOf } from './deliveroo-api.client';
import { DeliverooChannelProvider } from './deliveroo-channel.provider';
import {
  liveEnvironment,
  platformCredentialsFor,
  webhookSecretFor,
  type DeliverooEnv,
} from './deliveroo-environment';
import {
  buildCatalogueDocument,
  catalogueItemId,
  pickingOrderInfo,
  type PickingOrderInfo,
  stableHash,
  summarizeEvent,
  unavailabilitiesBody,
  verifyDeliverooSignature,
  webhookPaths,
  type CatalogueItemInput,
  type DeliverooEventKind,
  type EventSummary,
} from './deliveroo-retail';
import { lookupSiteBrand } from './deliveroo-site-brand';

const logger = createLogger('DeliverooRetail');

// Catalogue sync pacing. Listings: Deliveroo allows 3 calls per site per 24 h
// (VERIFIED, catalogue-api-integration rate limits), so they are sent only after
// a successful catalogue upload. A master upload must not be repeated before
// its webhook (VERIFIED); an upload with no answer after an hour is retried.
const UPLOAD_PENDING_MS = 60 * 60_000;
const AUTO_SYNC_EVERY_MS = 5 * 60_000;
const MAX_ITEMS = 5000;
const EVENT_RETRY_AFTER_MS = 60_000;
const MAX_EVENT_ATTEMPTS = 5;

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
  ) {}

  onModuleInit(): void {
    this.sweep.registerPolledHandler(this.provider.name, (conn, payload) =>
      this.recordPolledOrder(conn, payload),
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
    await this.recordOrder(conn, env, info);
  }

  // The same follow-up for an order found by polling (webhook outage), run for
  // every open order of every poll. An order that is already recorded and
  // started is left alone, so an older poll answer never overwrites what a
  // newer webhook stored; one whose start-picking step was lost is picked up.
  async recordPolledOrder(
    conn: ChannelconnectionRow,
    payload: unknown,
  ): Promise<void> {
    const info = pickingOrderInfo(payload);
    if (!info) return;
    const known = await this.db.query<RowDataPacket[]>(
      `SELECT startPickingAt FROM deliverooorder WHERE connectionId = ? AND externalOrderId = ?`,
      [conn.id, info.externalOrderId],
    );
    if (known[0] && (known[0].startPickingAt || conn.apiSuite !== 'retail'))
      return;
    await this.recordOrder(conn, await this.provider.environmentOf(conn), info);
  }

  private async recordOrder(
    conn: ChannelconnectionRow,
    env: DeliverooEnv,
    info: PickingOrderInfo,
  ): Promise<void> {
    const now = new Date();
    await this.db.execute(
      `INSERT INTO deliverooorder
         (shopId, connectionId, environment, externalOrderId, displayId, status, itemsJson, remakeParentId, lastEventAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         displayId = COALESCE(VALUES(displayId), displayId),
         status = COALESCE(VALUES(status), status),
         itemsJson = IF(JSON_LENGTH(VALUES(itemsJson)) > 0, VALUES(itemsJson), itemsJson),
         remakeParentId = COALESCE(VALUES(remakeParentId), remakeParentId),
         lastEventAt = VALUES(lastEventAt),
         updatedAt = VALUES(updatedAt)`,
      [
        conn.shopId,
        conn.id,
        env,
        info.externalOrderId,
        info.displayId,
        info.status,
        JSON.stringify(info.items),
        info.remakeParentId,
        now,
        now,
      ],
    );
    if (info.status === 'placed' && conn.apiSuite === 'retail')
      await this.startPickingOnce(conn, info.externalOrderId);
  }

  private async startPickingOnce(
    conn: ChannelconnectionRow,
    externalOrderId: string,
  ) {
    // Claim first, so the webhook, a repeated delivery and the poll between
    // them start picking once.
    const claim = await this.db.execute(
      `UPDATE deliverooorder SET startPickingAt = ?, updatedAt = ?
        WHERE connectionId = ? AND externalOrderId = ? AND startPickingAt IS NULL`,
      [new Date(), new Date(), conn.id, externalOrderId],
    );
    if (claim.affectedRows !== 1) return;
    const res = await this.provider.startPicking(
      this.connections.bind(conn),
      externalOrderId,
    );
    if (!res.ok) {
      await this.db.execute(
        `UPDATE deliverooorder SET startPickingError = ?, updatedAt = ?
          WHERE connectionId = ? AND externalOrderId = ?`,
        [
          (res.message ?? 'failed').slice(0, 255),
          new Date(),
          conn.id,
          externalOrderId,
        ],
      );
    }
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
  ): Promise<{ duplicate: boolean; id: number | null }> {
    const eventId = verifyDeliverooSignature(
      rawBody,
      headers,
      webhookSecretFor(env),
    );
    if (!eventId) throw new ChannelWebhookRejectedException();
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Body is not valid JSON');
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
    if (res.affectedRows !== 1) return { duplicate: true, id: null };
    return { duplicate: false, id: res.insertId };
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
            ? await this.applyCatalogueEvent(env, summary)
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
      `UPDATE deliverooorder SET riderStatus = ?, riderFirstName = COALESCE(?, riderFirstName), riderUpdatedAt = ?, updatedAt = ?
        WHERE id = ?`,
      [
        s.riderStatus ?? 'unknown',
        s.riderFirstName ?? null,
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
    return { status: 'processed', reason: null, shopId };
  }

  private async applyCatalogueEvent(env: DeliverooEnv, s: EventSummary) {
    if (!s.uploadId)
      return { status: 'ignored', reason: 'no upload id', shopId: null };
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM deliveroocatalogue WHERE environment = ? AND lastUploadId = ?`,
      [env, s.uploadId],
    );
    const st = rows[0];
    if (!st)
      return { status: 'ignored', reason: 'unknown upload', shopId: null };
    const shopId = Number(st.shopId);
    if ((await this.envOfShop(shopId)) !== env)
      return {
        status: 'ignored',
        reason: 'environment mismatch',
        shopId: null,
      };
    if (s.eventType && s.eventType !== 'catalogue_upload')
      return { status: 'processed', reason: null, shopId };
    const ok = s.status === 'success';
    await this.db.execute(
      `UPDATE deliveroocatalogue SET lastUploadStatus = ?, lastError = ?, lastErrorAt = ?, updatedAt = ?
        WHERE connectionId = ?`,
      [
        ok ? 'success' : (s.status ?? 'failed').slice(0, 32),
        ok
          ? null
          : (s.errors?.join('; ') || 'Deliveroo rejected the catalogue').slice(
              0,
              500,
            ),
        ok ? null : new Date(),
        new Date(),
        Number(st.connectionId),
      ],
    );
    if (ok) {
      const conn = await this.connections.findById(Number(st.connectionId));
      if (conn) await this.afterUpload(conn);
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

  private async envOfShop(shopId: number): Promise<DeliverooEnv | null> {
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
      [conn.id, conn.shopId, env, `requital-${conn.shopId}`, new Date()],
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

  // The shop's sellable products, one catalogue item per variant, with the
  // outlet's availability. Prices in minor units of the shop's currency.
  async buildItems(conn: ChannelconnectionRow): Promise<{
    items: CatalogueItemInput[];
    availability: Map<string, boolean>;
  }> {
    const shop = await this.db.query<RowDataPacket[]>(
      `SELECT currency FROM shop WHERE id = ?`,
      [conn.shopId],
    );
    const currency = (shop[0]?.currency as string) || 'AED';
    const products = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, description, price, barcode
         FROM product
        WHERE shopId = ? AND status = 'Available' AND systemRole IS NULL
        ORDER BY id LIMIT ?`,
      [conn.shopId, MAX_ITEMS],
    );
    const items: CatalogueItemInput[] = [];
    const availability = new Map<string, boolean>();
    for (let i = 0; i < products.length; i += 200) {
      const chunk = products.slice(i, i + 200);
      const ids = chunk.map((p) => Number(p.id));
      const variants = await this.db.query<RowDataPacket[]>(
        `SELECT v.id, v.productId, v.price, v.barcode,
                ov1.value AS ov1, ov2.value AS ov2, ov3.value AS ov3
           FROM productvariant v
           LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
           LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
           LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
          WHERE v.productId IN (${ids.map(() => '?').join(', ')}) ORDER BY v.productId, v.\`order\`, v.id`,
        ids,
      );
      const loaded = await this.read.loadProductsWithRelations(
        ids,
        conn.outletId,
      );
      for (const p of chunk) {
        const pid = Number(p.id);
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
        const desc = plainText(p.description as string | null);
        const own = variants.filter((v) => Number(v.productId) === pid);
        if (own.length === 0) {
          items.push({
            productId: pid,
            variantId: null,
            name: String(p.name),
            description: desc,
            priceMinor: toMinorUnits(Number(p.price), currency),
            barcode: (p.barcode as string | null) ?? null,
          });
          availability.set(
            catalogueItemId(pid, null),
            sells(resp?.stockQuantity),
          );
        } else {
          for (const v of own) {
            const vid = Number(v.id);
            const label = buildVariantLabel([
              v.ov1 as string | null,
              v.ov2 as string | null,
              v.ov3 as string | null,
            ]);
            items.push({
              productId: pid,
              variantId: vid,
              name: label ? `${String(p.name)} - ${label}` : String(p.name),
              description: desc,
              priceMinor: toMinorUnits(Number(v.price ?? p.price), currency),
              barcode:
                (v.barcode as string | null) ??
                (p.barcode as string | null) ??
                null,
            });
            const vq = resp?.variants?.find((x) => x.id === vid)?.stockQuantity;
            availability.set(catalogueItemId(pid, vid), sells(vq));
          }
        }
        if (items.length >= MAX_ITEMS) break;
      }
      if (items.length >= MAX_ITEMS) break;
    }
    return { items: items.slice(0, MAX_ITEMS), availability };
  }

  // Push what changed: a new master catalogue when the item set or prices
  // changed (async; its webhook then triggers listings and availability), or
  // only the availability when stock changed. `force` re-sends both.
  async syncConnection(
    conn: ChannelconnectionRow,
    force = false,
  ): Promise<{
    uploaded: boolean;
    availability: boolean;
    message: string | null;
  }> {
    const result = {
      uploaded: false,
      availability: false,
      message: null as string | null,
    };
    try {
      if (conn.apiSuite !== 'retail')
        throw new DeliverooCallError(
          'This connection does not use the Retail suite',
        );
      if (!conn.externalBrandId)
        throw new DeliverooCallError('Set the Deliveroo brand id first');
      const site = this.siteOf(conn);
      const bound = this.connections.bind(conn);
      const x = await this.provider.session(bound);
      const state = await this.loadState(conn, x.env);
      const { items, availability } = await this.buildItems(conn);
      if (items.length === 0)
        throw new DeliverooCallError('There are no available products to send');
      const catalogueHash = stableHash(
        items.map((i) => [
          catalogueItemId(i.productId, i.variantId),
          i.name,
          i.priceMinor,
          i.barcode,
        ]),
      );
      const uploadedAt = dateOf(state.lastUploadAt);
      const pending =
        state.lastUploadStatus === 'uploaded' &&
        uploadedAt !== null &&
        Date.now() - uploadedAt.getTime() < UPLOAD_PENDING_MS;
      if ((force || catalogueHash !== state.lastCatalogueHash) && !pending) {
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
        const doc = buildCatalogueDocument(String(state.catalogueId), items);
        const put = await this.provider.api.uploadPresigned(
          j.upload_url,
          JSON.stringify(doc),
        );
        if (put < 200 || put >= 300)
          throw new DeliverooCallError(`The catalogue upload failed (${put})`);
        await this.ensureMappings(conn, items);
        await this.db.execute(
          `UPDATE deliveroocatalogue
              SET lastUploadId = ?, lastUploadStatus = 'uploaded', lastUploadAt = ?, lastCatalogueHash = ?,
                  itemCount = ?, environment = ?, lastError = NULL, lastErrorAt = NULL, updatedAt = ?
            WHERE connectionId = ?`,
          [
            j.upload_id.slice(0, 191),
            new Date(),
            catalogueHash,
            items.length,
            x.env,
            new Date(),
            conn.id,
          ],
        );
        result.uploaded = true;
      } else if (state.lastUploadStatus === 'success') {
        const availabilityHash = stableHash([...availability.entries()]);
        if (force || availabilityHash !== state.lastAvailabilityHash) {
          await this.pushAvailability(
            conn,
            site,
            String(state.catalogueId),
            availability,
          );
          await this.db.execute(
            `UPDATE deliveroocatalogue SET lastAvailabilityHash = ?, lastAvailabilityAt = ?, lastError = NULL, updatedAt = ? WHERE connectionId = ?`,
            [availabilityHash, new Date(), new Date(), conn.id],
          );
          result.availability = true;
        }
      }
    } catch (e) {
      result.message =
        e instanceof DeliverooCallError ? e.message : 'Deliveroo sync failed';
      if (!(e instanceof DeliverooCallError))
        logger.warn('deliveroo catalogue sync failed', {
          connectionId: conn.id,
          error: e instanceof Error ? e.name : 'unknown',
        });
      await this.db.execute(
        `UPDATE deliveroocatalogue SET lastError = ?, lastErrorAt = ?, updatedAt = ? WHERE connectionId = ?`,
        [result.message.slice(0, 500), new Date(), new Date(), conn.id],
      );
    }
    return result;
  }

  // After Deliveroo accepted an upload: list every item on the site (3 calls
  // per site per 24 h, so only here), then push availability.
  private async afterUpload(conn: ChannelconnectionRow): Promise<void> {
    try {
      const bound = this.connections.bind(conn);
      const x = await this.provider.session(bound);
      const state = await this.loadState(conn, x.env);
      const site = this.siteOf(conn);
      const { availability } = await this.buildItems(conn);
      const brand = encodeURIComponent(conn.externalBrandId ?? '');
      const res = await this.provider.api.request(
        x.creds,
        'PUT',
        `${x.bases.apiBase}/brands/${brand}/catalogue/${encodeURIComponent(String(state.catalogueId))}/listings`,
        {
          version: 'catalogue-listing-v1',
          site_ids: [site],
          listed_items: [...availability.keys()].map((id) => ({ id })),
        },
        x.env,
      );
      if (res.status >= 300)
        throw new DeliverooCallError(
          `Deliveroo did not accept the listings (${res.status})`,
        );
      await this.pushAvailability(
        conn,
        site,
        String(state.catalogueId),
        availability,
      );
      await this.db.execute(
        `UPDATE deliveroocatalogue SET lastListingsAt = ?, lastAvailabilityHash = ?, lastAvailabilityAt = ?, updatedAt = ? WHERE connectionId = ?`,
        [
          new Date(),
          stableHash([...availability.entries()]),
          new Date(),
          new Date(),
          conn.id,
        ],
      );
    } catch (e) {
      await this.db.execute(
        `UPDATE deliveroocatalogue SET lastError = ?, lastErrorAt = ?, updatedAt = ? WHERE connectionId = ?`,
        [
          (e instanceof DeliverooCallError
            ? e.message
            : 'Deliveroo sync failed'
          ).slice(0, 500),
          new Date(),
          new Date(),
          conn.id,
        ],
      );
    }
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
              d.catalogueId, d.itemCount, d.lastUploadStatus, d.lastUploadAt, d.lastListingsAt,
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
          `SELECT eventType, status, receivedAt, processedAt, externalOrderId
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
        ok: !result.message,
      },
    });
    return result;
  }

  // The order's Deliveroo record, for the order panel. The order must be this
  // shop's and readable at its outlet; nothing about the customer is returned.
  private async orderRecord(
    ctx: TenantContext,
    orderId: number,
    manage: boolean,
  ) {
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
    if (ctx.role === 'branch' && ctx.outletId !== Number(r.outletId))
      throw new NotFoundException();
    await this.branchRoles.assertPermission(
      ctx,
      Number(r.outletId),
      manage ? 'orders.manage' : 'orders.view',
    );
    return r;
  }

  async orderPanel(ctx: TenantContext, orderId: number) {
    const r = await this.orderRecord(ctx, orderId, false);
    const items = (Array.isArray(r.itemsJson) ? r.itemsJson : []) as {
      id: string;
      quantity: number;
      name: string;
    }[];
    return {
      externalOrderId: r.externalOrderId as string,
      displayId: (r.displayId as string | null) ?? null,
      status: (r.status as string | null) ?? null,
      environment: r.environment as string,
      remakeParentId: (r.remakeParentId as string | null) ?? null,
      startPickingAt: dateOf(r.startPickingAt),
      startPickingError: (r.startPickingError as string | null) ?? null,
      rider: r.riderStatus
        ? {
            status: r.riderStatus as string,
            firstName: (r.riderFirstName as string | null) ?? null,
            updatedAt: dateOf(r.riderUpdatedAt),
          }
        : null,
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
      })),
      canAmend: r.apiSuite === 'retail' && r.status === 'placed',
    };
  }

  private async boundFor(r: RowDataPacket) {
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
    if (!res.ok)
      throw new ConflictException(
        res.message ?? 'Deliveroo did not accept the change',
      );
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

  async substitutions(ctx: TenantContext, orderId: number, itemId: string) {
    const r = await this.orderRecord(ctx, orderId, true);
    try {
      return await this.provider.listSubstitutions(
        await this.boundFor(r),
        String(r.externalOrderId),
        itemId,
      );
    } catch (e) {
      throw new ConflictException(
        e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      );
    }
  }

  async substitute(
    ctx: TenantContext,
    orderId: number,
    itemId: string,
    substitutionId: string,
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
    const res = await this.provider.substituteWith(
      await this.boundFor(r),
      String(r.externalOrderId),
      item.id,
      item.quantity,
      substitutionId,
    );
    if (!res.ok)
      throw new ConflictException(
        res.message ?? 'Deliveroo did not accept the substitution',
      );
    await this.audit.logCtx(ctx, {
      action: 'order.deliveroo_item_substituted',
      entityType: 'order',
      entityId: orderId,
      metadata: { name: item.name, quantity: item.quantity },
    });
    return { ok: true };
  }
}

function dateOf(v: unknown): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function plainText(html: string | null): string | null {
  if (!html) return null;
  const t = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, 1000) : null;
}
