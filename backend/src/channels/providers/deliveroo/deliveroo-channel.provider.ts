import { createHash } from 'crypto';
import { Injectable, Optional } from '@nestjs/common';
import { FeaturesService } from '../../../features/features.service';
import {
  platformCredentialsFor,
  shopEnvironment,
  webhookSecretFor,
  webhookSecretsFor,
  type DeliverooEnv,
} from './deliveroo-environment';
import {
  ChannelParseError,
  NO_CAPABILITIES,
  type BoundChannelConnection,
  type CanonicalChannelOrder,
  type CanonicalOrderStatus,
  type ChannelCapabilities,
  type ChannelProvider,
  type ParsedChannelEvent,
  type ProviderCallResult,
  type VerifyWebhookInput,
  type VerifyWebhookResult,
} from '../../channel.types';
import { hmacSha256Hex, safeEqualHex } from '../../hmac';
import { createLogger } from '../../../common/logging/logger';
import {
  DeliverooApiClient,
  deliverooBases,
  type DeliverooBases,
  DeliverooCallError,
  errorCodeOf,
  resolveCredentials,
  type DeliverooCredentials,
  type DeliverooResponse,
} from './deliveroo-api.client';
import { refusalMessage } from './deliveroo-refusals';
import { retailConnectionCheck } from './deliveroo-site-brand';
import {
  locationIdOf,
  mapDeliverooOrder,
  orderOf,
  mapStatus,
} from './deliveroo-order.mapper';

const logger = createLogger('DeliverooChannel');

export const DELIVEROO_PROVIDER = 'deliveroo';

// Webhook headers (VERIFIED, securing-webhooks.md).
const GUID_HEADER = 'x-deliveroo-sequence-guid';
const SIGNATURE_HEADER = 'x-deliveroo-hmac-sha256';
// A header-shaped guid only: it is part of the signed string and is joined to the
// body with a single space, so whitespace in it would let one signed
// (guid, body) pair be presented as a different pair.
export const GUID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const SIGNATURE_RE = /^[0-9a-fA-F]{64}$/;
// Starts alphanumeric so '.' and '..' can never become a path segment.
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/;

// Replay window. Deliveroo documents NO timestamp in the signature, so the one
// signed time we have is the newest status_log entry inside the (signed) body.
// A delivery whose newest entry is older than this, or further in the future than
// the skew, is refused. Deliveroo retries for at most 30 minutes (VERIFIED), so
// two hours never rejects a legitimate retry. INFERRED: the exact window.
export const MAX_EVENT_AGE_MS = 2 * 60 * 60_000;
export const MAX_EVENT_FUTURE_MS = 10 * 60_000;

// 5 status updates per minute per order (VERIFIED, patch-order).
const ORDER_PATCH_LIMIT = 5;
const ORDER_PATCH_WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MAX_RETRY_WAIT_SECONDS = 10;
const MAX_POLL_PAGES = 3;
// Picking "Fetch active orders" page size (page/per_page are required; no
// default or maximum is documented).
const ACTIVE_ORDERS_PER_PAGE = 50;
// What a Retail Platform Suite location cannot do: these are Partner Platform
// Order API calls (/order/v1, /order/v2), which the Retail credentials are not
// issued for (403). Answered without calling Deliveroo.
const NOT_IN_RETAIL_SUITE =
  'Not available for a Deliveroo Retail location: this step uses the Partner Platform Order API, which is not part of the Retail Platform Suite';

const REJECT_REASONS = [
  'closing_early',
  'busy',
  'ingredient_unavailable',
  'other',
] as const;

// Picking API reject reasons (VERIFIED enum, picking-v1-reject-order).
const PICKING_REJECT_REASONS = [
  'INGREDIENT_UNAVAILABLE',
  'CLOSING_EARLY',
  'BUSY',
  'OTHER',
] as const;

export function pickingRejectReason(reason: string): string {
  const wanted = reason
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return (PICKING_REJECT_REASONS as readonly string[]).includes(wanted)
    ? wanted
    : 'OTHER';
}

const PICKING_SPACING_MS = 550;
// Replacements asked for at once (the portal's scenario 4 uses 5).
const SUBSTITUTION_LIMIT = 5;

export interface PrepStateItem {
  itemId: string;
  state: string | null;
  method: string | null;
  fulfilled: number | null;
  original: number | null;
  amendment: string | null;
}

// The items of a prep-state answer ({items: []} for an order, {item: {}} for one).
export function prepStateItems(json: unknown): PrepStateItem[] {
  const j = json as { items?: unknown; item?: unknown } | null;
  const list: unknown[] = Array.isArray(j?.items)
    ? j.items
    : j?.item
      ? [j.item]
      : [];
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 191) : null);
  const count = (v: unknown) =>
    Number.isSafeInteger(v) ? (v as number) : null;
  return list.slice(0, 200).map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    return {
      itemId: text(i.item_id) ?? '',
      state: text(i.prep_state),
      method: text(i.prep_method),
      fulfilled: count(i.fulfilled_quantity),
      original: count(i.original_quantity),
      amendment: text(i.amendment_type),
    };
  });
}

type Headers = Record<string, string | string[] | undefined>;

