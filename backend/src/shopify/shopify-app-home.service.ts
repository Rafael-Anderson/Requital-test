import { createHash, randomBytes } from 'crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { ShopifylinkcodeRow } from '../db/types';
import {
  ShopifyApiClient,
  ShopifyInvalidIdTokenError,
  type ShopifyTokenGrant,
} from './shopify-api.client';
import {
  missingScopes,
  readShopifyConfig,
  shopifyWebhookUrl,
  type ShopifyConfig,
} from './shopify-config';
import { bearerToken, verifyShopifyIdToken } from './shopify-id-token';
import { SHOPIFY_FLAG, ShopifyOAuthService } from './shopify-oauth.service';

const logger = createLogger('ShopifyAppHome');

// One-time link codes. 10 characters from a 32-letter alphabet without the
// look-alikes 0/O and 1/I (50 bits), shown as XXXXX-XXXXX. Only the SHA-256 is
// stored. A code is single use and expires after 15 minutes.
export const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LINK_CODE_LENGTH = 10;
export const LINK_CODE_TTL_MS = 15 * 60_000;
const LINK_CODE_SHAPE = /^[A-HJ-NP-Z2-9]{10}$/;

const BAD_CODE =
  'That link code is not valid or has expired. Create a new one in Requital.';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const adminUrl = () => process.env.ADMIN_URL ?? 'http://localhost:3001';

export function generateLinkCode(): string {
  // 256 is a multiple of 32, so masking each byte is unbiased.
  const bytes = randomBytes(LINK_CODE_LENGTH);
  let out = '';
  for (const b of bytes) out += LINK_CODE_ALPHABET[b & 31];
  return out;
}

export function formatLinkCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

// What a merchant may type: any case, with dashes or spaces. Null when the
// result cannot be a code.
export function normaliseLinkCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  return LINK_CODE_SHAPE.test(s) ? s : null;
}

