import { diagnoseUdoraError } from './udora-diagnostics';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { decrypt, encrypt } from '../common/crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import type {
  ChannelconnectionRow,
  UdoraconnectionRow,
  UdorashoplinkRow,
} from '../db/types';
import {
  UdoraApiClient,
  UdoraThrottledError,
  UdoraUnauthorizedError,
  type UdoraShop,
  UdoraPausedError,
} from './udora-api.client';
import { UdoraRateLimiter, udoraOwnBudget } from './udora-rate-limit';
import {
  newWebhookToken,
  validateUdoraCredentials,
  webhookTokenHash,
} from './udora-security';

const logger = createLogger('UdoraConnections');

export const UDORA_FLAG = 'udora_integration';
export const UDORA_PROVIDER = 'udora';
const ALERT_INTERVAL_HOURS = 24;
// Orders created on Udora more than this before a shop is linked are never
// imported (theory review A3): the first sync brings the shop's OPEN orders and
// the last 24 hours, never a history flood.
export const UDORA_IMPORT_LOOKBACK_MS = 24 * 3600_000;
export const UDORA_DISPLAY_NAME_MAX = 100;

// Defined with the other Udora errors (udora-api.client.ts); re-exported here
// for the existing importers.
export { UdoraPausedError } from './udora-api.client';

export interface UdoraLinkView {
  id: number;
  udoraShopId: number;
  udoraShopName: string | null;
  displayName: string | null;
  name: string;
  currency: string | null;
  outletId: number;
  outletName: string | null;
  writeBackEnabled: boolean;
  lastSyncAt: Date | null;
  // When the last poll ran, successful or not (NULL = not since this was added).
  lastAttemptAt: Date | null;
  lastError: string | null;
}

export interface UdoraConnectionView {
  id: number;
  credentialStatus: 'rejected' | null;
  credentialStatusAt: Date | null;
  throttledUntil: Date | null;
  hasWebhookSecret: boolean;
  webhookPath: string | null;
  lastWebhookAt: Date | null;
  // Newest successful poll across the connection's linked shops (NULL = none yet).
  lastSyncAt: Date | null;
  lastError: string | null;
  holdingShopCount: number | null;
  connectedAt: Date | null;
  links: UdoraLinkView[];
}

export interface UdoraView {
  available: boolean;
  connections: UdoraConnectionView[];
}

export interface UdoraShopChoice extends UdoraShop {
  // linked under THIS Requital shop (any of its connections) / elsewhere
  linkedHere: boolean;
  linkedElsewhere: boolean;
}

export interface UdoraLinkContext {
  connection: UdoraconnectionRow;
  link: UdorashoplinkRow;
  anchor: ChannelconnectionRow;
}

export function linkDisplayName(l: {
  displayName: string | null;
  udoraShopName: string | null;
  udoraShopId: number;
}): string {
  return (
    l.displayName?.trim() ||
    l.udoraShopName?.trim() ||
    `Udora shop ${l.udoraShopId}`
  );
}

