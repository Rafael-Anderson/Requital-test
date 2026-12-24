import { OWN_SCREEN_PROVIDERS_SQL } from './marketplace-channels';
import {
  BadGatewayException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import type { TenantContext } from '../common/tenant-context';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import { minorToDecimal } from '../drivers/cash';
import { createLogger } from '../common/logging/logger';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { ChannelorderRow } from '../db/types';
import { ChannelConnectionsService } from './channel-connections.service';
import { ChannelIngestionService } from './channel-ingestion.service';
import { ChannelSweepService } from './channel-sweep.service';
import { ChannelProviderRegistry } from './channel-provider.registry';
import {
  NO_CAPABILITIES,
  type CanonicalChannelOrder,
  type ChannelCapabilities,
} from './channel.types';
import type {
  ListChannelOrdersQueryDto,
  RejectChannelOrderDto,
} from './dto/channels.dto';

const logger = createLogger('ChannelOrders');

// The items of the order less its discount, to compare with what the marketplace
// says was paid.
const GOODS_SQL = `(SELECT SUM(oi.priceAtPurchase * oi.quantity) - COALESCE(o.discountAmount, 0)
                 FROM orderitem oi WHERE oi.orderId = o.id)`;

// Written by releases before 2026-12-23 when the marketplace cancelled an order
// that was cancelled here too. Nothing is wrong then.
const ALREADY_CANCELLED = /^Cannot cancel an order that is already/;

// A press's claim on an order is reclaimable after this (a crashed request).
export const CLAIM_STALE_SECONDS = 120;

// One press of "Clear late orders" handles this many, a few at a time: each may ask
// the marketplace a question.
export const CLEAR_LATE_BATCH = 50;
const CLEAR_LATE_PARALLEL = 5;
// When the marketplace cannot be asked, only an order this far past its time is
// cleared: a recent one may have been accepted on the marketplace's own tablet.
export const CLEAR_LATE_UNCHECKED_HOURS = 24;

// The merchant's words for each press, for the message when it fails.
const ACTION_TEXT = {
  accept: 'accept this order',
  reject: 'reject this order',
  ready: 'mark this order ready',
  confirm: 'confirm this order',
} as const;

// Which capability flag guards which provider method.
const PROVIDER_METHOD_CAPABILITY = {
  acceptOrder: 'acceptReject',
  rejectOrder: 'acceptReject',
  markReady: 'markReady',
  confirmScheduledOrder: 'scheduledConfirm',
} as const;

// The merchant's view of marketplace orders, and the two things they can do to
// one: accept it or reject it. Both go to the marketplace first and only then
// change our state, by CAS, so a failed call changes nothing and a repeat is safe.
@Injectable()
export class ChannelOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRoles: BranchRolesService,
    private readonly audit: AuditLogService,
    private readonly registry: ChannelProviderRegistry,
    private readonly connections: ChannelConnectionsService,
    private readonly ingestion: ChannelIngestionService,
    private readonly sweep: ChannelSweepService,
  ) {}

  async list(ctx: TenantContext, q: ListChannelOrdersQueryDto) {
    const outletId = resolveOutletFilter(ctx, q.outletId);
    // A list with a resolved outlet is a single-outlet read: the restrict-only
    // branch role must apply (the unresolved admin list skips it by design).
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(ctx, outletId, 'orders.view');
    }
    const page = q.page ?? 1;
    const pageSize = Math.min(q.pageSize ?? 20, 100);
    // Shopify orders are worked in the ordinary order screens, never on the desk.
    const where = [
      'co.shopId = ?',
      `co.provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}`,
    ];
    const params: (string | number)[] = [ctx.shopId];
    if (outletId !== undefined) {
      where.push('co.outletId = ?');
      params.push(outletId);
    }
    if (q.state) {
      where.push('co.state = ?');
      params.push(q.state);
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT co.*, cc.apiSuite, o.shopOrderNumber, o.total AS orderTotal, o.status AS orderStatus,
              ${GOODS_SQL} AS orderGoods
         FROM channelorder co LEFT JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId
         LEFT JOIN channelconnection cc ON cc.id = co.connectionId AND cc.shopId = co.shopId
        WHERE ${where.join(' AND ')}
        ORDER BY co.state IN ('pending_acceptance', 'needs_mapping') DESC, co.receivedAt DESC, co.id DESC
        LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    const [{ n }] = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelorder co WHERE ${where.join(' AND ')}`,
      params,
    );
    return {
      data: rows.map((r) => this.view(r, ctx)),
      page,
      pageSize,
      total: Number(n),
    };
  }

  // Never returns the canonical snapshot as stored: only the item names and
  // quantities the merchant needs to decide, and no customer details.
  private view(r: RowDataPacket, ctx: TenantContext) {
    const canonical = r.canonical as CanonicalChannelOrder | null;
    const can = this.capabilitiesOf(
      r.provider as string,
      (r.apiSuite as string | null) ?? null,
    );
    return {
      id: r.id as number,
      outletId: r.outletId as number,
      provider: r.provider as string,
      externalOrderId: r.externalOrderId as string,
      displayId: r.displayId as string | null,
      state: r.state as string,
      externalStatus: r.externalStatus as string,
      acceptBy: r.acceptBy as Date | null,
      scheduledFor: r.scheduledFor as Date | null,
      // Scheduled orders: when the marketplace wants the confirm step done by
      // (UNVERIFIED field), when it was done, and when a person marked it ready.
      confirmBy: (r.confirmBy as Date | null) ?? null,
      confirmedAt: (r.confirmedAt as Date | null) ?? null,
      readyAt: (r.readyAt as Date | null) ?? null,
      // What this order's own location can do, which can be less than its
      // marketplace can.
      canMarkReady: can.markReady,
      canConfirmScheduled: can.scheduledConfirm,
      // marketplace_courier = the marketplace's own rider collects it. NULL =
      // not recorded (an order from before this was kept).
      handover: (r.handover as string | null) ?? null,
      orderId: r.orderId as number | null,
      shopOrderNumber: r.shopOrderNumber as number | null,
      orderStatus: r.orderStatus as string | null,
      currency: r.currency as string,
      total: r.orderTotal
        ? trimDecimal(r.orderTotal as string)
        : canonical
          ? minorToDecimal(canonical.totals.totalMinor, r.currency as string)
          : null,
      // NULL = the marketplace did not say.
      // The marketplace's cut is a margin figure: admins only (NULL = unknown).
      commissionAmount:
        ctx.role === 'admin' && r.commissionAmount
          ? trimDecimal(r.commissionAmount as string)
          : null,
      priceMismatch: (r.priceMismatch as unknown[] | null) ?? null,
      waitingItems: canonical
        ? canonical.lines.map((l) => ({
            externalItemId: l.externalItemId,
            name: l.name,
            quantity: l.quantity,
          }))
        : null,
      // The items cost more than the marketplace says was paid. Its total is kept;
      // null = they agree, or fees explain the difference.
      totalBelowItems:
        r.orderTotal !== null &&
        r.orderGoods !== null &&
        Number(r.orderTotal) < Number(r.orderGoods)
          ? trimDecimal(r.orderGoods as string)
          : null,
      lastError:
        r.orderStatus === 'cancelled' &&
        ALREADY_CANCELLED.test((r.lastError as string | null) ?? '')
          ? null
          : (r.lastError as string | null),
      // Whether the new-order WhatsApp alert was queued for this order.
      alerted: !!r.alertedAt,
      receivedAt: r.receivedAt as Date,
    };
  }

  private capabilitiesOf(
    provider: string,
    apiSuite: string | null,
  ): ChannelCapabilities {
    const p = this.registry.find(provider);
    if (!p) return NO_CAPABILITIES;
    return p.capabilitiesFor?.(apiSuite) ?? p.capabilities;
  }

  // Branch users are pinned to their outlet: another outlet's row is a 404, and
  // the explicit comparison (not a spread into the WHERE) is the guard.
  private async load(ctx: TenantContext, id: number): Promise<ChannelorderRow> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE id = ? AND shopId = ? AND provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}`,
      [id, ctx.shopId],
    );
    const co = rows[0];
    if (!co || (isOutletPinned(ctx) && co.outletId !== ctx.outletId)) {
      throw new NotFoundException('Marketplace order not found');
    }
    await this.branchRoles.assertPermission(ctx, co.outletId, 'orders.manage');
    return co;
  }

  private async one(ctx: TenantContext, id: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT co.*, cc.apiSuite, o.shopOrderNumber, o.total AS orderTotal, o.status AS orderStatus,
              ${GOODS_SQL} AS orderGoods
         FROM channelorder co LEFT JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId
         LEFT JOIN channelconnection cc ON cc.id = co.connectionId AND cc.shopId = co.shopId
        WHERE co.id = ? AND co.shopId = ?`,
      [id, ctx.shopId],
    );
    return this.view(rows[0], ctx);
  }

  async accept(ctx: TenantContext, id: number) {
    const co = await this.load(ctx, id);
    if (co.state === 'accepted') return this.one(ctx, id);
    if (co.state === 'needs_mapping') {
      throw new ConflictException('Map this order’s items before accepting it');
    }
    if (co.state !== 'pending_acceptance') {
      throw new ConflictException('This order is already closed');
    }
    await this.callProvider(co, 'accept', 'acceptOrder', (provider, conn) =>
      provider.acceptOrder!(conn, co.externalOrderId),
    );
    await this.ingestion.markAcceptedExternally(co, 'accepted', ctx);
    await this.audit.logCtx(ctx, {
      action: 'channel_order.accepted',
      entityType: 'channelorder',
      entityId: co.id,
      after: { provider: co.provider, externalOrderId: co.externalOrderId },
    });
    return this.one(ctx, id);
  }

  async reject(ctx: TenantContext, id: number, dto: RejectChannelOrderDto) {
    const co = await this.load(ctx, id);
    if (co.state === 'rejected') return this.one(ctx, id);
    if (co.state !== 'pending_acceptance' && co.state !== 'needs_mapping') {
      throw new ConflictException('This order can no longer be rejected here');
    }
    const reason = dto.reason?.trim() || 'other';
    await this.callProvider(co, 'reject', 'rejectOrder', (provider, conn) =>
      provider.rejectOrder!(conn, co.externalOrderId, reason),
    );
    await this.ingestion.closeUpstream(co, 'rejected', 'rejected', ctx);
    await this.audit.logCtx(ctx, {
      action: 'channel_order.rejected',
      entityType: 'channelorder',
      entityId: co.id,
      after: {
        provider: co.provider,
        externalOrderId: co.externalOrderId,
        reason,
      },
    });
    return this.one(ctx, id);
  }

  // Clears every order whose time to accept has passed. NOTHING is sent to the
  // marketplace: it is only asked what became of each order, and its answer wins
  // (accepted there = the order carries on here). Only what is left is closed.
  async clearLate(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(ctx, outletId, 'orders.manage');
    }
    const where = `shopId = ? AND state IN ('needs_mapping', 'pending_acceptance') AND acceptBy < ?
          AND provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}${outletId !== undefined ? ' AND outletId = ?' : ''}`;
    const params = [
      ctx.shopId,
      new Date(),
      ...(outletId !== undefined ? [outletId] : []),
    ];
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE ${where} ORDER BY acceptBy ASC, id ASC LIMIT ${CLEAR_LATE_BATCH}`,
      params,
    );
    const out = { cleared: 0, acceptedThere: 0, closedThere: 0, unchecked: 0 };
    const uncheckedCutoff = Date.now() - CLEAR_LATE_UNCHECKED_HOURS * 3_600_000;
    const one = async (co: ChannelorderRow) => {
      const answer = await this.sweep.askMarketplace(co);
      if (answer === 'accepted') {
        out.acceptedThere += 1;
        return;
      }
      if (answer === 'closed') {
        out.closedThere += 1;
        return;
      }
      if (
        answer === 'unknown' &&
        this.capabilitiesOf(co.provider, null).fetchOrderStatus &&
        co.acceptBy!.getTime() > uncheckedCutoff
      ) {
        out.unchecked += 1;
        return;
      }
      if (!(await this.ingestion.clearLate(co, ctx))) return;
      out.cleared += 1;
      await this.audit.logCtx(ctx, {
        action: 'channel_order.cleared_late',
        entityType: 'channelorder',
        entityId: co.id,
        after: { provider: co.provider, externalOrderId: co.externalOrderId },
      });
    };
    for (let i = 0; i < rows.length; i += CLEAR_LATE_PARALLEL) {
      await Promise.all(rows.slice(i, i + CLEAR_LATE_PARALLEL).map(one));
    }
    const [{ n }] = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelorder WHERE ${where}`,
      params,
    );
    return { ...out, left: Number(n) };
  }

  // A press claims the order BEFORE the marketplace is called (one CAS, stale
  // after CLAIM_STALE_SECONDS), so two simultaneous presses call the marketplace
  // once and audit once. false = somebody else holds a fresh claim.
  private async claim(
    co: ChannelorderRow,
    column: 'readyClaimedAt' | 'confirmClaimedAt',
    done: 'readyAt' | 'confirmedAt',
  ): Promise<Date | false> {
    const at = new Date();
    const res = await this.db.execute(
      `UPDATE channelorder SET ${column} = ?, updatedAt = ?
        WHERE id = ? AND shopId = ? AND state = 'accepted' AND ${done} IS NULL
          AND (${column} IS NULL OR ${column} < ?)`,
      [
        at,
        at,
        co.id,
        co.shopId,
        new Date(at.getTime() - CLAIM_STALE_SECONDS * 1000),
      ],
    );
    return res.affectedRows > 0 ? at : false;
  }

  // Failure changes nothing: give the claim back so the next press can retry.
  private async release(
    co: ChannelorderRow,
    column: 'readyClaimedAt' | 'confirmClaimedAt',
    at: Date,
  ): Promise<void> {
    await this.db.execute(
      `UPDATE channelorder SET ${column} = NULL WHERE id = ? AND shopId = ? AND ${column} = ?`,
      [co.id, co.shopId, at],
    );
  }

  // "Ready for collection": a deliberate HUMAN action (the marketplace docs say
  // it must never be automatic), so nothing in the sweep calls it. Only an
  // accepted order with a Requital order behind it. Claim, tell the marketplace,
  // then set readyAt by CAS; the audit row is written only by the press whose CAS
  // affected the row.
  async markReady(ctx: TenantContext, id: number) {
    const co = await this.load(ctx, id);
    if (co.readyAt) return this.one(ctx, id);
    if (co.state !== 'accepted' || co.orderId === null) {
      throw new ConflictException(
        'Only an accepted order can be marked ready for collection',
      );
    }
    const at = await this.claim(co, 'readyClaimedAt', 'readyAt');
    if (!at) return this.settledOrBusy(ctx, id, 'readyAt');
    try {
      await this.callProvider(co, 'ready', 'markReady', (provider, conn) =>
        provider.markReady!(conn, co.externalOrderId),
      );
    } catch (e) {
      await this.release(co, 'readyClaimedAt', at);
      throw e;
    }
    const res = await this.db.execute(
      `UPDATE channelorder SET readyAt = ?, readyClaimedAt = NULL, updatedAt = ?
        WHERE id = ? AND shopId = ? AND state = 'accepted' AND readyAt IS NULL`,
      [new Date(), new Date(), co.id, co.shopId],
    );
    if (res.affectedRows > 0) {
      await this.audit.logCtx(ctx, {
        action: 'channel_order.marked_ready',
        entityType: 'channelorder',
        entityId: co.id,
        after: { provider: co.provider, externalOrderId: co.externalOrderId },
      });
    }
    return this.one(ctx, id);
  }

  // The second step of a SCHEDULED order. Same shape: claim, marketplace, CAS on
  // confirmedAt IS NULL, audit only for the winner. It shares confirmClaimedAt
  // with the sweep, so a press and an automatic confirm cannot both call out.
  async confirmScheduled(ctx: TenantContext, id: number) {
    const co = await this.load(ctx, id);
    if (co.confirmedAt) return this.one(ctx, id);
    if (co.state !== 'accepted') {
      throw new ConflictException(
        'Only an accepted scheduled order can be confirmed',
      );
    }
    if (co.confirmBy === null && co.scheduledFor === null) {
      throw new ConflictException('This is not a scheduled order');
    }
    const at = await this.claim(co, 'confirmClaimedAt', 'confirmedAt');
    if (!at) return this.settledOrBusy(ctx, id, 'confirmedAt');
    try {
      await this.callProvider(
        co,
        'confirm',
        'confirmScheduledOrder',
        (provider, conn) =>
          provider.confirmScheduledOrder!(conn, co.externalOrderId),
      );
    } catch (e) {
      await this.release(co, 'confirmClaimedAt', at);
      throw e;
    }
    const res = await this.db.execute(
      `UPDATE channelorder SET confirmedAt = ?, confirmClaimedAt = NULL, updatedAt = ?
        WHERE id = ? AND shopId = ? AND state = 'accepted' AND confirmedAt IS NULL`,
      [new Date(), new Date(), co.id, co.shopId],
    );
    if (res.affectedRows > 0) {
      await this.audit.logCtx(ctx, {
        action: 'channel_order.scheduled_confirmed',
        entityType: 'channelorder',
        entityId: co.id,
        after: { provider: co.provider, externalOrderId: co.externalOrderId },
      });
    }
    return this.one(ctx, id);
  }

  // The claim was refused: either a concurrent press already finished (answer
  // idempotently, nothing is sent or audited here) or one is still in flight.
  private async settledOrBusy(
    ctx: TenantContext,
    id: number,
    done: 'readyAt' | 'confirmedAt',
  ) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ${done} AS doneAt FROM channelorder WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (rows[0]?.doneAt) return this.one(ctx, id);
    throw new ConflictException(
      'Another request for this order is in progress; try again in a moment',
    );
  }

  // accept/reject: a provider that cannot do it over an API (capability off) is
  // a local state change only. markReady/confirm are different: the whole point
  // is to tell the marketplace, so a provider without the capability is a 409
  // (`required`). A provider that can, and fails, changes NOTHING here (502).
  private async callProvider(
    co: ChannelorderRow,
    label: keyof typeof ACTION_TEXT,
    method: keyof typeof PROVIDER_METHOD_CAPABILITY,
    call: (
      provider: NonNullable<ReturnType<ChannelProviderRegistry['find']>>,
      conn: ReturnType<ChannelConnectionsService['bind']>,
    ) => Promise<{ ok: boolean; message?: string }>,
  ): Promise<void> {
    const provider = this.registry.find(co.provider);
    const capability = PROVIDER_METHOD_CAPABILITY[method];
    if (
      !provider ||
      !provider.capabilities[capability] ||
      !(method in provider)
    ) {
      if (method !== 'acceptOrder' && method !== 'rejectOrder') {
        throw new ConflictException(
          'This marketplace does not support that action',
        );
      }
      return;
    }
    const connRow = await this.connections.findById(co.connectionId);
    if (!connRow || connRow.shopId !== co.shopId) {
      throw new BadGatewayException(
        'The marketplace connection is no longer available',
      );
    }
    if (!this.capabilitiesOf(co.provider, connRow.apiSuite)[capability]) {
      throw new ConflictException(
        `${provider.displayName} has no such step for this location`,
      );
    }
    // The provider's own reason is fixed, safe wording. An unexpected exception
    // is not, so it is only logged.
    let reason: string | null = null;
    try {
      const result = await call(provider, this.connections.bind(connRow));
      if (!result.ok) {
        reason = result.message?.trim().replace(/\.$/, '') || null;
        throw new Error(result.message ?? `${label} was refused`);
      }
    } catch (e) {
      logger.warn(`marketplace ${label} failed`, {
        channelOrderId: co.id,
        shopId: co.shopId,
        provider: co.provider,
        error: e instanceof Error ? e.message.slice(0, 200) : String(e),
      });
      throw new BadGatewayException(
        `Could not ${ACTION_TEXT[label]} on ${provider.displayName}. ${
          reason ? `${reason}. ` : ''
        }Nothing was changed in Requital.`,
      );
    }
  }
}