function singleHeader(h: Headers, name: string): string | null {
  const v = h[name];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

@Injectable()
export class DeliverooChannelProvider implements ChannelProvider {
  readonly name = DELIVEROO_PROVIDER;
  readonly displayName = 'Deliveroo';
  // The exact keys this provider reads out of `credentials` (the admin draws
  // its form from these).
  readonly credentialFields = [
    { key: 'clientId', label: 'Client ID' },
    { key: 'clientSecret', label: 'Client secret' },
  ];

  // provesLocationOwnership stays FALSE: the credentials are almost certainly
  // integrator-level (one set for every merchant), so "these credentials can see
  // this location" proves nothing about whose location it is. Enabling therefore
  // goes through the platform-staff verification path (plan 5.3 / 10b gate 1).
  readonly capabilities: ChannelCapabilities = {
    ...NO_CAPABILITIES,
    acceptReject: true,
    markReady: true,
    scheduledConfirm: true,
    itemAvailability: true,
    catalogueSync: true,
    fetchOrderStatus: true,
    pollOrders: true,
    // The webhook secret is likely one value per integration (INFERRED).
    platformWebhookSecret: true,
    provesLocationOwnership: false,
    // NOT built: removeItem / substituteItems (Picking API only, needs order item
    // ids the Order API webhook does not carry), branchStatus and prepTimeAdjust
    // (Site API, not enabled for the owner).
  };

  // The catalogue is sent with VAT included (deliveroo-retail.service.ts).
  readonly sendsTaxInclusivePrices = true;

  // A Retail location has no ready step and no scheduled confirm: both are
  // Partner Platform calls. In the Picking flow, accepting IS "packed and
  // ready" (VERIFIED, needs-more-time: accept "when the order is ready").
  capabilitiesFor(apiSuite: string | null): ChannelCapabilities {
    return apiSuite === 'retail'
      ? { ...this.capabilities, markReady: false, scheduledConfirm: false }
      : this.capabilities;
  }

  readonly api = new DeliverooApiClient();

  // Is this shop in Deliveroo sandbox mode? Wired to the per-shop flag
  // `deliveroo_sandbox` by Nest. A provider built by hand (unit tests) sets it
  // itself; left null, every outbound call and webhook is refused.
  sandboxModeOf: ((shopId: number) => Promise<boolean>) | null = null;

  constructor(@Optional() features?: FeaturesService) {
    if (features)
      this.sandboxModeOf = (shopId) =>
        features.isEnabled(shopId, 'deliveroo_sandbox');
  }
  // Seams for tests.
  now: () => number = () => Date.now();
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms));

  private readonly patchLog = new Map<string, number[]>();

  // --- inbound -------------------------------------------------------------

  // Requital's integrator webhook secret (one per environment, shown in the
  // Developer Portal). Used by the core only for a connection that has no secret
  // of its own, and only through admitWebhook below, which picks the secret of
  // the environment the webhook URL names after checking the connection's shop
  // really is in that environment.
  platformWebhookSecrets(): string[] {
    return [];
  }

  async platformReadiness(conn: {
    shopId: number;
    hasOwnCredentials: boolean;
    hasOwnWebhookSecret: boolean;
  }): Promise<string | null> {
    let env: DeliverooEnv;
    try {
      env = await this.environmentOf(conn);
    } catch (e) {
      return e instanceof DeliverooCallError
        ? e.message
        : 'Deliveroo is not available';
    }
    if (!conn.hasOwnCredentials && !platformCredentialsFor(env))
      return `The Deliveroo ${env} client ID and secret are not set up in Platform admin`;
    if (!conn.hasOwnWebhookSecret && !webhookSecretFor(env))
      return `The Deliveroo ${env} webhook secret is not set up in Platform admin`;
    return null;
  }

  // Called by the core after it found the connection a webhook routes to and
  // BEFORE the signature is checked. The URL names the environment
  // (/channels/deliveroo/<env>/...); a sandbox webhook can only land on a shop in
  // sandbox mode and a production webhook only on a live shop. null = refuse.
  async admitWebhook(
    conn: { shopId: number },
    context: Record<string, string> | undefined,
  ): Promise<string[] | null> {
    const routeEnv = context?.environment;
    if (routeEnv !== 'sandbox' && routeEnv !== 'production') return null;
    let env: DeliverooEnv;
    try {
      env = await this.environmentOf(conn);
    } catch {
      return null;
    }
    if (env !== routeEnv) return null;
    return webhookSecretsFor(env).map((s) => s.secret);
  }

  // Cheap, unauthenticated, and refuses before the core touches the database:
  // both headers must be well formed first. The location id comes from the SAME
  // single path parseEvent trusts nothing else for (body.order.location_id).
  extractRoutingKey(rawBody: Buffer, headers: Headers): string | null {
    const guid = singleHeader(headers, GUID_HEADER);
    const sig = singleHeader(headers, SIGNATURE_HEADER);
    if (!guid || !GUID_RE.test(guid) || !sig || !SIGNATURE_RE.test(sig))
      return null;
    try {
      return locationIdOf(JSON.parse(rawBody.toString('utf8')));
    } catch {
      return null;
    }
  }

  // HMAC-SHA256 (hex) keyed by the webhook secret over `<guid> + " " + <raw
  // body bytes>` (single space for this webhook, VERIFIED). The raw Buffer is
  // used, never re-serialised JSON. Every candidate secret is compared (no early
  // exit) in constant time.
  verifyWebhook(input: VerifyWebhookInput): VerifyWebhookResult {
    const bad: VerifyWebhookResult = { valid: false, eventId: null };
    const guid = singleHeader(input.headers, GUID_HEADER);
    const sig = singleHeader(input.headers, SIGNATURE_HEADER);
    if (!guid || !GUID_RE.test(guid) || !sig || !SIGNATURE_RE.test(sig))
      return bad;
    const signed = Buffer.concat([
      Buffer.from(guid, 'utf8'),
      Buffer.from(' ', 'utf8'),
      input.rawBody,
    ]);
    let matched = -1;
    for (const [i, secret] of input.secrets.entries()) {
      if (!secret) continue;
      if (safeEqualHex(hmacSha256Hex(secret, signed), sig) && matched < 0)
        matched = i;
    }
    if (matched < 0) return bad;
    if (this.isStale(input.rawBody)) return { ...bad, reason: 'too_old' };
    // The delivery id includes a hash of the body: it is not documented whether
    // the sequence guid is unique per delivery, and a guid shared by two
    // different events must never make the second look like a duplicate.
    const bodyHash = createHash('sha256')
      .update(input.rawBody)
      .digest('hex')
      .slice(0, 32);
    return {
      valid: true,
      eventId: `${guid}:${bodyHash}`,
      secretIndex: matched,
    };
  }

  // True = refuse. After a valid HMAC, the body must carry a parseable
  // status_log (every real order has one, VERIFIED) whose newest entry is inside
  // the replay window.
  private isStale(rawBody: Buffer): boolean {
    try {
      const order = orderOf(JSON.parse(rawBody.toString('utf8'))) as {
        status_log?: { at?: unknown }[];
      } | null;
      const log = order?.status_log;
      if (!Array.isArray(log)) return true;
      const times = log
        .map((e) => (typeof e?.at === 'string' ? Date.parse(e.at) : NaN))
        .filter((t) => !Number.isNaN(t));
      if (times.length === 0) return true;
      const newest = Math.max(...times);
      const now = this.now();
      return (
        now - newest > MAX_EVENT_AGE_MS || newest - now > MAX_EVENT_FUTURE_MS
      );
    } catch {
      return true;
    }
  }

  parseEvent(payload: unknown): ParsedChannelEvent {
    const p = payload as {
      event?: unknown;
      body?: { order?: unknown };
    } | null;
    if (!p || typeof p !== 'object')
      throw new ChannelParseError('body is not an object');
    if (p.event !== 'order.new' && p.event !== 'order.status_update') {
      return { kind: 'ignored', reason: 'unsupported event' };
    }
    const raw = orderOf(p);
    if (!raw) throw new ChannelParseError('event has no order');
    const rawOrder = raw as { id?: unknown; status?: unknown };

    if (p.event === 'order.new') {
      const order = mapDeliverooOrder(raw);
      // The tablet flow can deliver order.new already accepted (VERIFIED: "placed
      // or accepted"): create the order, then confirm it.
      const status = mapStatus(rawOrder.status);
      if (status === 'placed' || status === 'other') {
        return { kind: 'order_new', order };
      }
      return {
        kind: 'order_status',
        externalOrderId: order.externalOrderId,
        status,
        externalStatus: order.externalStatus,
        order,
      };
    }

    if (typeof rawOrder.id !== 'string' || !ID_RE.test(rawOrder.id))
      throw new ChannelParseError('status event has no order id');
    const status = mapStatus(rawOrder.status);
    const externalStatus =
      typeof rawOrder.status === 'string' && rawOrder.status
        ? rawOrder.status.slice(0, 32)
        : status;
    // The whole order rides along so a status event that beats order.new can
    // still create the order. A body that does not map (for example an empty
    // item list on a cancellation) must NOT stop the status itself from being
    // applied, so the order is attached only when it maps.
    let order: CanonicalChannelOrder | undefined;
    try {
      order = mapDeliverooOrder(raw);
    } catch {
      order = undefined;
    }
    return {
      kind: 'order_status',
      externalOrderId: rawOrder.id,
      status,
      externalStatus,
      order,
    };
  }

  // --- outbound ------------------------------------------------------------

  // THE environment of a connection: the shop's sandbox-mode flag and the
  // platform switch (deliveroo-environment.ts shopEnvironment). Every outbound
  // call goes through session(), so a shop not in sandbox mode can never use the
  // sandbox hosts or credentials, and a sandbox shop never reaches production.
  async environmentOf(conn: { shopId: number }): Promise<DeliverooEnv> {
    if (!this.sandboxModeOf)
      throw new DeliverooCallError('Deliveroo is not available');
    const env = shopEnvironment(await this.sandboxModeOf(conn.shopId));
    if (!env)
      throw new DeliverooCallError('Deliveroo is not live yet for this shop');
    return env;
  }

  async session(conn: BoundChannelConnection): Promise<{
    env: DeliverooEnv;
    creds: DeliverooCredentials;
    bases: DeliverooBases;
  }> {
    const env = await this.environmentOf(conn);
    const creds = resolveCredentials(conn.credentials, env);
    if (!creds)
      throw new DeliverooCallError(
        conn.credentials?.clientId || conn.credentials?.clientSecret
          ? 'Deliveroo needs both a Client ID and a Client secret'
          : `Deliveroo ${env} credentials are not set up`,
      );
    return { env, creds, bases: deliverooBases(env) };
  }

  private isRetail(conn: { apiSuite?: string | null }): boolean {
    return conn.apiSuite === 'retail';
  }

  private checkId(id: string): string {
    if (!ID_RE.test(id)) throw new DeliverooCallError('Invalid id');
    return id;
  }

  private fail(res: DeliverooResponse): ProviderCallResult {
    return {
      ok: false,
      message: refusalMessage(res.status, res.json),
      ...(res.status >= 500 ? { uncertain: true } : {}),
    };
  }

  async testConnection(conn: BoundChannelConnection) {
    const no = (message: string) => ({
      ok: false,
      provesLocation: false,
      message,
    });
    let x: Awaited<ReturnType<DeliverooChannelProvider['session']>>;
    try {
      x = await this.session(conn);
      await this.api.token(x.creds, x.env);
    } catch (e) {
      return no(e instanceof DeliverooCallError ? e.message : 'Test failed');
    }
    // Retail Platform Suite: Get Site Brand ID for the location's site (Site
    // API, read-only). Never the Partner Platform Order API (403 for Retail).
    if (this.isRetail(conn)) {
      const site = conn.externalSiteId || conn.externalLocationId;
      if (!site) return no('Set the Deliveroo location id first');
      const r = await retailConnectionCheck(
        this.api,
        x.env,
        x.creds,
        site,
        conn.externalBrandId,
      );
      return r.ok
        ? { ok: true, provesLocation: false, message: 'ok' }
        : no(r.message);
    }
    // With a brand id, also check the credentials can list this location's live
    // orders. That shows the credentials work for the location; it does NOT show
    // the location is the merchant's (integrator-level credentials), hence
    // provesLocation is always false.
    if (conn.externalBrandId && conn.externalLocationId) {
      try {
        const res = await this.api.request(
          x.creds,
          'GET',
          this.ordersListUrl(conn, x.bases, true),
          undefined,
          x.env,
        );
        if (res.status >= 400) return no(this.fail(res).message!);
      } catch (e) {
        return no(e instanceof DeliverooCallError ? e.message : 'Test failed');
      }
    }
    return { ok: true, provesLocation: false, message: 'ok' };
  }

  // Rate limit 5 per minute per order (VERIFIED). Counted in this process only.
  private allowPatch(orderId: string): boolean {
    const now = this.now();
    const log = (this.patchLog.get(orderId) ?? []).filter(
      (t) => now - t < ORDER_PATCH_WINDOW_MS,
    );
    if (log.length >= ORDER_PATCH_LIMIT) {
      this.patchLog.set(orderId, log);
      return false;
    }
    log.push(now);
    this.patchLog.set(orderId, log);
    if (this.patchLog.size > 2000) {
      for (const [k, v] of this.patchLog) {
        if (v.every((t) => now - t >= ORDER_PATCH_WINDOW_MS))
          this.patchLog.delete(k);
      }
    }
    return true;
  }

  // PATCH /v1/orders/{id}. 204 success; 409 invalid_status_transition is
  // success when the order is already in a state that satisfies the request;
  // 503 order_not_ready is retried after Retry-After (VERIFIED, patch-order).
  private async patchStatus(
    conn: BoundChannelConnection,
    externalOrderId: string,
    body: Record<string, unknown>,
    satisfied: string[],
  ): Promise<ProviderCallResult> {
    try {
      const x = await this.session(conn);
      const id = this.checkId(externalOrderId);
      const url = `${x.bases.orderBase}/v1/orders/${id}`;
      for (let attempt = 1; ; attempt++) {
        if (!this.allowPatch(id)) {
          return {
            ok: false,
            message:
              'Deliveroo allows 5 updates a minute per order; try again shortly',
          };
        }
        const res = await this.api.request(x.creds, 'PATCH', url, body, x.env);
        if (res.status === 204 || res.status === 200) return { ok: true };
        if (res.status === 409) {
          const now = await this.fetchOrderStatus(conn, id);
          if (now && satisfied.includes(now.externalStatus))
            return { ok: true };
          return {
            ok: false,
            message: `The order is already ${now?.externalStatus ?? 'in another state'} at Deliveroo`,
          };
        }
        if (
          res.status === 503 &&
          errorCodeOf(res.json) === 'order_not_ready' &&
          attempt < MAX_ATTEMPTS
        ) {
          const wait = Math.min(
            res.retryAfterSeconds ?? 2,
            MAX_RETRY_WAIT_SECONDS,
          );
          await this.sleep(wait * 1000);
          continue;
        }
        return this.fail(res);
      }
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      };
    }
  }

  // --- Retail Platform Suite: Picking API (VERIFIED paths, docs/picking.md and
  // the picking-v1/v2 references; 2 requests per order per second). ----------

  private pickingWindow = new Map<string, number>();

  // 2 requests per order per second (VERIFIED): space calls for one order by
  // at least 550 ms in this process.
  private async pickingPace(orderId: string): Promise<void> {
    const last = this.pickingWindow.get(orderId) ?? 0;
    const wait = last + PICKING_SPACING_MS - this.now();
    if (wait > 0) await this.sleep(wait);
    this.pickingWindow.set(orderId, this.now());
    if (this.pickingWindow.size > 2000) {
      const cutoff = this.now() - 60_000;
      for (const [k, t] of this.pickingWindow)
        if (t < cutoff) this.pickingWindow.delete(k);
    }
  }

  async picking(
    conn: BoundChannelConnection,
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    externalOrderId: string,
    body?: unknown,
  ): Promise<DeliverooResponse> {
    const x = await this.session(conn);
    const id = this.checkId(externalOrderId);
    for (let attempt = 1; ; attempt++) {
      await this.pickingPace(id);
      const res = await this.api.request(
        x.creds,
        method,
        `${x.bases.apiBase}/picking/${path.replace('{id}', encodeURIComponent(id))}`,
        body,
        x.env,
      );
      if (res.status === 429 && attempt < MAX_ATTEMPTS) {
        await this.sleep(
          Math.min(res.retryAfterSeconds ?? 1, MAX_RETRY_WAIT_SECONDS) * 1000,
        );
        continue;
      }
      return res;
    }
  }

  // PUT /picking/v1/orders/{id}/start_picking. Called as soon as a placed order
  // arrives: Deliveroo auto-rejects an order with no start-picking call within
  // 10 minutes, and resets time_to_accept to 10 minutes when it gets one
  // (VERIFIED, docs/picking.md). 409 = already started.
  async startPicking(
    conn: BoundChannelConnection,
    externalOrderId: string,
  ): Promise<ProviderCallResult> {
    try {
      const res = await this.picking(
        conn,
        'PUT',
        'v1/orders/{id}/start_picking',
        externalOrderId,
        {},
      );
      if (res.status === 200 || res.status === 204 || res.status === 409)
        return { ok: true };
      return this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  private async pickingAccept(
    conn: BoundChannelConnection,
    externalOrderId: string,
  ): Promise<ProviderCallResult> {
    const started = await this.startPicking(conn, externalOrderId);
    if (!started.ok) return started;
    try {
      const res = await this.picking(
        conn,
        'PUT',
        'v1/orders/{id}/accept',
        externalOrderId,
      );
      if (res.status === 200 || res.status === 204) return { ok: true };
      if (res.status === 409)
        return this.satisfiedAfterConflict(conn, externalOrderId, [
          'accepted',
          'ACCEPTED',
        ]);
      return this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  private async pickingReject(
    conn: BoundChannelConnection,
    externalOrderId: string,
    reason: string,
  ): Promise<ProviderCallResult> {
    try {
      const res = await this.picking(
        conn,
        'PUT',
        'v1/orders/{id}/reject',
        externalOrderId,
        { reject_reason: pickingRejectReason(reason) },
      );
      if (res.status === 200 || res.status === 204) return { ok: true };
      if (res.status === 409)
        return this.satisfiedAfterConflict(conn, externalOrderId, [
          'rejected',
          'canceled',
          'REJECTED',
          'CANCELED',
        ]);
      return this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  // A 409 means the order is no longer PLACED. It is success only if Deliveroo
  // now shows the state we asked for (read back through GET /order/v2/orders).
  private async satisfiedAfterConflict(
    conn: BoundChannelConnection,
    externalOrderId: string,
    satisfied: string[],
  ): Promise<ProviderCallResult> {
    try {
      const now = await this.fetchOrderStatus(conn, externalOrderId);
      if (now && satisfied.includes(now.externalStatus)) return { ok: true };
      return {
        ok: false,
        message: `The order is already ${now?.externalStatus ?? 'in another state'} at Deliveroo`,
      };
    } catch (e) {
      return this.callError(e);
    }
  }

  // PUT /picking/v2/orders/{id}: lower item quantities (0 removes the item).
  // One call per order with every amendment (VERIFIED: "batches all ... in a
  // single call"); the item must allow ITEM_REMOVAL.
  async updateItemQuantities(
    conn: BoundChannelConnection,
    externalOrderId: string,
    amendments: { itemId: string; quantity: number; finalQuantity: number }[],
  ): Promise<ProviderCallResult> {
    if (amendments.length === 0)
      return { ok: false, message: 'Nothing to change' };
    try {
      const res = await this.picking(
        conn,
        'PUT',
        'v2/orders/{id}',
        externalOrderId,
        {
          item_amendments: amendments.map((a) => ({
            amends: { id: this.checkId(a.itemId), quantity: a.quantity },
            final_quantity: a.finalQuantity,
          })),
        },
      );
      return res.status === 200 || res.status === 204
        ? { ok: true, order: res.json }
        : this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  // --- Order preparation state and "need more time" (VERIFIED, 2026-12-22:
  // order-prep-state, needs-more-time and their picking-v1 references). -------

  // PUT .../prep-state/items/{item}. A scan needs the barcode. Deliveroo also
  // starts picking the order if that was not done.
  async setItemPrepState(
    conn: BoundChannelConnection,
    externalOrderId: string,
    itemId: string,
    picked: boolean,
    barcode?: string,
  ): Promise<ProviderCallResult> {
    return this.pickingStep(
      conn,
      'PUT',
      `v1/orders/{id}/prep-state/items/${encodeURIComponent(this.checkId(itemId))}`,
      externalOrderId,
      picked
        ? {
            prep_state: 'PREP_STATE_FULFILLED',
            prep_method: barcode ? 'PREP_METHOD_SCAN' : 'PREP_METHOD_MANUAL',
            ...(barcode ? { barcode } : {}),
          }
        : { prep_state: 'PREP_STATE_UNFULFILLED' },
    );
  }

  // GET .../prep-state, or .../prep-state/items/{item}.
  async getPrepState(
    conn: BoundChannelConnection,
    externalOrderId: string,
    itemId?: string,
  ): Promise<ProviderCallResult & { items?: PrepStateItem[] }> {
    const res = await this.pickingStep(
      conn,
      'GET',
      `v1/orders/{id}/prep-state${itemId ? `/items/${encodeURIComponent(this.checkId(itemId))}` : ''}`,
      externalOrderId,
    );
    return res.ok
      ? { ok: true, items: prepStateItems(res.order) }
      : { ok: false, message: res.message };
  }

  // PUT .../request-more-time, once per order, 1 to 10 minutes (the
  // portal's limit; the reference page still says 20).
  requestMoreTime(
    conn: BoundChannelConnection,
    externalOrderId: string,
    minutes: number,
  ): Promise<ProviderCallResult> {
    return this.pickingStep(
      conn,
      'PUT',
      'v1/orders/{id}/request-more-time',
      externalOrderId,
      { additional_minutes: minutes },
    );
  }

  // POST .../amendments without a replacement: a lower quantity.
  reduceByAmendment(
    conn: BoundChannelConnection,
    externalOrderId: string,
    itemId: string,
    quantity: number,
  ): Promise<ProviderCallResult> {
    return this.pickingStep(
      conn,
      'POST',
      'v1/orders/{id}/amendments',
      externalOrderId,
      {
        item_amendments: [
          {
            amends: { id: this.checkId(itemId), quantity },
            final_quantity: quantity - 1,
          },
        ],
      },
    );
  }

  private async pickingStep(
    conn: BoundChannelConnection,
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    externalOrderId: string,
    body?: unknown,
  ): Promise<ProviderCallResult> {
    try {
      const res = await this.picking(conn, method, path, externalOrderId, body);
      return res.status >= 200 && res.status < 300
        ? { ok: true, order: res.json }
        : this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  // GET /picking/v1/orders/{id}/items/{item}/substitute: allowed replacements.
  // `limit` and `quantity` are required. `needle` is a search word; without one
  // the sandbox answers 400 "No needle provided" (2026-12-23).
  async listSubstitutions(
    conn: BoundChannelConnection,
    externalOrderId: string,
    itemId: string,
    q: { quantity: number; needle?: string },
  ): Promise<
    { substitutionId: string; name: string; priceMinor: number | null }[]
  > {
    const query =
      `limit=${SUBSTITUTION_LIMIT}&quantity=${q.quantity}` +
      (q.needle ? `&needle=${encodeURIComponent(q.needle)}` : '');
    const res = await this.picking(
      conn,
      'GET',
      `v1/orders/{id}/items/${encodeURIComponent(this.checkId(itemId))}/substitute?${query}`,
      externalOrderId,
    );
    if (res.status !== 200)
      throw new DeliverooCallError(this.fail(res).message);
    const list = Array.isArray(res.json) ? (res.json as unknown[]) : [];
    return list
      .map((r) => r as Record<string, unknown>)
      .filter((r) => typeof r?.substitution_id === 'string')
      .slice(0, SUBSTITUTION_LIMIT)
      .map((r) => ({
        substitutionId: String(r.substitution_id).slice(0, 191),
        name: typeof r.name === 'string' ? r.name.slice(0, 200) : 'Item',
        priceMinor: Number.isSafeInteger(r.price) ? (r.price as number) : null,
      }));
  }

  // POST /picking/v1/orders/{id}/amendments with a substitution_id. The whole
  // line is replaced (VERIFIED); `quantity` is what was ordered, `replacements`
  // how many of the new item are sent.
  async substituteWith(
    conn: BoundChannelConnection,
    externalOrderId: string,
    itemId: string,
    quantity: number,
    replacements: number,
    substitutionId: string,
  ): Promise<ProviderCallResult> {
    try {
      const res = await this.picking(
        conn,
        'POST',
        'v1/orders/{id}/amendments',
        externalOrderId,
        {
          item_amendments: [
            {
              amends: { id: this.checkId(itemId), quantity },
              final_quantity: replacements,
              substitution_id: this.checkId(substitutionId),
            },
          ],
        },
      );
      return res.status === 200 || res.status === 201 || res.status === 204
        ? { ok: true, order: res.json }
        : this.fail(res);
    } catch (e) {
      return this.callError(e);
    }
  }

  // GET /picking/v2/orders/{id}: the whole order, documented for "reconciling
  // after a lost POST /amendments response". Null when it cannot be read.
  async readPickingOrder(
    conn: BoundChannelConnection,
    externalOrderId: string,
  ): Promise<unknown> {
    const res = await this.pickingStep(
      conn,
      'GET',
      'v2/orders/{id}',
      externalOrderId,
    );
    return res.ok ? res.order : null;
  }

  private callError(e: unknown): ProviderCallResult {
    return {
      ok: false,
      ...(e instanceof DeliverooCallError && e.uncertain
        ? { uncertain: true }
        : {}),
      message:
        e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
    };
  }

  acceptOrder(conn: BoundChannelConnection, externalOrderId: string) {
    if (conn.apiSuite === 'retail')
      return this.pickingAccept(conn, externalOrderId);
    return this.patchStatus(conn, externalOrderId, { status: 'accepted' }, [
      'accepted',
      'confirmed',
    ]);
  }

  // Second step of a SCHEDULED order: PATCH status `confirmed` through the same
  // call as accept/reject (204 ok; 409 is success only if Deliveroo already shows
  // `confirmed`; 503 order_not_ready retried after Retry-After). VERIFIED: the
  // confirmed status exists. UNVERIFIED: how early it is accepted and what
  // Deliveroo does with an accepted scheduled order that is never confirmed.
  confirmScheduledOrder(conn: BoundChannelConnection, externalOrderId: string) {
    if (this.isRetail(conn))
      return Promise.resolve({ ok: false, message: NOT_IN_RETAIL_SUITE });
    return this.patchStatus(conn, externalOrderId, { status: 'confirmed' }, [
      'confirmed',
    ]);
  }

  rejectOrder(
    conn: BoundChannelConnection,
    externalOrderId: string,
    reason: string,
  ) {
    if (conn.apiSuite === 'retail')
      return this.pickingReject(conn, externalOrderId, reason);
    const wanted = reason.trim().toLowerCase();
    const known = (REJECT_REASONS as readonly string[]).includes(wanted);
    return this.patchStatus(
      conn,
      externalOrderId,
      {
        status: 'rejected',
        reject_reason: known ? wanted : 'other',
        // Free text only for the catch-all reason, capped.
        ...(known ? {} : { notes: reason.trim().slice(0, 200) }),
      },
      ['rejected', 'canceled'],
    );
  }

  // GET /v2/orders/{id} (1 request per second per order, VERIFIED).
  async fetchOrderStatus(
    conn: BoundChannelConnection,
    externalOrderId: string,
  ): Promise<{ status: CanonicalOrderStatus; externalStatus: string } | null> {
    const id = this.checkId(externalOrderId);
    // Retail: Picking API "Get a single order" (GET /picking/v2/orders/{id},
    // the order at the top level with `status`; VERIFIED picking-v2-get-order).
    let res: DeliverooResponse;
    if (this.isRetail(conn)) {
      res = await this.picking(conn, 'GET', 'v2/orders/{id}', id);
    } else {
      const x = await this.session(conn);
      res = await this.api.request(
        x.creds,
        'GET',
        `${x.bases.orderBase}/v2/orders/${id}`,
        undefined,
        x.env,
      );
    }
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new DeliverooCallError(this.fail(res).message);
    const s = (res.json as { status?: unknown } | null)?.status;
    if (typeof s !== 'string') return null;
    return { status: mapStatus(s), externalStatus: s.slice(0, 32) };
  }

  // POST /v1/orders/:id/prep_stage {stage, occurred_at}. VERIFIED: path and body.
  // INFERRED: it is served from the same order server. A HUMAN action only: the
  // docs say the ready signal must not be triggered automatically, and nothing in
  // this codebase calls it.
  async markReady(conn: BoundChannelConnection, externalOrderId: string) {
    if (this.isRetail(conn)) return { ok: false, message: NOT_IN_RETAIL_SUITE };
    try {
      const x = await this.session(conn);
      const res = await this.api.request(
        x.creds,
        'POST',
        `${x.bases.orderBase}/v1/orders/${this.checkId(externalOrderId)}/prep_stage`,
        {
          stage: 'ready_for_collection',
          occurred_at: new Date(this.now()).toISOString(),
        },
        x.env,
      );
      return res.status >= 200 && res.status < 300
        ? { ok: true }
        : this.fail(res);
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      };
    }
  }

  // The menu id is ours and must stay the same ("changing the menu id creates a
  // completely new resource", VERIFIED).
  private menuId(conn: BoundChannelConnection): string {
    return `requital-c${conn.id}`;
  }

  private brandSite(conn: BoundChannelConnection) {
    if (!conn.externalBrandId || !conn.externalSiteId)
      throw new DeliverooCallError('The brand id and site id are required');
    return {
      brand: this.checkId(conn.externalBrandId),
      site: this.checkId(conn.externalSiteId),
    };
  }

  // POST .../menu/v1/brands/{brand}/menus/{menu}/item_unavailabilities/{site}
  // (VERIFIED, update individual item unavailability). One unknown item id fails
  // the whole call with 404 (VERIFIED).
  async setItemAvailability(
    conn: BoundChannelConnection,
    items: { externalItemId: string; available: boolean }[],
  ) {
    // Retail locations send availability through the Catalogue API (the
    // Deliveroo sync), never through this Menu API call.
    if (this.isRetail(conn))
      return {
        ok: false,
        message:
          'For a Deliveroo Retail location, availability is sent with Sync to Deliveroo',
      };
    try {
      const { brand, site } = this.brandSite(conn);
      const x = await this.session(conn);
      const res = await this.api.request(
        x.creds,
        'POST',
        `${x.bases.menuBase}/v1/brands/${brand}/menus/${this.menuId(conn)}/item_unavailabilities/${site}`,
        {
          item_unavailabilities: items.map((i) => ({
            item_id: i.externalItemId,
            status: i.available ? 'available' : 'unavailable',
          })),
        },
        x.env,
      );
      return res.status === 200 ? { ok: true } : this.fail(res);
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      };
    }
  }

  // PUT .../menu/v1/brands/{brand}/menus/{menu} (VERIFIED path; body required:
  // menu{mealtimes, categories, items}, site_ids; item required: id, price_info
  // {price in minor units}). INFERRED and unverified against the live sandbox:
  // an empty `mealtimes` is accepted, and `tax_rate` (documented as required for
  // normal items) is OMITTED because the tax rate must never be invented, so
  // Deliveroo may refuse the push until that is settled (plan Q5). `plu` carries
  // the same id so a POS-linked site can match it. The item id is the id the
  // mapping table keys on and never changes.
  async pushCatalogue(
    conn: BoundChannelConnection,
    items: {
      externalItemId: string;
      name: string;
      priceMinor: number;
      currency: string;
      available: boolean;
    }[],
  ) {
    if (this.isRetail(conn))
      return {
        ok: false,
        message:
          'For a Deliveroo Retail location, the catalogue is sent with Sync to Deliveroo',
      };
    try {
      const { brand, site } = this.brandSite(conn);
      if (items.length < 1 || items.length > 5000)
        return { ok: false, message: 'A menu needs 1 to 5000 items' };
      const x = await this.session(conn);
      const res = await this.api.request(
        x.creds,
        'PUT',
        `${x.bases.menuBase}/v1/brands/${brand}/menus/${this.menuId(conn)}`,
        {
          menu: {
            mealtimes: [],
            categories: [
              {
                id: 'all',
                name: { en: 'Catalogue' },
                item_ids: items.map((i) => i.externalItemId),
              },
            ],
            items: items.map((i) => ({
              id: i.externalItemId,
              plu: i.externalItemId,
              type: 'ITEM',
              name: { en: i.name.slice(0, 120) },
              price_info: { price: i.priceMinor },
            })),
          },
          site_ids: [site],
        },
      );
      return res.status === 200 ? { ok: true } : this.fail(res);
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof DeliverooCallError ? e.message : 'Deliveroo call failed',
      };
    }
  }

  // --- polling fallback ------------------------------------------------------

  // Retail: Picking API "Fetch active orders", GET
  // /picking/v1/sites/{restaurant_id}/orders/active?page=&per_page= (VERIFIED,
  // picking-v1-get-active-orders): {orders: OrderDetails[], meta: {page,
  // page_count, ...}}, only PLACED orders. INFERRED: {restaurant_id} is the
  // site / location id. Same event shape and location check as the Order API
  // poll below.
  private async listActivePickingOrders(conn: BoundChannelConnection) {
    const site = this.checkId(
      conn.externalSiteId || conn.externalLocationId || '',
    );
    const x = await this.session(conn);
    const out: { eventId: string; payload: unknown }[] = [];
    for (let page = 0; page < MAX_POLL_PAGES; page++) {
      const res = await this.api.request(
        x.creds,
        'GET',
        `${x.bases.apiBase}/picking/v1/sites/${encodeURIComponent(site)}/orders/active?page=${page}&per_page=${ACTIVE_ORDERS_PER_PAGE}`,
        undefined,
        x.env,
      );
      if (res.status !== 200)
        throw new DeliverooCallError(this.fail(res).message);
      const j = res.json as {
        orders?: unknown;
        meta?: { page_count?: unknown };
      } | null;
      for (const o of Array.isArray(j?.orders) ? (j.orders as unknown[]) : []) {
        const order = o as { id?: unknown; status?: unknown };
        if (typeof order?.id !== 'string' || !ID_RE.test(order.id)) continue;
        const status = (
          typeof order.status === 'string' ? order.status : 'placed'
        ).toLowerCase();
        const payload = {
          event: status === 'placed' ? 'order.new' : 'order.status_update',
          body: { order: o },
        };
        if (locationIdOf(payload) !== conn.externalLocationId) {
          logger.warn('polled order has a different location id; dropped', {
            connectionId: conn.id,
            shopId: conn.shopId,
          });
          continue;
        }
        out.push({
          eventId: `poll:${order.id}:${status.slice(0, 32)}`.slice(0, 191),
          payload,
        });
      }
      const pages = Number(j?.meta?.page_count);
      if (!Number.isFinite(pages) || page + 1 >= pages) break;
    }
    return out;
  }

  // GET /v2/brand/{brand}/restaurant/{restaurant}/orders?live_orders=true
  // (VERIFIED path and params, 5 requests per minute per restaurant, up to 100
  // orders a page with a `next` cursor). INFERRED: `restaurant_id` is the
  // order's `location_id`. Needs the brand id (a per-connection field).
  private ordersListUrl(
    conn: BoundChannelConnection,
    bases: DeliverooBases,
    live: boolean,
    cursor?: string,
  ): string {
    const brand = this.checkId(conn.externalBrandId ?? '');
    const loc = this.checkId(conn.externalLocationId ?? '');
    const q = new URLSearchParams();
    if (live) q.set('live_orders', 'true');
    if (cursor) q.set('cursor', cursor);
    const qs = q.toString();
    return `${bases.orderBase}/v2/brand/${brand}/restaurant/${loc}/orders${qs ? `?${qs}` : ''}`;
  }

  // Each open order becomes one event whose id is DETERMINISTIC (order id plus
  // status), so a repeated poll can never create new inbox rows. A placed order is
  // shaped as order.new; any other status as order.status_update, which carries the
  // whole order and so creates it if the webhook never arrived. An order whose
  // location id differs from the connection's is dropped and logged: it would be a
  // routing bug (or a wrong restaurant_id assumption), never to be ingested.
  async listOpenOrders(conn: BoundChannelConnection) {
    if (this.isRetail(conn)) return this.listActivePickingOrders(conn);
    if (!conn.externalBrandId)
      throw new DeliverooCallError('Polling needs the brand id');
    const x = await this.session(conn);
    const out: { eventId: string; payload: unknown }[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_POLL_PAGES; page++) {
      const res = await this.api.request(
        x.creds,
        'GET',
        this.ordersListUrl(conn, x.bases, true, cursor),
        undefined,
        x.env,
      );
      if (res.status !== 200)
        throw new DeliverooCallError(this.fail(res).message);
      const j = res.json as { orders?: unknown; next?: unknown } | null;
      for (const o of Array.isArray(j?.orders) ? (j.orders as unknown[]) : []) {
        const order = o as { id?: unknown; status?: unknown };
        if (typeof order?.id !== 'string' || !ID_RE.test(order.id)) continue;
        const payload = {
          event:
            order.status === 'placed' ? 'order.new' : 'order.status_update',
          body: { order: o },
        };
        if (locationIdOf(payload) !== conn.externalLocationId) {
          logger.warn('polled order has a different location id; dropped', {
            connectionId: conn.id,
            shopId: conn.shopId,
          });
          continue;
        }
        out.push({
          eventId:
            `poll:${order.id}:${String(order.status).slice(0, 32)}`.slice(
              0,
              191,
            ),
          payload,
        });
      }
      cursor =
        typeof j?.next === 'string' && j.next.length <= 2000
          ? j.next
          : undefined;
      if (!cursor) break;
    }
    return out;
  }
}
