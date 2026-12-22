import { Injectable } from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../../../audit-log/audit-log.service';
import { roundMoney, toMinorUnits } from '../../../common/currency-minor-units';
import { createLogger } from '../../../common/logging/logger';
import { DatabaseService } from '../../../database/database.service';
import type { ChannelconnectionRow } from '../../../db/types';
import { minorToDecimal } from '../../../drivers/cash';
import { markInvoicesSuperseded } from '../../../invoices/invoice-superseded';
import { ProductsService } from '../../../products/products.service';
import {
  ChannelIngestionService,
  clip,
  type LinePlan,
} from '../../channel-ingestion.service';
import { ChannelConnectionsService } from '../../channel-connections.service';
import type { CanonicalChannelLine } from '../../channel.types';
import { inclusiveVat } from '../../inclusive-vat';
import { DeliverooChannelProvider } from './deliveroo-channel.provider';
import { orderSnapshot, type OrderSnapshot } from './deliveroo-order.mapper';
import { pickingOrderInfo, type PickingOrderInfo } from './deliveroo-retail';

const logger = createLogger('DeliverooOrderSync');

const RETRY_MS = 60_000;
const SLOW_RETRY_MS = 15 * 60_000;
const SLOW_AFTER_MS = 60 * 60_000;
const GIVE_UP_AFTER_MS = 7 * 24 * 60 * 60_000;
const READ_BACK_GIVE_UP_MS = 24 * 60 * 60_000;
const MAX_RETIRED = 500;

export interface SyncActor {
  userId: number | null;
  label: string | null;
}
const DELIVEROO: SyncActor = { userId: null, label: 'Deliveroo' };

type Line = CanonicalChannelLine;
const goodsOf = (lines: Line[]) =>
  lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);

// What makes two snapshots the same order. The keys are listed because MySQL
// gives JSON back with its keys in another order.
const lineKey = (l: Line) =>
  JSON.stringify([l.externalItemId, l.quantity, l.unitPriceMinor]);
const linesKey = (s: OrderSnapshot) =>
  JSON.stringify(s.lines.map(lineKey).sort());
const snapshotKey = (s: OrderSnapshot) =>
  JSON.stringify([
    linesKey(s),
    s.currency,
    s.totalMinor,
    s.discountMinor,
    s.changed,
    s.lines
      .map((l) => [l.externalItemId, l.discountMinor, l.note, l.name])
      .sort(),
  ]);

// Keeps the Requital order equal to a Deliveroo Retail order whose items were
// changed. It compares STATE, never replays a change: the same new order can
// arrive as the answer to our own call, by webhook and by polling, in any order
// and any number of times, and is applied once.
//   record()  stores the newest order Deliveroo sent (older payloads are ignored)
//   apply()   makes the Requital order match it, in one transaction
//   retry()   finishes what was interrupted, or reads back a lost answer
@Injectable()
export class DeliverooOrderSyncService {
  constructor(
    private readonly db: DatabaseService,
    private readonly connections: ChannelConnectionsService,
    private readonly ingestion: ChannelIngestionService,
    private readonly products: ProductsService,
    private readonly provider: DeliverooChannelProvider,
    private readonly audit: AuditLogService,
  ) {}