// A 401 that App Bridge understands: the controller adds the
// X-Shopify-Retry-Invalid-Session-Request header so App Bridge fetches a fresh
// ID token and retries the request once.
export class ShopifySessionInvalid extends HttpException {
  constructor() {
    super(
      {
        statusCode: 401,
        message: 'Your Shopify session expired. Reload the app.',
      },
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export interface AppHomeLinkedState {
  linked: true;
  requitalShopName: string;
  store: {
    shopName: string | null;
    status: string;
    lastSyncAt: Date | null;
    backfill: { status: string | null; imported: number };
  };
  dashboardUrl: string;
}

export interface AppHomeUnlinkedState {
  linked: false;
  dashboardUrl: string;
  loginUrl: string;
  signupUrl: string;
}

export type AppHomeState = AppHomeLinkedState | AppHomeUnlinkedState;

export const APP_HOME_ORDER_LIMIT = 20;

// One row of the App Home's read-only "recent orders" list. No customer
// personal data: numbers, date, money, statuses.
export interface AppHomeOrder {
  orderId: number;
  shopifyOrderName: string | null;
  requitalOrderNumber: number | null;
  createdAt: Date;
  total: string;
  currency: string;
  status: string;
  // synced: every write-back done; pending: one is queued or retrying;
  // not_synced: one failed for good; none: nothing to write back yet.
  syncStatus: 'synced' | 'pending' | 'not_synced' | 'none';
  openUrl: string;
}

interface LinkedRow extends RowDataPacket {
  connectionId: number;
  shopId: number;
  outletId: number;
  requitalName: string;
  requitalDisplayName: string | null;
  storeStatus: string | null;
  storeShopName: string | null;
  lastSyncAt: Date | null;
  backfillStatus: string | null;
  backfillImported: number | null;
}

// The embedded App Home (inside Shopify admin) and the link-code flow that ties
// a Shopify store, installed from the App Store, to a Requital shop.
//
// Trust model:
//   - Every App Home request carries an App Bridge ID token. The store domain is
//     taken ONLY from that verified token (never from a query string or body).
//   - A store is linked to a shop ONLY with a one-time code a Requital admin of
//     that shop generated while signed in to Requital. The code carries the
//     shop, the admin and the outlet; the App Home never names a shop.
//   - A store linked to one shop is never moved to another: a code from a second
//     shop is refused while the first link is active (the channelconnection
//     routingKey UNIQUE index is the race-safe backstop).
@Injectable()
export class ShopifyAppHomeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly api: ShopifyApiClient,
    private readonly oauth: ShopifyOAuthService,
  ) {}

  private config(): ShopifyConfig {
    const cfg = readShopifyConfig();
    if (!cfg)
      throw new ServiceUnavailableException(
        'Requital for Shopify is not available yet.',
      );
    return cfg;
  }

  // ---------------------------------------------------------------- Requital side
  // Admin-only (controller). Replaces any unused code of this shop.
  async createLinkCode(ctx: TenantContext, outletId?: number) {
    await this.oauth.assertFlag(ctx.shopId);
    this.config();
    const outlets =
      outletId !== undefined
        ? await this.db.query<RowDataPacket[]>(
            `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
            [outletId, ctx.shopId],
          )
        : await this.db.query<RowDataPacket[]>(
            `SELECT id FROM outlet WHERE shopId = ? ORDER BY id ASC LIMIT 1`,
            [ctx.shopId],
          );
    if (!outlets[0])
      throw new BadRequestException('outletId is invalid for this shop');
    const code = generateLinkCode();
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
    await this.db.transaction(async (c) => {
      await c.query(
        `DELETE FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NULL`,
        [ctx.shopId],
      );
      await c.query(
        `DELETE FROM shopifylinkcode WHERE expiresAt < ? AND usedAt IS NULL`,
        [new Date(Date.now() - 86_400_000)],
      );
      await c.query(
        `INSERT INTO shopifylinkcode (shopId, userId, outletId, codeHash, expiresAt) VALUES (?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          ctx.userId,
          outlets[0].id as number,
          sha256(code),
          expiresAt,
        ],
      );
    });
    // Never the code itself.
    await this.audit.logCtx(ctx, {
      action: 'shopify.link_code_created',
      entityType: 'shopifystore',
      after: { expiresAt },
    });
    return { code: formatLinkCode(code), expiresAt };
  }

  // ---------------------------------------------------------------- App Home side
  // `Authorization: Bearer <ID token>` -> the verified store domain.
  authenticate(authorization: unknown): string {
    return this.authenticateSession(authorization).domain;
  }

  // The verified store domain plus the Shopify staff user id (sub), when the
  // caller needs to know who is looking (the customer data access log).
  authenticateSession(authorization: unknown): { domain: string; userId: string | null } {
    const cfg = this.config();
    const r = verifyShopifyIdToken(bearerToken(authorization), {
      apiKey: cfg.apiKey,
      apiSecret: cfg.apiSecret,
    });
    if (!r.ok) {
      logger.info('shopify id token rejected', { reason: r.reason });
      throw new ShopifySessionInvalid();
    }
    return { domain: r.token.shopDomain, userId: r.token.userId };
  }

  private async linkedRow(domain: string): Promise<LinkedRow | null> {
    const rows = await this.db.query<LinkedRow[]>(
      `SELECT cc.id AS connectionId, cc.shopId, cc.outletId, s.name AS requitalName, s.displayName AS requitalDisplayName,
              ss.status AS storeStatus, ss.shopName AS storeShopName, ss.lastSyncAt, ss.backfillStatus, ss.backfillImported
         FROM channelconnection cc
         JOIN shop s ON s.id = cc.shopId
         LEFT JOIN shopifystore ss ON ss.shopId = cc.shopId
        WHERE cc.routingKey = ? AND cc.provider = 'shopify'`,
      [`shopify:${domain}`],
    );
    return rows[0] ?? null;
  }

  private dashboardUrl(): string {
    return new URL(
      '/integrations/sales-channels',
      adminUrl(),
    ).toString();
  }

  // What the App Home shows. A linked store that lost its token (needs_reauth)
  // is healed here with a token exchange: opening the app in Shopify admin is
  // how a merchant reconnects.
  async state(domain: string, idToken: string): Promise<AppHomeState> {
    this.config();
    let row = await this.linkedRow(domain);
    if (!row) {
      return {
        linked: false,
        dashboardUrl: this.dashboardUrl(),
        loginUrl: new URL('/login', adminUrl()).toString(),
        signupUrl: new URL('/signup', adminUrl()).toString(),
      };
    }
    if (row.storeStatus === 'needs_reauth') {
      try {
        const grant = await this.exchange(domain, idToken);
        if (missingScopes(grant.scope).length === 0) {
          await this.oauth.storeConnection(
            { shopId: row.shopId, outletId: row.outletId },
            domain,
            grant,
          );
          logger.info('shopify store reauthorised from app home', {
            shopId: row.shopId,
          });
          // A reconnect re-registers the order webhooks too (idempotent: an
          // existing subscription answers "already taken"), so a store whose
          // subscriptions were lost is whole again after opening the app.
          const cfg = readShopifyConfig();
          if (cfg) await this.oauth.registerWebhooks(row.shopId, shopifyWebhookUrl(cfg));
          row = (await this.linkedRow(domain)) ?? row;
        }
      } catch (e) {
        if (e instanceof ShopifySessionInvalid) throw e;
        logger.warn('shopify reauthorisation from app home failed', {
          shopId: row.shopId,
          error: e instanceof Error ? e.message.slice(0, 120) : 'error',
        });
      }
    }
    return {
      linked: true,
      requitalShopName: (
        row.requitalDisplayName?.trim() || row.requitalName
      ).slice(0, 255),
      store: {
        shopName: row.storeShopName,
        status: row.storeStatus ?? 'connected',
        lastSyncAt: row.lastSyncAt,
        backfill: {
          status: row.backfillStatus,
          imported: Number(row.backfillImported ?? 0),
        },
      },
      dashboardUrl: this.dashboardUrl(),
    };
  }

  private async exchange(
    domain: string,
    idToken: string,
  ): Promise<ShopifyTokenGrant> {
    try {
      return await this.api.exchangeIdToken(domain, idToken);
    } catch (e) {
      if (e instanceof ShopifyInvalidIdTokenError)
        throw new ShopifySessionInvalid();
      logger.warn('shopify token exchange failed', {
        error: e instanceof Error ? e.message.slice(0, 120) : 'error',
      });
      throw new BadGatewayException(
        'Shopify did not answer. Try again in a moment.',
      );
    }
  }

  // The last 20 orders imported from THIS store, for the App Home list. The
  // store comes only from the verified ID token; the rows are filtered by the
  // linked connection AND its shop, so another store's or shop's orders can
  // never appear. An unlinked store gets null (the page shows the link form).
  async recentOrders(domain: string): Promise<{ shopId: number; orders: AppHomeOrder[] } | null> {
    this.config();
    const row = await this.linkedRow(domain);
    if (!row) return null;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id AS orderId, i.orderName, o.shopOrderNumber, o.createdAt, o.total, o.currency, o.status,
              (SELECT CASE
                        WHEN SUM(w.status = 'failed') > 0 THEN 'not_synced'
                        WHEN SUM(w.status = 'pending') > 0 THEN 'pending'
                        WHEN COUNT(*) > 0 THEN 'synced'
                        ELSE 'none'
                      END
                 FROM shopifywriteback w
                WHERE w.orderId = o.id AND w.shopId = o.shopId) AS syncStatus
         FROM channelorder co
         JOIN shopifyorderinfo i ON i.channelOrderId = co.id AND i.shopId = co.shopId
         JOIN \`order\` o ON o.id = i.orderId AND o.shopId = co.shopId
        WHERE co.connectionId = ? AND co.shopId = ? AND co.provider = 'shopify'
        ORDER BY o.createdAt DESC, o.id DESC
        LIMIT ${APP_HOME_ORDER_LIMIT}`,
      [row.connectionId, row.shopId],
    );
    const base = adminUrl();
    return {
      shopId: row.shopId,
      orders: rows.map((r) => ({
        orderId: Number(r.orderId),
        shopifyOrderName: (r.orderName as string | null) ?? null,
        requitalOrderNumber: r.shopOrderNumber === null ? null : Number(r.shopOrderNumber),
        createdAt: r.createdAt as Date,
        total: trimDecimal(r.total as string),
        currency: r.currency as string,
        status: r.status as string,
        syncStatus: r.syncStatus as AppHomeOrder['syncStatus'],
        openUrl: new URL(`/orders/${Number(r.orderId)}`, base).toString(),
      })),
    };
  }

  // Links the store in the verified ID token to the shop that issued the code.
  async link(
    domain: string,
    idToken: string,
    rawCode: unknown,
  ): Promise<AppHomeState> {
    this.config();
    const code = normaliseLinkCode(rawCode);
    if (!code) throw new BadRequestException(BAD_CODE);
    const rows = await this.db.query<(ShopifylinkcodeRow & RowDataPacket)[]>(
      `SELECT * FROM shopifylinkcode WHERE codeHash = ? AND usedAt IS NULL AND expiresAt > ?`,
      [sha256(code), new Date()],
    );
    const lc = rows[0];
    if (!lc) {
      logger.info('shopify link code refused', {
        reason: 'unknown_or_expired',
      });
      throw new BadRequestException(BAD_CODE);
    }
    // The admin who created the code must still be an admin of a live shop.
    const users = await this.db.query<RowDataPacket[]>(
      `SELECT u.id FROM user u JOIN shop s ON s.id = u.shopId
        WHERE u.id = ? AND u.shopId = ? AND u.role = 'admin' AND s.suspendedAt IS NULL`,
      [lc.userId, lc.shopId],
    );
    if (!users[0])
      throw new ForbiddenException(
        'This link code can no longer be used. Ask a Requital admin to create a new one.',
      );
    if (!(await this.features.isEnabled(lc.shopId, SHOPIFY_FLAG))) {
      throw new ForbiddenException(
        'Shopify is not enabled for this Requital shop yet. Contact Requital support.',
      );
    }
    const existing = await this.linkedRow(domain);
    if (existing && existing.shopId !== lc.shopId) {
      throw new ConflictException(
        'This Shopify store is already linked to another Requital account. Disconnect it there first.',
      );
    }
    // The outlet chosen with the code, or the shop's first one if it was deleted.
    let outlets = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [lc.outletId, lc.shopId],
    );
    if (!outlets[0]) {
      outlets = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM outlet WHERE shopId = ? ORDER BY id ASC LIMIT 1`,
        [lc.shopId],
      );
    }
    if (!outlets[0])
      throw new BadRequestException(
        'This Requital shop has no outlet to receive orders.',
      );
    const outletId = outlets[0].id as number;

    const grant = await this.exchange(domain, idToken);
    if (missingScopes(grant.scope).length > 0) {
      throw new BadRequestException(
        'Requital is missing a Shopify permission. Reinstall the app from the Shopify App Store.',
      );
    }

    // The code is claimed (compare-and-swap) in the SAME transaction that writes
    // the connection: two concurrent links with one code cannot both succeed,
    // and a failed link does not burn the code.
    const stored = await this.oauth.storeConnection(
      { shopId: lc.shopId, outletId },
      domain,
      grant,
      async (c) => {
        const [res] = await c.query(
          `UPDATE shopifylinkcode SET usedAt = ?, usedByDomain = ? WHERE id = ? AND shopId = ? AND usedAt IS NULL AND expiresAt > ?`,
          [new Date(), domain, lc.id, lc.shopId, new Date()],
        );
        if ((res as { affectedRows: number }).affectedRows !== 1)
          throw new BadRequestException(BAD_CODE);
      },
    );
    if (!stored) {
      throw new ConflictException(
        'This Shopify store is already linked to another Requital account. Disconnect it there first.',
      );
    }
    await this.oauth.afterConnected(
      { shopId: lc.shopId, userId: lc.userId },
      domain,
      grant,
      'shopify.linked',
    );
    return this.state(domain, idToken);
  }
}