// Udora seller connections. A connection is ONE API token (one Udora holding):
// its token and optional webhook signing secret (encrypted, write-only), its own
// webhook URL, its credential health. Under it, one or more of the Udora shops
// the token sees are LINKED, each to one Requital outlet, with a display name
// and its own write-back switch (OFF by default). A Udora shop is linked to at
// most one Requital shop on the platform (UNIQUE linkedUdoraShopKey).
//
// Every authenticated Udora call goes through call(): it re-reads the
// connection, refuses to send anything while the token is rejected or Udora
// asked us to wait (429), keeps to half of Udora's per-method budget, and records
// a 401/403 or 429 the moment Udora answers one. Nothing here returns, logs or
// audits a credential.
@Injectable()
export class UdoraConnectionsService {
  readonly limiter = new UdoraRateLimiter();

  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly api: UdoraApiClient,
    private readonly audit: AuditLogService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
    private readonly ingestion: ChannelIngestionService,
  ) {}

  // ---------------------------------------------------------------- reads
  async isAvailable(shopId: number): Promise<boolean> {
    return this.features.isEnabled(shopId, UDORA_FLAG);
  }

  async assertAvailable(shopId: number): Promise<void> {
    if (!(await this.isAvailable(shopId))) {
      throw new ForbiddenException('Udora is not enabled for this shop');
    }
  }

  async connectionById(id: number): Promise<UdoraconnectionRow | null> {
    const rows = await this.db.query<(UdoraconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM udoraconnection WHERE id = ?`,
      [id],
    );
    return rows[0] ?? null;
  }

  // An ACTIVE connection of this shop, else 404 (another shop's id is the same 404).
  async ownConnection(shopId: number, id: number): Promise<UdoraconnectionRow> {
    const rows = await this.db.query<(UdoraconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM udoraconnection WHERE id = ? AND shopId = ? AND status = 'active'`,
      [id, shopId],
    );
    if (!rows[0]) throw new NotFoundException('Udora connection not found');
    return rows[0];
  }

  async ownLink(shopId: number, linkId: number): Promise<UdorashoplinkRow> {
    const rows = await this.db.query<(UdorashoplinkRow & RowDataPacket)[]>(
      `SELECT l.* FROM udorashoplink l JOIN udoraconnection c ON c.id = l.udoraConnectionId
        WHERE l.id = ? AND l.shopId = ? AND l.status = 'linked' AND c.status = 'active'`,
      [linkId, shopId],
    );
    if (!rows[0]) throw new NotFoundException('Udora shop not found');
    return rows[0];
  }

  async linksOf(connectionId: number): Promise<UdorashoplinkRow[]> {
    return this.db.query<(UdorashoplinkRow & RowDataPacket)[]>(
      `SELECT * FROM udorashoplink WHERE udoraConnectionId = ? AND status = 'linked' ORDER BY id`,
      [connectionId],
    );
  }

  async anchor(shopId: number): Promise<ChannelconnectionRow | null> {
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE shopId = ? AND provider = 'udora' ORDER BY id LIMIT 1`,
      [shopId],
    );
    return rows[0] ?? null;
  }

  tokenOf(c: Pick<UdoraconnectionRow, 'credentialsEnc'>): string | null {
    if (!c.credentialsEnc) return null;
    try {
      const parsed = JSON.parse(decrypt(c.credentialsEnc)) as {
        apiToken?: unknown;
      };
      return typeof parsed.apiToken === 'string' && parsed.apiToken
        ? sanitizeCredentialValue(parsed.apiToken)
        : null;
    } catch {
      return null;
    }
  }

  secretOf(c: Pick<UdoraconnectionRow, 'webhookSecretEnc'>): string | null {
    if (!c.webhookSecretEnc) return null;
    try {
      const s = sanitizeCredentialValue(decrypt(c.webhookSecretEnc));
      return s || null;
    } catch {
      return null;
    }
  }

  // The linked Udora shop with this id under this Requital shop, with its
  // connection and the shop's anchor, or null (not linked, connection not
  // active, flag off).
  async linkContext(
    shopId: number,
    udoraShopId: number,
  ): Promise<UdoraLinkContext | null> {
    const links = await this.db.query<(UdorashoplinkRow & RowDataPacket)[]>(
      `SELECT * FROM udorashoplink WHERE shopId = ? AND udoraShopId = ? AND status = 'linked' LIMIT 1`,
      [shopId, udoraShopId],
    );
    const link = links[0];
    if (!link) return null;
    const connection = await this.connectionById(link.udoraConnectionId);
    if (!connection || connection.status !== 'active') return null;
    const anchor = await this.anchor(shopId);
    if (!anchor) return null;
    if (!(await this.isAvailable(shopId))) return null;
    return { connection, link, anchor };
  }

  // The link an imported order came from (by the Udora shop it recorded).
  async linkContextForOrder(
    shopId: number,
    orderId: number,
  ): Promise<(UdoraLinkContext & { udoraOrderId: number }) | null> {
    const info = await this.db.query<RowDataPacket[]>(
      `SELECT udoraShopId, udoraOrderId FROM udoraorderinfo WHERE orderId = ? AND shopId = ?`,
      [orderId, shopId],
    );
    if (!info[0]) return null;
    const ctx = await this.linkContext(shopId, Number(info[0].udoraShopId));
    return ctx ? { ...ctx, udoraOrderId: Number(info[0].udoraOrderId) } : null;
  }

  // ------------------------------------------------------------ the gate
  async call<T>(
    connectionId: number,
    method: string,
    fn: (token: string) => Promise<T>,
    opts: { allowRejected?: boolean; alert?: boolean } = {},
  ): Promise<T> {
    const c = await this.connectionById(connectionId);
    if (!c || c.status !== 'active') throw new UdoraPausedError('disconnected');
    if (c.credentialStatus === 'rejected' && !opts.allowRejected)
      throw new UdoraPausedError('rejected');
    const now = Date.now();
    if (c.throttledUntil && new Date(c.throttledUntil).getTime() > now) {
      throw new UdoraThrottledError(new Date(c.throttledUntil).getTime() - now);
    }
    const token = this.tokenOf(c);
    if (!token) throw new UdoraPausedError('disconnected');
    const slot = this.limiter.take(
      c.id,
      method,
      udoraOwnBudget(c.holdingShopCount),
    );
    if (!slot.ok) throw new UdoraThrottledError(slot.waitMs);
    try {
      return await fn(token);
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        await this.markRejected(c.id, { alert: opts.alert ?? true });
      } else if (e instanceof UdoraThrottledError) {
        await this.db.execute(
          `UPDATE udoraconnection SET throttledUntil = GREATEST(COALESCE(throttledUntil, ?), ?), updatedAt = ? WHERE id = ?`,
          [new Date(0), new Date(now + e.retryAfterMs), new Date(), c.id],
        );
      }
      throw e;
    }
  }

  // -------------------------------------------------------------- views
  async view(ctx: TenantContext): Promise<UdoraView> {
    return this.viewForShop(ctx.shopId);
  }

  async viewForShop(shopId: number): Promise<UdoraView> {
    const ctx = { shopId };
    const available = await this.isAvailable(ctx.shopId);
    const conns = await this.db.query<(UdoraconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM udoraconnection WHERE shopId = ? AND status = 'active' ORDER BY id`,
      [ctx.shopId],
    );
    const links = await this.db.query<
      (UdorashoplinkRow & { outletName: string | null } & RowDataPacket)[]
    >(
      `SELECT l.*, o.name AS outletName FROM udorashoplink l LEFT JOIN outlet o ON o.id = l.outletId AND o.shopId = l.shopId
        WHERE l.shopId = ? AND l.status = 'linked' ORDER BY l.id`,
      [ctx.shopId],
    );
    return {
      available,
      connections: conns.map((c) => {
        let webhookPath: string | null = null;
        if (c.webhookTokenEnc) {
          try {
            webhookPath = `/udora/webhook/${decrypt(c.webhookTokenEnc)}`;
          } catch {
            webhookPath = null;
          }
        }
        return {
          id: c.id,
          credentialStatus:
            c.credentialStatus === 'rejected' ? 'rejected' : null,
          credentialStatusAt:
            c.credentialStatus === 'rejected' ? c.credentialStatusAt : null,
          throttledUntil:
            c.throttledUntil && new Date(c.throttledUntil) > new Date()
              ? c.throttledUntil
              : null,
          hasWebhookSecret: !!c.webhookSecretEnc,
          webhookPath,
          lastWebhookAt: c.lastWebhookAt,
          // The newest successful poll across this connection's shops: the
          // connection's real state, shown beside the webhook time on the card.
          lastSyncAt: latestDate(
            links.filter((l) => l.udoraConnectionId === c.id).map((l) => l.lastSyncAt),
          ),
          lastError: c.lastError,
          holdingShopCount: c.holdingShopCount,
          connectedAt: c.connectedAt,
          links: links
            .filter((l) => l.udoraConnectionId === c.id)
            .map((l) => ({
              id: l.id,
              udoraShopId: l.udoraShopId,
              udoraShopName: l.udoraShopName,
              displayName: l.displayName,
              name: linkDisplayName(l),
              currency: l.currency,
              outletId: l.outletId,
              outletName: l.outletName,
              writeBackEnabled: !!l.writeBackEnabled,
              lastSyncAt: l.lastSyncAt,
              lastAttemptAt: l.lastAttemptAt ?? null,
              lastError: l.lastError,
            })),
        };
      }),
    };
  }

  // The linked Udora shops of this Requital shop, for the orders filter (every
  // staff role that sees orders; names and ids only).
  async filterShops(
    shopId: number,
  ): Promise<{ udoraShopId: number; name: string }[]> {
    const rows = await this.db.query<(UdorashoplinkRow & RowDataPacket)[]>(
      `SELECT * FROM udorashoplink WHERE shopId = ? ORDER BY status = 'linked' DESC, id`,
      [shopId],
    );
    const seen = new Set<number>();
    const out: { udoraShopId: number; name: string }[] = [];
    for (const r of rows) {
      if (seen.has(r.udoraShopId)) continue;
      seen.add(r.udoraShopId);
      out.push({ udoraShopId: r.udoraShopId, name: linkDisplayName(r) });
    }
    return out;
  }

  // -------------------------------------------------------------- writes
  private async resolveOutlet(
    shopId: number,
    outletId: number | undefined,
  ): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      outletId !== undefined
        ? `SELECT id FROM outlet WHERE id = ? AND shopId = ?`
        : `SELECT id FROM outlet WHERE shopId = ? ORDER BY id LIMIT 1`,
      outletId !== undefined ? [outletId, shopId] : [shopId],
    );
    if (!rows[0])
      throw new BadRequestException(
        'Choose one of your outlets for Udora orders',
      );
    return rows[0].id as number;
  }

  // Lists the shops a NEW (not yet saved) token sees. A refusal is a field error
  // on the token, a network failure or a 429 is a 502 (nothing saved). Nothing
  // is recorded against any connection: the token is not saved yet.
  private async shopsForNewToken(token: string): Promise<UdoraShop[]> {
    try {
      return await this.api.shops(token);
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        throw new BadRequestException({
          statusCode: 400,
          message:
            'Udora refused this API token. Copy it again from your Udora seller account.',
          fieldErrors: { apiToken: 'Udora refused this API token.' },
        });
      }
      if (e instanceof UdoraThrottledError) {
        throw new BadGatewayException(
          'Udora is limiting requests right now. Try again in a minute.',
        );
      }
      throw new BadGatewayException(diagnoseUdoraError(e).message);
    }
  }

  private validated(dto: { apiToken: string; webhookSecret?: string | null }) {
    const v = validateUdoraCredentials(dto);
    if (v.errors.apiToken || v.errors.webhookSecret) {
      throw new BadRequestException({
        statusCode: 400,
        message: v.errors.apiToken ?? v.errors.webhookSecret,
        fieldErrors: v.errors,
      });
    }
    return v;
  }

  // The shop's anchor channelconnection (created on the first connection).
  private async ensureAnchor(
    c: PoolConnection,
    shopId: number,
    outletId: number,
  ): Promise<number> {
    const [rows] = await c.query<RowDataPacket[]>(
      `SELECT id FROM channelconnection WHERE shopId = ? AND provider = 'udora' ORDER BY id LIMIT 1 FOR UPDATE`,
      [shopId],
    );
    const now = new Date();
    if (rows[0]) {
      await c.query(
        `UPDATE channelconnection SET enabled = 1, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [now, rows[0].id, shopId],
      );
      return rows[0].id as number;
    }
    const [res] = await c.query(
      `INSERT INTO channelconnection (shopId, outletId, provider, externalLocationId, credentials, webhookSecret, enabled, locationVerifiedAt, updatedAt)
       VALUES (?, ?, 'udora', NULL, NULL, NULL, 1, ?, ?)`,
      [shopId, outletId, now, now],
    );
    return (res as { insertId: number }).insertId;
  }

  private async existingTokens(shopId: number): Promise<Map<string, number>> {
    const conns = await this.db.query<(UdoraconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM udoraconnection WHERE shopId = ? AND status = 'active'`,
      [shopId],
    );
    const out = new Map<string, number>();
    for (const c of conns) {
      const t = this.tokenOf(c);
      if (t) out.set(t, c.id);
    }
    return out;
  }

  private async linkedElsewhere(
    shopId: number,
    ids: number[],
  ): Promise<{ here: Set<number>; elsewhere: Set<number> }> {
    const here = new Set<number>();
    const elsewhere = new Set<number>();
    if (ids.length === 0) return { here, elsewhere };
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT udoraShopId, shopId FROM udorashoplink WHERE status = 'linked' AND udoraShopId IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    for (const r of rows) {
      if (Number(r.shopId) === shopId) here.add(Number(r.udoraShopId));
      else elsewhere.add(Number(r.udoraShopId));
    }
    return { here, elsewhere };
  }

  private async choices(
    shopId: number,
    shops: UdoraShop[],
  ): Promise<UdoraShopChoice[]> {
    const { here, elsewhere } = await this.linkedElsewhere(
      shopId,
      shops.map((s) => s.shopId),
    );
    return shops.map((s) => ({
      ...s,
      linkedHere: here.has(s.shopId),
      linkedElsewhere: elsewhere.has(s.shopId),
    }));
  }

  // Adds a connection (a new API token). When the token sees exactly one Udora
  // shop that is not linked anywhere, it is linked at once to the chosen outlet;
  // otherwise the merchant picks the shops to link.
  async addConnection(
    ctx: TenantContext,
    dto: { apiToken: string; webhookSecret?: string | null; outletId?: number },
  ): Promise<{ connectionId: number; shops: UdoraShopChoice[] }> {
    await this.assertAvailable(ctx.shopId);
    const v = this.validated(dto);
    const outletId = await this.resolveOutlet(ctx.shopId, dto.outletId);
    if ((await this.existingTokens(ctx.shopId)).has(v.apiToken)) {
      throw new ConflictException(
        'This API token is already connected. Use "Link another shop" on that connection.',
      );
    }
    const shops = await this.shopsForNewToken(v.apiToken);
    if (shops.length === 0) {
      throw new BadRequestException(
        'This API token cannot see any active Udora shop.',
      );
    }
    const choices = await this.choices(ctx.shopId, shops);
    const auto =
      choices.length === 1 &&
      !choices[0].linkedHere &&
      !choices[0].linkedElsewhere
        ? choices[0]
        : null;
    const webhookToken = newWebhookToken();
    const now = new Date();
    let connectionId = 0;
    try {
      await this.db.transaction(async (c) => {
        const anchorId = await this.ensureAnchor(c, ctx.shopId, outletId);
        const [res] = await c.query(
          `INSERT INTO udoraconnection (shopId, channelConnectionId, status, credentialsEnc, webhookSecretEnc, webhookTokenHash,
             webhookTokenEnc, holdingShopCount, connectedAt, updatedAt)
           VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
          [
            ctx.shopId,
            anchorId,
            encrypt(JSON.stringify({ apiToken: v.apiToken })),
            v.webhookSecret ? encrypt(v.webhookSecret) : null,
            webhookTokenHash(webhookToken),
            encrypt(webhookToken),
            shops.length,
            now,
            now,
          ],
        );
        connectionId = (res as { insertId: number }).insertId;
        if (auto) {
          await this.insertLink(c, ctx.shopId, connectionId, auto, outletId);
        }
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) {
        throw new ConflictException(
          'This Udora shop is already connected to another Requital account.',
        );
      }
      throw e;
    }
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.connected',
        entityType: 'udoraconnection',
        entityId: connectionId,
        after: {
          shopsVisible: shops.length,
          linkedUdoraShopId: auto?.shopId ?? null,
          webhookSecret: !!v.webhookSecret,
        },
      },
    );
    return {
      connectionId,
      shops: await this.choices(ctx.shopId, shops),
    };
  }

  private async insertLink(
    c: PoolConnection,
    shopId: number,
    connectionId: number,
    shop: UdoraShop,
    outletId: number,
    displayName: string | null = null,
  ): Promise<number> {
    const now = new Date();
    const [res] = await c.query(
      `INSERT INTO udorashoplink (shopId, udoraConnectionId, udoraShopId, udoraShopName, displayName, currency, outletId,
         status, writeBackEnabled, importFrom, linkedAt, nextPollAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'linked', 0, ?, ?, ?, ?)`,
      [
        shopId,
        connectionId,
        shop.shopId,
        shop.name.slice(0, 255),
        displayName,
        shop.currency,
        outletId,
        new Date(now.getTime() - UDORA_IMPORT_LOOKBACK_MS),
        now,
        now,
        now,
      ],
    );
    return (res as { insertId: number }).insertId;
  }

  // The Udora shops a saved connection's token sees, with where each is linked.
  async listShops(
    ctx: TenantContext,
    connectionId: number,
  ): Promise<UdoraShopChoice[]> {
    await this.assertAvailable(ctx.shopId);
    const conn = await this.ownConnection(ctx.shopId, connectionId);
    const shops = await this.shopsVia(conn, { allowRejected: false });
    return this.choices(ctx.shopId, shops);
  }

  private async shopsVia(
    conn: UdoraconnectionRow,
    opts: { allowRejected: boolean },
  ): Promise<UdoraShop[]> {
    try {
      const shops = await this.call(
        conn.id,
        'shops',
        (t) => this.api.shops(t),
        { allowRejected: opts.allowRejected, alert: false },
      );
      await this.db.execute(
        `UPDATE udoraconnection SET holdingShopCount = ? WHERE id = ?`,
        [shops.length, conn.id],
      );
      return shops;
    } catch (e) {
      if (e instanceof UdoraPausedError || e instanceof UdoraUnauthorizedError)
        throw new BadRequestException(
          'Udora refused the saved API token. Replace it first.',
        );
      if (e instanceof UdoraThrottledError)
        throw new BadGatewayException(
          'Udora is limiting requests right now. Try again in a minute.',
        );
      throw new BadGatewayException(diagnoseUdoraError(e).message);
    }
  }

  // Links one more Udora shop the token sees. One Requital shop per Udora shop.
  async linkShop(
    ctx: TenantContext,
    connectionId: number,
    dto: {
      udoraShopId: number;
      outletId?: number;
      displayName?: string | null;
    },
  ): Promise<UdoraView> {
    await this.assertAvailable(ctx.shopId);
    const conn = await this.ownConnection(ctx.shopId, connectionId);
    const outletId = await this.resolveOutlet(ctx.shopId, dto.outletId);
    const shops = await this.shopsVia(conn, { allowRejected: false });
    const shop = shops.find((s) => s.shopId === dto.udoraShopId);
    if (!shop)
      throw new BadRequestException(
        'That Udora shop is not available to this API token',
      );
    const displayName = this.cleanDisplayName(dto.displayName);
    let linkId = 0;
    try {
      await this.db.transaction(async (c) => {
        linkId = await this.insertLink(
          c,
          ctx.shopId,
          conn.id,
          shop,
          outletId,
          displayName,
        );
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) {
        const { here } = await this.linkedElsewhere(ctx.shopId, [shop.shopId]);
        throw new ConflictException(
          here.has(shop.shopId)
            ? 'This Udora shop is already linked here.'
            : 'This Udora shop is already connected to another Requital account.',
        );
      }
      throw e;
    }
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.shop_linked',
        entityType: 'udorashoplink',
        entityId: linkId,
        after: { udoraShopId: shop.shopId, outletId, connectionId: conn.id },
      },
    );
    return this.view(ctx);
  }

  private cleanDisplayName(v: string | null | undefined): string | null {
    if (v === undefined || v === null) return null;
    // Control characters become spaces; then trimmed and capped by code point.
    const cleaned = Array.from(v)
      .map((ch) => {
        const code = ch.codePointAt(0) ?? 0;
        return code < 0x20 || code === 0x7f ? ' ' : ch;
      })
      .join('')
      .trim();
    const t = Array.from(cleaned).slice(0, UDORA_DISPLAY_NAME_MAX).join('');
    return t || null;
  }

  // Display name, outlet (future orders only) and the per-shop write-back switch.
  async updateLink(
    ctx: TenantContext,
    linkId: number,
    dto: {
      displayName?: string | null;
      outletId?: number;
      writeBackEnabled?: boolean;
    },
  ): Promise<UdoraView> {
    await this.assertAvailable(ctx.shopId);
    const link = await this.ownLink(ctx.shopId, linkId);
    const sets: string[] = [];
    const params: unknown[] = [];
    const after: Record<string, unknown> = {};
    if (dto.displayName !== undefined) {
      const n = this.cleanDisplayName(dto.displayName);
      sets.push('displayName = ?');
      params.push(n);
      after.displayName = n;
    }
    if (dto.outletId !== undefined) {
      const o = await this.resolveOutlet(ctx.shopId, dto.outletId);
      sets.push('outletId = ?');
      params.push(o);
      after.outletId = o;
    }
    if (dto.writeBackEnabled !== undefined) {
      sets.push('writeBackEnabled = ?');
      params.push(dto.writeBackEnabled ? 1 : 0);
      after.writeBackEnabled = dto.writeBackEnabled;
    }
    if (sets.length === 0) return this.view(ctx);
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE udorashoplink SET ${sets.join(', ')}, updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'linked'`,
        [...params, new Date(), link.id, ctx.shopId],
      );
      if (dto.writeBackEnabled === false) {
        // Back to read-only: this shop's orders stop waiting for acceptance
        // in Requital (no more "waiting" alerts), and queued steps never go.
        await c.query(
          `UPDATE channelorder co JOIN udoraorderinfo ui ON ui.channelOrderId = co.id
              SET co.state = 'imported', co.updatedAt = ?
            WHERE co.shopId = ? AND co.provider = 'udora' AND co.state = 'pending_acceptance' AND ui.udoraShopId = ?`,
          [new Date(), ctx.shopId, link.udoraShopId],
        );
        await c.query(
          `UPDATE udorawriteback wb JOIN udoraorderinfo ui ON ui.orderId = wb.orderId AND ui.shopId = wb.shopId
              SET wb.status = 'failed', wb.lastError = 'Write-back to Udora was turned off', wb.lockedAt = NULL, wb.updatedAt = ?
            WHERE wb.shopId = ? AND wb.status = 'pending' AND ui.udoraShopId = ?`,
          [new Date(), ctx.shopId, link.udoraShopId],
        );
      }
    });
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action:
          dto.writeBackEnabled !== undefined
            ? 'udora.writeback_changed'
            : 'udora.shop_updated',
        entityType: 'udorashoplink',
        entityId: link.id,
        after,
      },
    );
    return this.view(ctx);
  }

  // Unlinks one Udora shop: its orders stay, nothing more is imported, queued
  // write-backs stop. The Udora shop may then be linked again (here or elsewhere).
  async unlink(ctx: TenantContext, linkId: number): Promise<UdoraView> {
    const link = await this.ownLink(ctx.shopId, linkId);
    await this.db.transaction(async (c) => {
      await this.unlinkTx(c, ctx.shopId, `l.id = ?`, [link.id], 'unlinked');
    });
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.shop_unlinked',
        entityType: 'udorashoplink',
        entityId: link.id,
        after: { udoraShopId: link.udoraShopId },
      },
    );
    return this.view(ctx);
  }

  private async unlinkTx(
    c: PoolConnection,
    shopId: number,
    where: string,
    params: unknown[],
    reason: string,
  ) {
    const now = new Date();
    await c.query(
      `UPDATE udorawriteback wb
         JOIN udoraorderinfo ui ON ui.orderId = wb.orderId AND ui.shopId = wb.shopId
         JOIN udorashoplink l ON l.shopId = ui.shopId AND l.udoraShopId = ui.udoraShopId AND l.status = 'linked'
          SET wb.status = 'failed', wb.lastError = ?, wb.lockedAt = NULL, wb.updatedAt = ?
        WHERE wb.shopId = ? AND wb.status = 'pending' AND ${where}`,
      [`The Udora shop was ${reason}`, now, shopId, ...params],
    );
    await c.query(
      `UPDATE udorashoplink l SET l.status = 'unlinked', l.unlinkedAt = ?, l.writeBackEnabled = 0, l.updatedAt = ?
        WHERE l.shopId = ? AND l.status = 'linked' AND ${where}`,
      [now, now, shopId, ...params],
    );
  }

  // Replaces the token (and secret) of a connection. The new token must still
  // see every shop linked under it. Write-back goes OFF for its shops (turn it
  // on again knowingly); a rejected status and a 429 wait are cleared.
  async replaceCredentials(
    ctx: TenantContext,
    connectionId: number,
    dto: { apiToken: string; webhookSecret?: string | null },
  ): Promise<UdoraView> {
    await this.assertAvailable(ctx.shopId);
    const conn = await this.ownConnection(ctx.shopId, connectionId);
    const v = this.validated(dto);
    const other = (await this.existingTokens(ctx.shopId)).get(v.apiToken);
    if (other !== undefined && other !== conn.id) {
      throw new ConflictException('This API token is already connected.');
    }
    const shops = await this.shopsForNewToken(v.apiToken);
    const links = await this.linksOf(conn.id);
    const missing = links.filter(
      (l) => !shops.some((s) => s.shopId === l.udoraShopId),
    );
    if (missing.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        message: `This token cannot see ${linkDisplayName(missing[0])}. Use the token of the same Udora account.`,
        fieldErrors: { apiToken: 'This token cannot see the linked shops.' },
      });
    }
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE udoraconnection SET credentialsEnc = ?, webhookSecretEnc = ?, credentialStatus = NULL, credentialStatusAt = NULL,
                credentialAlertedAt = NULL, throttledUntil = NULL, holdingShopCount = ?, lastError = NULL, updatedAt = ?
          WHERE id = ? AND shopId = ? AND status = 'active'`,
        [
          encrypt(JSON.stringify({ apiToken: v.apiToken })),
          v.webhookSecret ? encrypt(v.webhookSecret) : null,
          shops.length,
          new Date(),
          conn.id,
          ctx.shopId,
        ],
      );
      await c.query(
        `UPDATE udorashoplink SET writeBackEnabled = 0, updatedAt = ? WHERE udoraConnectionId = ? AND status = 'linked'`,
        [new Date(), conn.id],
      );
      // The legacy single-connection copy on the anchor is not used any more:
      // the replaced token must not linger there.
      await c.query(
        `UPDATE channelconnection SET credentials = NULL, webhookSecret = NULL, updatedAt = ? WHERE id = ? AND shopId = ? AND provider = 'udora'`,
        [new Date(), conn.channelConnectionId, ctx.shopId],
      );
    });
    await this.resumeAfterAccepted(conn);
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.credentials_replaced',
        entityType: 'udoraconnection',
        entityId: conn.id,
        after: { webhookSecret: !!v.webhookSecret },
      },
    );
    return this.view(ctx);
  }

  // Ping (no auth) plus one authenticated read, sent even while the token is
  // marked rejected (it is how the merchant proves it works again). Success
  // clears the rejected status and puts the orders that waited back in the queue.
  async testConnection(
    ctx: TenantContext,
    connectionId: number,
  ): Promise<{
    ok: boolean;
    message: string;
    reachable: boolean;
    shopsVisible: number | null;
    missingShops: string[];
  }> {
    await this.assertAvailable(ctx.shopId);
    const conn = await this.ownConnection(ctx.shopId, connectionId);
    let reachable = false;
    try {
      reachable = await this.api.ping();
    } catch {
      reachable = false;
    }
    try {
      const shops = await this.call(
        conn.id,
        'shops',
        (t) => this.api.shops(t),
        { allowRejected: true, alert: false },
      );
      await this.db.execute(
        `UPDATE udoraconnection SET holdingShopCount = ? WHERE id = ?`,
        [shops.length, conn.id],
      );
      await this.markAccepted(conn.id);
      const links = await this.linksOf(conn.id);
      const missing = links
        .filter((l) => !shops.some((s) => s.shopId === l.udoraShopId))
        .map((l) => linkDisplayName(l));
      return {
        ok: missing.length === 0,
        reachable: true,
        shopsVisible: shops.length,
        missingShops: missing,
        message:
          missing.length > 0
            ? `Connected, but this token no longer sees: ${missing.join(', ')}.`
            : 'Connected to Udora.',
      };
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        return {
          ok: false,
          reachable,
          shopsVisible: null,
          missingShops: [],
          message: 'Udora refused the saved API token.',
        };
      }
      if (e instanceof UdoraThrottledError) {
        return {
          ok: false,
          reachable,
          shopsVisible: null,
          missingShops: [],
          message:
            'Udora is limiting requests right now. Try again in a minute.',
        };
      }
      return {
        ok: false,
        reachable,
        shopsVisible: null,
        missingShops: [],
        message: diagnoseUdoraError(e).message,
      };
    }
  }

  // Forgets the token, secret and webhook URL; every shop under it is unlinked.
  // Imported orders stay.
  async disconnect(
    ctx: TenantContext,
    connectionId: number,
  ): Promise<UdoraView> {
    const conn = await this.ownConnection(ctx.shopId, connectionId);
    await this.db.transaction(async (c) => {
      await this.unlinkTx(
        c,
        ctx.shopId,
        `l.udoraConnectionId = ?`,
        [conn.id],
        'disconnected',
      );
      await c.query(
        `UPDATE udoraconnection SET status = 'disconnected', credentialsEnc = NULL, webhookSecretEnc = NULL, webhookTokenHash = NULL,
                webhookTokenEnc = NULL, credentialStatus = NULL, credentialStatusAt = NULL, throttledUntil = NULL,
                disconnectedAt = ?, updatedAt = ?
          WHERE id = ? AND shopId = ?`,
        [new Date(), new Date(), conn.id, ctx.shopId],
      );
      await c.query(
        `UPDATE channelconnection SET credentials = NULL, webhookSecret = NULL, updatedAt = ? WHERE id = ? AND shopId = ? AND provider = 'udora'`,
        [new Date(), conn.channelConnectionId, ctx.shopId],
      );
    });
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.disconnected',
        entityType: 'udoraconnection',
        entityId: conn.id,
      },
    );
    return this.view(ctx);
  }

  // Udora refused the token (401/403). Keeps the FIRST rejection time; every
  // call for this token now stops (call() refuses to send). Alerts the merchant
  // at most once per 24 hours (CAS on credentialAlertedAt).
  async markRejected(
    connectionId: number,
    opts: { alert: boolean },
  ): Promise<void> {
    try {
      const conn = await this.connectionById(connectionId);
      if (!conn || conn.status !== 'active') return;
      await this.db.execute(
        `UPDATE udoraconnection SET credentialStatus = 'rejected', credentialStatusAt = COALESCE(credentialStatusAt, ?), updatedAt = ?
          WHERE id = ? AND status = 'active'`,
        [new Date(), new Date(), connectionId],
      );
      if (!opts.alert) return;
      const since = new Date(Date.now() - ALERT_INTERVAL_HOURS * 3600_000);
      const claim = await this.db.execute(
        `UPDATE udoraconnection SET credentialAlertedAt = ?
          WHERE id = ? AND status = 'active' AND (credentialAlertedAt IS NULL OR credentialAlertedAt < ?)`,
        [new Date(), connectionId, since],
      );
      if (claim.affectedRows === 0) return;
      const links = await this.linksOf(connectionId);
      const anchor = await this.anchor(conn.shopId);
      const outletId = links[0]?.outletId ?? anchor?.outletId ?? null;
      const to = await this.notifications.resolveMerchantAlertRecipient(
        conn.shopId,
        outletId,
      );
      await this.jobs.enqueue(
        conn.shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: 'Udora refused your saved API token, so Requital has stopped calling Udora and new Udora orders cannot be imported. Create a new token in your Udora seller account (Profile, API integration) and paste it in Requital: Integrations, Sales channels, Udora, Replace token.',
        },
        `udora:conn:${connectionId}:credentials-rejected:${new Date().toISOString().slice(0, 13)}`,
      );
    } catch (err) {
      logger.error('could not record a rejected Udora token', {
        connectionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async markAccepted(connectionId: number): Promise<void> {
    const conn = await this.connectionById(connectionId);
    const res = await this.db.execute(
      `UPDATE udoraconnection SET credentialStatus = NULL, credentialStatusAt = NULL WHERE id = ? AND credentialStatus IS NOT NULL`,
      [connectionId],
    );
    if (res.affectedRows > 0 && conn) await this.resumeAfterAccepted(conn);
  }

  // Webhook deliveries that waited (failed / dead) while the token was refused
  // are put back in the queue once it works again, and the next poll is due now.
  private async resumeAfterAccepted(conn: UdoraconnectionRow): Promise<void> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM channelinboundevent WHERE shopId = ? AND connectionId = ? AND provider = 'udora'
          AND status IN ('failed', 'dead') AND payload IS NOT NULL ORDER BY id LIMIT 500`,
      [conn.shopId, conn.channelConnectionId],
    );
    if (rows.length > 0) {
      await this.ingestion.replay(
        conn.shopId,
        rows.map((r) => r.id as number),
      );
    }
    await this.db.execute(
      `UPDATE udorashoplink SET nextPollAt = ? WHERE udoraConnectionId = ? AND status = 'linked'`,
      [new Date(), conn.id],
    );
  }

  async recordWebhook(connectionId: number): Promise<void> {
    await this.db.execute(
      `UPDATE udoraconnection SET lastWebhookAt = ? WHERE id = ?`,
      [new Date(), connectionId],
    );
  }

  async connectionByWebhookToken(
    token: string,
  ): Promise<UdoraconnectionRow | null> {
    const rows = await this.db.query<(UdoraconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM udoraconnection WHERE webhookTokenHash = ? AND status = 'active'`,
      [webhookTokenHash(token)],
    );
    return rows[0] ?? null;
  }
}

function latestDate(values: (Date | string | null | undefined)[]): Date | null {
  let best: Date | null = null;
  for (const v of values) {
    if (!v) continue;
    const d = v instanceof Date ? v : new Date(v);
    if (!Number.isNaN(d.getTime()) && (!best || d > best)) best = d;
  }
  return best;
}