  // Returns the row id, and whether the payload was newer than what was stored.
  async record(
    conn: ChannelconnectionRow,
    info: PickingOrderInfo,
    order: unknown,
  ): Promise<{ id: number; fresh: boolean } | null> {
    const incoming = orderSnapshot(order);
    return this.db.transaction(async (c) => {
      const [rows] = await c.query<RowDataPacket[]>(
        `SELECT id, itemsJson, snapshotJson, snapshotVersion, appliedVersion, retiredIdsJson, upstreamUpdatedMs
           FROM deliverooorder WHERE connectionId = ? AND externalOrderId = ? FOR UPDATE`,
        [conn.id, info.externalOrderId],
      );
      const r = rows[0];
      if (!r) return null;
      const id = Number(r.id);
      const retired = new Set((r.retiredIdsJson ?? []) as string[]);
      const itemIds = incoming?.itemIds ?? info.items.map((i) => i.id);
      const known =
        r.upstreamUpdatedMs === null ? null : Number(r.upstreamUpdatedMs);
      const at = incoming?.updatedAtMs ?? null;
      if (
        itemIds.some((i) => retired.has(i)) ||
        (at !== null && known !== null && at < known)
      )
        return { id, fresh: false };

      if (itemIds.length > 0 || incoming) {
        // In a changed order, an id that is gone was replaced even if it is not
        // listed. Without a change it proves nothing, so it is not retired.
        if (incoming?.snapshot.changed)
          for (const i of (r.itemsJson ?? []) as { id: string }[])
            if (!itemIds.includes(i.id)) retired.add(i.id);
        for (const i of incoming?.retiredIds ?? []) retired.add(i);
        await c.query(
          `UPDATE deliverooorder SET itemsJson = ?, retiredIdsJson = ?, upstreamUpdatedMs = ? WHERE id = ?`,
          [
            JSON.stringify(info.items),
            JSON.stringify([...retired].slice(-MAX_RETIRED)),
            at ?? known,
            id,
          ],
        );
      }
      if (!incoming) return { id, fresh: true };

      const before = r.snapshotJson as OrderSnapshot | null;
      const next = { ...incoming.snapshot };
      if (before && before.currency === next.currency) {
        // A field the answer leaves out keeps what was known; a missing new
        // total is the old one with the difference in goods.
        next.discountMinor ??= before.discountMinor;
        if (next.totalMinor === null && before.totalMinor !== null)
          next.totalMinor = Math.max(
            0,
            before.totalMinor - goodsOf(before.lines) + goodsOf(next.lines),
          );
      }
      if (before && snapshotKey(before) === snapshotKey(next))
        return { id, fresh: true };
      const version = Number(r.snapshotVersion) + 1;
      const upToDate = Number(r.appliedVersion) === Number(r.snapshotVersion);
      // The first sight of an unchanged order is only the starting point.
      const differs =
        next.changed || (!!before && linesKey(before) !== linesKey(next));
      const pending = differs || !upToDate;
      const now = new Date();
      await c.query(
        `UPDATE deliverooorder
            SET snapshotJson = ?, snapshotVersion = ?, appliedVersion = IF(?, appliedVersion, ?),
                snapshotAt = ?, syncError = NULL, syncRetryAt = ?, updatedAt = ?
          WHERE id = ?`,
        [
          JSON.stringify(next),
          version,
          pending ? 1 : 0,
          version,
          now,
          pending ? new Date(now.getTime() + RETRY_MS) : null,
          now,
          id,
        ],
      );
      return { id, fresh: true };
    });
  }

  // Makes the order match the stored snapshot. Never throws: what fails is kept
  // with its reason and tried again.
  async apply(id: number, actor: SyncActor = DELIVEROO): Promise<void> {
    try {
      const failure = await this.applyOnce(id, actor);
      if (failure) await this.later(id, failure.message);
    } catch (e) {
      logger.error('deliveroo item change was not applied', {
        id,
        error: e instanceof Error ? e.message.slice(0, 200) : 'unknown',
      });
      await this.later(
        id,
        'The item change could not be applied to this order yet. Requital tries again by itself.',
      );
    }
  }

  private async later(id: number, message: string | null): Promise<void> {
    const now = Date.now();
    await this.db.execute(
      `UPDATE deliverooorder
          SET syncError = ?,
              syncRetryAt = CASE WHEN snapshotAt < ? THEN NULL WHEN snapshotAt < ? THEN ? ELSE ? END
        WHERE id = ? AND appliedVersion <> snapshotVersion`,
      [
        message ? clip(message, 255) : null,
        new Date(now - GIVE_UP_AFTER_MS),
        new Date(now - SLOW_AFTER_MS),
        new Date(now + SLOW_RETRY_MS),
        new Date(now + RETRY_MS),
        id,
      ],
    );
  }

  // null = done. Otherwise why not yet (message null: just waiting).
  private async applyOnce(
    id: number,
    actor: SyncActor,
  ): Promise<{ message: string | null } | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT d.connectionId, d.snapshotJson, d.snapshotVersion, d.appliedVersion, d.syncError,
              co.id AS channelOrderId, co.orderId, co.state
         FROM deliverooorder d
         LEFT JOIN channelorder co
           ON co.connectionId = d.connectionId AND co.externalOrderId = d.externalOrderId
        WHERE d.id = ?`,
      [id],
    );
    const r = rows[0];
    if (!r) return null;
    if (r.appliedVersion === r.snapshotVersion) {
      await this.db.execute(
        `UPDATE deliverooorder SET syncRetryAt = NULL
          WHERE id = ? AND appliedVersion = snapshotVersion AND readBack = 0 AND syncRetryAt IS NOT NULL`,
        [id],
      );
      return null;
    }
    const version = Number(r.snapshotVersion);
    const snap = r.snapshotJson as OrderSnapshot;
    const conn = await this.connections.findById(Number(r.connectionId));
    if (!conn) return null;
    if (r.channelOrderId === null) return { message: null };
    if (r.orderId === null) {
      if (r.state !== 'needs_mapping') {
        await this.markApplied(this.db, id, version);
        return null;
      }
      await this.ingestion.changeWaitingOrder(
        conn,
        Number(r.channelOrderId),
        snap,
      );
      const made = await this.db.query<RowDataPacket[]>(
        `SELECT orderId FROM channelorder WHERE id = ?`,
        [Number(r.channelOrderId)],
      );
      // Still waiting for a mapping. The order is compared again once it exists.
      if (!made[0]?.orderId) return { message: null };
      return this.applyOnce(id, actor);
    }

    // Pool reads before the transaction.
    const plan = await this.ingestion.planLines(conn, snap);
    return this.db.transaction((c) =>
      this.applyTx(c, {
        id,
        version,
        snap,
        conn,
        plan,
        orderId: Number(r.orderId),
        channelOrderId: Number(r.channelOrderId),
        firstFailure: r.syncError === null,
        actor,
      }),
    );
  }

  private async markApplied(
    exec: { query(sql: string, params: number[]): Promise<unknown> },
    id: number,
    version: number,
  ): Promise<void> {
    await exec.query(
      `UPDATE deliverooorder SET appliedVersion = ?, syncError = NULL,
              syncRetryAt = IF(snapshotVersion = ?, NULL, syncRetryAt)
        WHERE id = ? AND appliedVersion < ?`,
      [version, version, id, version],
    );
  }

  private async applyTx(
    c: PoolConnection,
    p: {
      id: number;
      version: number;
      snap: OrderSnapshot;
      conn: ChannelconnectionRow;
      plan: LinePlan;
      orderId: number;
      channelOrderId: number;
      firstFailure: boolean;
      actor: SyncActor;
    },
  ): Promise<{ message: string | null } | null> {
    const { snap, conn, plan, orderId } = p;
    // The order row first (the same lock a cancel, a return and an edit take),
    // then this record: whoever comes second sees the version already applied.
    const [orders] = await c.query<RowDataPacket[]>(
      `SELECT id, outletId, status, total, taxAmount, discountAmount, currency, consumptionRecordedAt
         FROM \`order\` WHERE id = ? AND shopId = ? FOR UPDATE`,
      [orderId, conn.shopId],
    );
    const [recs] = await c.query<RowDataPacket[]>(
      `SELECT snapshotVersion, appliedVersion FROM deliverooorder WHERE id = ? FOR UPDATE`,
      [p.id],
    );
    const order = orders[0];
    if (!recs[0] || Number(recs[0].appliedVersion) >= p.version) return null;
    // A newer snapshot arrived since the plan was read: that one is applied.
    if (Number(recs[0].snapshotVersion) !== p.version) return { message: null };
    // A cancelled order holds no stock and its figures are history.
    if (!order || order.status === 'cancelled') {
      await this.markApplied(c, p.id, p.version);
      return null;
    }
    if (order.currency !== snap.currency)
      return {
        message: 'Deliveroo sent the changed order in another currency.',
      };
    const [returns] = await c.query<RowDataPacket[]>(
      `SELECT id FROM orderreturn WHERE orderId = ? LIMIT 1`,
      [orderId],
    );
    if (returns[0])
      return {
        message:
          'Items were changed at Deliveroo, but this order already has a return. Check it by hand.',
      };
    if (plan.unmapped.length > 0 || plan.resolved === null) {
      if (p.firstFailure)
        await this.ingestion.recordUnmapped(
          c,
          conn,
          p.channelOrderId,
          plan.unmapped,
        );
      const name = plan.unmapped[0]?.externalName ?? 'An item';
      return {
        message: `${clip(name, 80)} was added at Deliveroo and is not linked to a product yet. Link it under Marketplaces and this order updates by itself.`,
      };
    }
    const resolved = plan.resolved;

    const [items] = await c.query<RowDataPacket[]>(
      `SELECT id, productId, variantId, productName, variantLabel, quantity, priceAtPurchase, taxRate, taxAmount,
              note, marketplaceDiscountAmount
         FROM orderitem WHERE orderId = ? ORDER BY id`,
      [orderId],
    );
    const cur = snap.currency;
    const minor = (v: unknown) => toMinorUnits(Number(v), cur);
    const target = snap.lines.map((line, i) => ({
      line,
      r: resolved[i],
      productId: resolved[i].product.id as number,
      variantId: (resolved[i].variant?.id as number | undefined) ?? null,
      row: null as RowDataPacket | null,
    }));
    // Keep the existing line wherever the product is the same (its cost and tax
    // rate were captured when it was sold), the closest match first.
    const free = new Set(items);
    const match = (
      same: (t: (typeof target)[number], i: RowDataPacket) => boolean,
    ) => {
      for (const t of target) {
        if (t.row) continue;
        for (const i of free)
          if (
            i.productId === t.productId &&
            (i.variantId ?? null) === t.variantId &&
            same(t, i)
          ) {
            t.row = i;
            free.delete(i);
            break;
          }
      }
    };
    match(
      (t, i) =>
        minor(i.priceAtPurchase) === t.line.unitPriceMinor &&
        i.quantity === t.line.quantity,
    );
    match((t, i) => minor(i.priceAtPurchase) === t.line.unitPriceMinor);
    match(() => true);

    // VAT: only when this order's VAT is known. An order that arrived before it
    // was captured keeps "unknown"; it is never worked out from today's settings.
    const discountMinor =
      snap.discountMinor ??
      (order.discountAmount === null ? null : minor(order.discountAmount));
    const known = order.taxAmount !== null;
    const vat = known
      ? inclusiveVat(
          target.map((t) => ({
            amountMinor: t.line.unitPriceMinor * t.line.quantity,
            taxRate: t.row
              ? t.row.taxRate === null
                ? null
                : Number(t.row.taxRate)
              : t.r.taxRate,
          })),
          discountMinor,
          cur,
        )
      : null;

    const oldGoods = items.reduce(
      (s, i) => s + minor(i.priceAtPurchase) * (i.quantity as number),
      0,
    );
    const totalMinor =
      snap.totalMinor ??
      Math.max(0, minor(order.total) - oldGoods + goodsOf(snap.lines));

    const sameLines =
      free.size === 0 &&
      target.every(
        (t) =>
          t.row &&
          t.row.quantity === t.line.quantity &&
          minor(t.row.priceAtPurchase) === t.line.unitPriceMinor,
      );
    if (sameLines && totalMinor === minor(order.total)) {
      await this.markApplied(c, p.id, p.version);
      return null;
    }

    // Stock, by what the order holds per product: give back what was taken off,
    // take what was added. A marketplace order never refuses for lack of stock.
    const key = (productId: number, variantId: number | null) =>
      `${productId}:${variantId ?? ''}`;
    const qty = new Map<
      string,
      {
        productId: number;
        variantId: number | null;
        name: string;
        old: number;
        now: number;
      }
    >();
    const add = (
      productId: number,
      variantId: number | null,
      name: string,
      field: 'old' | 'now',
      n: number,
    ) => {
      const k = key(productId, variantId);
      const e = qty.get(k) ?? { productId, variantId, name, old: 0, now: 0 };
      e[field] += n;
      qty.set(k, e);
    };
    const nameOf = (name: string, label: string | null | undefined) =>
      label ? `${name} (${label})` : name;
    for (const i of items)
      add(
        i.productId as number,
        (i.variantId as number | null) ?? null,
        nameOf(i.productName as string, i.variantLabel as string | null),
        'old',
        i.quantity as number,
      );
    for (const t of target)
      add(
        t.productId,
        t.variantId,
        nameOf(t.r.product.name as string, t.r.variantLabel),
        'now',
        t.line.quantity,
      );
    if (order.consumptionRecordedAt !== null) {
      const less = [...qty.values()].filter((q) => q.now < q.old);
      const more = [...qty.values()].filter((q) => q.now > q.old);
      if (less.length > 0)
        await this.products.releaseOrderConsumption(c, {
          shopId: conn.shopId,
          outletId: order.outletId as number,
          orderId,
          actorUserId: p.actor.userId,
          movementType: 'CONSUMED',
          only: less.map((q) => ({
            productId: q.productId,
            variantId: q.variantId,
            num: q.old - q.now,
            den: q.old,
          })),
        });
      if (more.length > 0) {
        const took = await this.products.consumeForOrderItems(
          c,
          conn.shopId,
          order.outletId as number,
          more.map((q) => ({
            productId: q.productId,
            variantId: q.variantId,
            quantity: q.now - q.old,
            allowNegative: true,
          })),
          -1,
          {
            throwOnInsufficientStock: false,
            actorUserId: p.actor.userId,
            orderId,
          },
        );
        if (took)
          await c.query(
            `UPDATE \`order\` SET ingredientsConsumedAt = COALESCE(ingredientsConsumedAt, ?) WHERE id = ?`,
            [new Date(), orderId],
          );
      }
    }

    for (const i of free)
      await c.query(`DELETE FROM orderitem WHERE id = ?`, [i.id]);
    for (const [k, t] of target.entries()) {
      const price = minorToDecimal(t.line.unitPriceMinor, cur);
      const tax = vat ? vat.lines[k] : null;
      const note = t.line.note ? clip(t.line.note, 255) : null;
      const discount =
        t.line.discountMinor === null
          ? null
          : minorToDecimal(t.line.discountMinor, cur);
      if (t.row)
        await c.query(
          `UPDATE orderitem SET quantity = ?, priceAtPurchase = ?, taxAmount = ?, note = ?, marketplaceDiscountAmount = ?
            WHERE id = ?`,
          [t.line.quantity, price, tax, note, discount, t.row.id],
        );
      else
        await c.query(
          `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase,
                                  unitCost, taxClassId, taxRate, taxAmount, note, marketplaceDiscountAmount)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            t.productId,
            t.r.product.name as string,
            t.variantId,
            t.r.variantLabel ?? null,
            t.line.quantity,
            price,
            t.r.unitCost,
            vat ? t.r.taxClassId : null,
            vat ? t.r.taxRate : null,
            tax,
            note,
            discount,
          ],
        );
    }

    const total = minorToDecimal(totalMinor, cur);
    await c.query(
      `UPDATE \`order\` SET total = ?, taxAmount = ?, discountAmount = ? WHERE id = ?`,
      [
        total,
        vat ? roundMoney(vat.taxAmount, cur) : null,
        discountMinor === null ? null : minorToDecimal(discountMinor, cur),
        orderId,
      ],
    );
    await c.query(
      `UPDATE channelorder SET priceMismatch = ?, updatedAt = ? WHERE id = ?`,
      [
        plan.priceMismatch ? JSON.stringify(plan.priceMismatch) : null,
        new Date(),
        p.channelOrderId,
      ],
    );
    await markInvoicesSuperseded(c, orderId);

    const text = [
      ...[...qty.values()]
        .filter((q) => q.old !== q.now)
        .map((q) =>
          q.now === 0
            ? `${q.name}: removed`
            : q.old === 0
              ? `${q.name}: added, quantity ${q.now}`
              : `${q.name}: ${q.old} changed to ${q.now}`,
        ),
      ...(totalMinor === minor(order.total)
        ? []
        : [
            `Total: ${cur} ${minorToDecimal(minor(order.total), cur)} changed to ${total}`,
          ]),
    ].join('. ');
    await this.audit.logTx(
      c,
      {
        shopId: conn.shopId,
        actorUserId: p.actor.userId,
        actorLabel: p.actor.label ?? undefined,
      },
      {
        action: 'order.marketplace_items_changed',
        entityType: 'order',
        entityId: orderId,
        before: {
          total: String(order.total),
          taxAmount: order.taxAmount as string | null,
        },
        after: { total, taxAmount: vat?.taxAmount ?? null, text },
      },
    );
    await this.markApplied(c, p.id, p.version);
    return null;
  }

  // Deliveroo's answer to a change was lost, or came without the order: read the
  // order. False when that did not work either; it is then tried again.
  async readBack(id: number, actor: SyncActor = DELIVEROO): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT connectionId, externalOrderId FROM deliverooorder WHERE id = ?`,
      [id],
    );
    const conn = rows[0]
      ? await this.connections.findById(Number(rows[0].connectionId))
      : null;
    if (!conn) return false;
    const order = await this.provider.readPickingOrder(
      this.connections.bind(conn),
      String(rows[0].externalOrderId),
    );
    const info = order ? pickingOrderInfo({ order }) : null;
    if (
      !info ||
      !orderSnapshot(order) ||
      info.externalOrderId !== String(rows[0].externalOrderId)
    ) {
      await this.db.execute(
        `UPDATE deliverooorder
            SET readBack = lastEventAt > ?, syncRetryAt = IF(lastEventAt > ?, ?, NULL) WHERE id = ?`,
        [
          new Date(Date.now() - READ_BACK_GIVE_UP_MS),
          new Date(Date.now() - READ_BACK_GIVE_UP_MS),
          new Date(Date.now() + RETRY_MS),
          id,
        ],
      );
      return false;
    }
    await this.record(conn, info, order);
    await this.db.execute(
      `UPDATE deliverooorder SET readBack = 0,
              syncRetryAt = IF(appliedVersion = snapshotVersion, NULL, syncRetryAt)
        WHERE id = ?`,
      [id],
    );
    await this.apply(id, actor);
    return true;
  }

  async retry(now = new Date()): Promise<void> {
    const due = await this.db.query<RowDataPacket[]>(
      `SELECT id, readBack FROM deliverooorder WHERE syncRetryAt <= ? ORDER BY syncRetryAt LIMIT 20`,
      [now],
    );
    for (const r of due) {
      // Taken for a minute, so a slow round is not started twice.
      const claim = await this.db.execute(
        `UPDATE deliverooorder SET syncRetryAt = ? WHERE id = ? AND syncRetryAt <= ?`,
        [new Date(now.getTime() + RETRY_MS), r.id, now],
      );
      if (claim.affectedRows !== 1) continue;
      const id = Number(r.id);
      try {
        if (r.readBack) await this.readBack(id);
        else await this.apply(id);
      } catch (e) {
        logger.error('deliveroo order read-back failed', {
          id,
          error: e instanceof Error ? e.name : 'unknown',
        });
      }
    }
  }
}
