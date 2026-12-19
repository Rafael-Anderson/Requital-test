import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { OrdersService } from '../orders/orders.service';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import type { ChannelconnectionRow, ChannelorderRow } from '../db/types';
import {
  NoonApiClient,
  NoonApiError,
  type NoonFbpiCustomer,
} from './noon-api.client';
import { NoonConnectionsService } from './noon-connections.service';
import {
  canonicalFromNoon,
  ITEM_CANCELLED,
  ITEM_CONFIRMED,
  shipBy,
} from './noon-mapping';

const logger = createLogger('NoonOrders');
const ORDER_NR_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_IMPORT_ATTEMPTS = 12;
// TODO-CONFIRM (noon): the acknowledgement SLA is not documented. Our webhook
// acknowledges at once; an order we still could not import after this long
// alerts the merchant.
export const NOON_SLA_ALERT_AFTER_MS = 30 * 60_000;

export interface NoonOrderRow {
  id: number;
  shopId: number;
  orderNr: string;
  orderId: number | null;
  channelOrderId: number | null;
  warehouseCode: string | null;
  countryCode: string | null;
  state: string;
  ackAt: Date | null;
  importedAt: Date | null;
  estimatedShipBy: Date | null;
  attempts: number;
  lastError: string | null;
  slaAlertedAt: Date | null;
  cancelRequestedAt: Date | null;
  cancelSentAt: Date | null;
  cancelError: string | null;
  items:
    | {
        mpItemNr: string;
        partnerSku: string;
        mpStatus: string;
        integrationStatus: string;
      }[]
    | null;
  createdAt: Date;
}

// The webhook payload (FBPI::ORDER_SYNC): only the order number is read. The
// body is validated here and never stored.
export function orderNrFromWebhook(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as {
    event_type?: unknown;
    event_schema_version?: unknown;
    payload?: { order_nr?: unknown };
  };
  if (b.event_type !== 'FBPI::ORDER_SYNC') return null;
  if (
    b.event_schema_version !== undefined &&
    Number(b.event_schema_version) !== 1
  )
    return null;
  const nr = b.payload?.order_nr;
  return typeof nr === 'string' && ORDER_NR_RE.test(nr) ? nr : null;
}

@Injectable()
export class NoonOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly api: NoonApiClient,
    private readonly connections: NoonConnectionsService,
    private readonly ingestion: ChannelIngestionService,
    private readonly orders: OrdersService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
    private readonly audit: AuditLogService,
    private readonly branchRoles: BranchRolesService,
  ) {}

  // 1. Receive: authenticate by URL token + API key, record the order number
  // (the dedupe), answer at once. Processing happens in importPending().
  async receive(
    token: string,
    presentedKey: string | null,
    body: unknown,
  ): Promise<'accepted' | 'ignored'> {
    const conn = await this.connections.authenticateWebhook(
      token,
      presentedKey,
    );
    if (!conn) return 'ignored';
    const orderNr = orderNrFromWebhook(body);
    if (!orderNr) return 'ignored';
    const now = new Date();
    await this.db.execute(
      `INSERT INTO noonorder (shopId, orderNr, state, ackAt, updatedAt) VALUES (?, ?, 'received', ?, ?)
       ON DUPLICATE KEY UPDATE
         state = IF(state IN ('imported', 'ignored'), 'resync', state),
         attempts = IF(state IN ('imported', 'ignored'), 0, attempts),
         updatedAt = VALUES(updatedAt)`,
      [conn.shopId, orderNr, now, now],
    );
    await this.db.execute(
      `UPDATE noonconnection SET lastOrderAt = ? WHERE shopId = ?`,
      [now, conn.shopId],
    );
    return 'accepted';
  }

  async pendingShopIds(): Promise<number[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT shopId FROM noonorder
        WHERE (state IN ('received', 'failed', 'resync') AND attempts < ?)
           OR (cancelRequestedAt IS NOT NULL AND cancelSentAt IS NULL)`,
      [MAX_IMPORT_ATTEMPTS],
    );
    return rows.map((r) => r.shopId as number);
  }

  async importPending(shopId: number): Promise<number> {
    const s = await this.connections.session(shopId);
    if (!s) return 0;
    const rows = await this.db.query<(NoonOrderRow & RowDataPacket)[]>(
      `SELECT * FROM noonorder WHERE shopId = ? AND state IN ('received', 'failed', 'resync') AND attempts < ?
        ORDER BY id LIMIT 20`,
      [shopId, MAX_IMPORT_ATTEMPTS],
    );
    let done = 0;
    for (const row of rows) {
      try {
        await this.importOne(row);
        done++;
      } catch (e) {
        const msg =
          e instanceof NoonApiError
            ? e.message
            : e instanceof Error
              ? e.message
              : 'failed';
        await this.db.execute(
          `UPDATE noonorder SET state = 'failed', attempts = attempts + 1, lastError = ?, updatedAt = ? WHERE id = ?`,
          [msg.slice(0, 500), new Date(), row.id],
        );
        await this.connections.log(
          shopId,
          'order',
          false,
          `${row.orderNr}: ${msg}`,
        );
        await this.connections.recordFailure(shopId, e);
        if (
          e instanceof NoonApiError &&
          (e.kind === 'credentials_rejected' || e.kind === 'rate_limited')
        )
          break;
      }
    }
    await this.sendCancels(shopId);
    return done;
  }

  // Fetch the order (and the customer's name and city), then create it through
  // the channel framework (stock held on arrival) on the anchor of the outlet
  // the warehouse is mapped to, and confirm it: noon already has our 200.
  async importOne(row: NoonOrderRow): Promise<void> {
    const s = await this.connections.session(row.shopId);
    if (!s) throw new Error('noon is not connected');
    const order = await this.api.getOrder(s, row.orderNr);
    if (order.fbpi_order_nr && String(order.fbpi_order_nr) !== row.orderNr) {
      throw new Error('noon answered with another order');
    }
    const items = (order.items ?? []).map((i) => ({
      mpItemNr: String(i.mp_item_nr),
      partnerSku: String(i.partner_sku),
      mpStatus: String(i.mp_status),
      integrationStatus: String(i.integration_status),
    }));
    const anchor = await this.anchorFor(
      row.shopId,
      String(order.warehouse_code ?? ''),
    );
    const base = {
      warehouseCode: String(order.warehouse_code ?? '').slice(0, 64) || null,
      countryCode:
        String(order.mp_country_code ?? '')
          .slice(0, 8)
          .toLowerCase() || null,
      items: JSON.stringify(items),
      estimatedShipBy: shipBy(order),
    };
    if (!anchor) {
      await this.db.execute(
        `UPDATE noonorder SET state = 'failed', attempts = attempts + 1, warehouseCode = ?, countryCode = ?, items = ?,
           lastError = ?, updatedAt = ? WHERE id = ?`,
        [
          base.warehouseCode,
          base.countryCode,
          base.items,
          'This noon warehouse is not mapped to an outlet yet',
          new Date(),
          row.id,
        ],
      );
      return;
    }

    const confirmed = (order.items ?? []).filter(
      (i) => i.mp_status === ITEM_CONFIRMED,
    );
    const existing = await this.linkOf(anchor.id, row.orderNr);
    if (existing) {
      // A later ORDER_SYNC: everything cancelled on noon cancels it here (never
      // echoed back to noon).
      if (
        confirmed.length === 0 &&
        (order.items ?? []).some((i) => i.mp_status === ITEM_CANCELLED)
      ) {
        await this.ingestion.closeUpstream(
          existing,
          'cancelled_upstream',
          'cancelled',
        );
      }
      await this.markImported(row.id, existing, base);
      return;
    }
    if (confirmed.length === 0) {
      await this.db.execute(
        `UPDATE noonorder SET state = 'ignored', warehouseCode = ?, countryCode = ?, items = ?, lastError = NULL, updatedAt = ? WHERE id = ?`,
        [base.warehouseCode, base.countryCode, base.items, new Date(), row.id],
      );
      return;
    }
    let customer: NoonFbpiCustomer | null = null;
    try {
      customer = await this.api.getCustomer(s, row.orderNr);
    } catch (e) {
      // The name and city are nice to have; the order is imported without them.
      if (e instanceof NoonApiError && e.kind === 'credentials_rejected')
        throw e;
    }
    const canonical = canonicalFromNoon(order, customer);
    const hash = createHash('sha256')
      .update(JSON.stringify({ n: row.orderNr, items }))
      .digest('hex');
    await this.ingestion.ingestOrder(anchor, canonical, hash, {
      autoAccepted: true,
    });
    const link = await this.linkOf(anchor.id, row.orderNr);
    if (!link) throw new Error('order link missing after import');
    if (link.state === 'pending_acceptance') {
      await this.ingestion.markAcceptedExternally(link, 'acknowledged');
    }
    await this.markImported(row.id, link, base);
    await this.connections.log(
      row.shopId,
      'order',
      true,
      `${row.orderNr} imported`,
      confirmed.length,
    );
  }

  private async markImported(
    id: number,
    link: ChannelorderRow,
    base: {
      warehouseCode: string | null;
      countryCode: string | null;
      items: string;
      estimatedShipBy: Date | null;
    },
  ) {
    await this.db.execute(
      `UPDATE noonorder SET state = 'imported', orderId = ?, channelOrderId = ?, warehouseCode = ?, countryCode = ?,
         items = ?, estimatedShipBy = ?, importedAt = COALESCE(importedAt, ?), lastError = NULL, updatedAt = ? WHERE id = ?`,
      [
        link.orderId,
        link.id,
        base.warehouseCode,
        base.countryCode,
        base.items,
        base.estimatedShipBy,
        new Date(),
        new Date(),
        id,
      ],
    );
  }

  private async anchorFor(
    shopId: number,
    warehouseCode: string,
  ): Promise<ChannelconnectionRow | null> {
    if (!warehouseCode) return null;
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT c.* FROM noonwarehouse w
         JOIN channelconnection c ON c.id = w.channelConnectionId AND c.shopId = w.shopId AND c.provider = 'noon' AND c.enabled = 1
        WHERE w.shopId = ? AND w.warehouseCode = ? AND w.outletId IS NOT NULL`,
      [shopId, warehouseCode],
    );
    return rows[0] ?? null;
  }

  private async linkOf(
    connectionId: number,
    orderNr: string,
  ): Promise<ChannelorderRow | null> {
    const rows = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ?`,
      [connectionId, orderNr],
    );
    return rows[0] ?? null;
  }

  // A staff cancel (requested in the cancel's own transaction): the open items
  // are marked out of stock on noon, which cancels them there.
  async sendCancels(shopId: number): Promise<void> {
    const s = await this.connections.session(shopId);
    if (!s) return;
    const rows = await this.db.query<(NoonOrderRow & RowDataPacket)[]>(
      `SELECT * FROM noonorder WHERE shopId = ? AND cancelRequestedAt IS NOT NULL AND cancelSentAt IS NULL LIMIT 20`,
      [shopId],
    );
    for (const row of rows) {
      const open = (row.items ?? [])
        .filter(
          (i) =>
            i.mpStatus === ITEM_CONFIRMED &&
            i.integrationStatus !== 'INTEGRATION_ITEM_STATUS_SHIPPED',
        )
        .map((i) => i.mpItemNr);
      try {
        if (open.length > 0)
          await this.api.markOutOfStock(s, row.orderNr, open);
        await this.db.execute(
          `UPDATE noonorder SET cancelSentAt = ?, cancelError = NULL, updatedAt = ? WHERE id = ?`,
          [new Date(), new Date(), row.id],
        );
        await this.connections.log(
          shopId,
          'order',
          true,
          `${row.orderNr} cancelled on noon (out of stock)`,
          open.length,
        );
      } catch (e) {
        await this.db.execute(
          `UPDATE noonorder SET cancelError = ?, updatedAt = ? WHERE id = ?`,
          [
            (e instanceof NoonApiError ? e.message : 'failed').slice(0, 500),
            new Date(),
            row.id,
          ],
        );
        await this.connections.recordFailure(shopId, e);
        return;
      }
    }
  }

  // Orders noon sent that we could not import for a while: one alert each.
  async alertStuck(shopId: number): Promise<number> {
    const rows = await this.db.query<(NoonOrderRow & RowDataPacket)[]>(
      `SELECT * FROM noonorder WHERE shopId = ? AND state IN ('received', 'failed', 'resync') AND orderId IS NULL
          AND slaAlertedAt IS NULL AND createdAt < ? LIMIT 20`,
      [shopId, new Date(Date.now() - NOON_SLA_ALERT_AFTER_MS)],
    );
    if (rows.length === 0) return 0;
    const outlet = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE shopId = ? ORDER BY id LIMIT 1`,
      [shopId],
    );
    if (!outlet[0]) return 0;
    const to = await this.notifications.resolveMerchantAlertRecipient(
      shopId,
      outlet[0].id as number,
    );
    let sent = 0;
    for (const r of rows) {
      const claim = await this.db.execute(
        `UPDATE noonorder SET slaAlertedAt = ? WHERE id = ? AND slaAlertedAt IS NULL`,
        [new Date(), r.id],
      );
      if (claim.affectedRows === 0) continue;
      await this.jobs.enqueue(
        shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: `noon order ${r.orderNr} has not reached Requital yet (${(r.lastError ?? 'still waiting').slice(0, 120)}). Open Integrations > noon to fix it, or handle it in noon Seller Lab.`,
        },
        `noon:order:${r.id}:stuck`,
      );
      sent++;
    }
    return sent;
  }

  private async noonOrderFor(
    ctx: TenantContext,
    orderId: number,
    manage = false,
  ): Promise<NoonOrderRow> {
    // findOne enforces the shop, the outlet and orders.view for this order; a
    // write also needs orders.manage at the order's own outlet.
    const order = await this.orders.findOne(ctx, orderId);
    if (manage) {
      await this.branchRoles.assertPermission(
        ctx,
        (order as { outletId: number }).outletId,
        'orders.manage',
      );
    }
    const rows = await this.db.query<(NoonOrderRow & RowDataPacket)[]>(
      `SELECT * FROM noonorder WHERE shopId = ? AND orderId = ?`,
      [ctx.shopId, orderId],
    );
    if (!rows[0])
      throw new NotFoundException('This order did not come from noon');
    return rows[0];
  }

  // What the order modal shows for a noon order.
  async orderPanel(ctx: TenantContext, orderId: number) {
    const row = await this.noonOrderFor(ctx, orderId);
    const shipments = await this.db.query<RowDataPacket[]>(
      `SELECT integrationShipmentNr, courier, awbNr, status, invoiceNr, invoiceUploadedAt, lastError, createdAt
         FROM noonshipment WHERE shopId = ? AND noonOrderId = ? ORDER BY id`,
      [ctx.shopId, row.id],
    );
    return {
      orderNr: row.orderNr,
      warehouseCode: row.warehouseCode,
      countryCode: row.countryCode,
      estimatedShipBy: row.estimatedShipBy,
      items: row.items ?? [],
      cancelRequestedAt: row.cancelRequestedAt,
      cancelSentAt: row.cancelSentAt,
      cancelError: row.cancelError,
      shipments: shipments.map((sh) => ({
        integrationShipmentNr: sh.integrationShipmentNr as string,
        courier: (sh.courier as string | null) ?? null,
        awbNr: (sh.awbNr as string | null) ?? null,
        status: sh.status as string,
        invoiceNr: (sh.invoiceNr as string | null) ?? null,
        invoiceUploadedAt: (sh.invoiceUploadedAt as Date | null) ?? null,
        lastError: (sh.lastError as string | null) ?? null,
        createdAt: sh.createdAt as Date,
      })),
    };
  }

  // Create the shipment for all open items: a noon logistics AWB, or the
  // merchant's own courier and AWB.
  async createShipment(
    ctx: TenantContext,
    orderId: number,
    dto: { courier: 'noon' | 'own'; courierName?: string; awbNr?: string },
  ) {
    const row = await this.noonOrderFor(ctx, orderId, true);
    const s = await this.connections.session(ctx.shopId);
    if (!s)
      throw new ConflictException(
        'noon is not connected, or is paused. Check Integrations > noon.',
      );
    if (!row.warehouseCode)
      throw new ConflictException(
        'The noon warehouse of this order is unknown',
      );
    const live = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM noonshipment WHERE shopId = ? AND noonOrderId = ? AND status = 'created' LIMIT 1`,
      [ctx.shopId, row.id],
    );
    if (live[0])
      throw new ConflictException(
        'This order already has a shipment. Cancel it first.',
      );
    const open = (row.items ?? []).filter(
      (i) =>
        i.mpStatus === ITEM_CONFIRMED &&
        i.integrationStatus !== 'INTEGRATION_ITEM_STATUS_SHIPPED' &&
        i.integrationStatus !== 'INTEGRATION_ITEM_STATUS_OUT_OF_STOCK',
    );
    if (open.length === 0)
      throw new ConflictException(
        'There is nothing left to ship on this order',
      );
    let courier: string;
    let awbNr: string;
    if (dto.courier === 'own') {
      courier = (dto.courierName ?? '').trim();
      awbNr = (dto.awbNr ?? '').trim();
      if (!/^[A-Za-z0-9 ._-]{2,64}$/.test(courier))
        throw new BadRequestException('Enter the courier name');
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(awbNr))
        throw new BadRequestException('Enter the courier AWB number');
    } else {
      courier = 'noon';
      try {
        const res = await this.api.getNoonAwbs(s, row.countryCode ?? 'ae', 1);
        awbNr = String(res.awb_nrs?.[0] ?? '');
      } catch (e) {
        await this.connections.recordFailure(ctx.shopId, e);
        throw new ConflictException(
          `noon did not give an AWB: ${e instanceof NoonApiError ? e.message : 'failed'}`,
        );
      }
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(awbNr))
        throw new ConflictException('noon did not give an AWB');
    }
    const integrationShipmentNr = `RQ${orderId}-${randomBytes(4).toString('hex')}`;
    try {
      await this.api.createShipment(s, {
        warehouse_code: row.warehouseCode,
        integration_shipment_nr: integrationShipmentNr,
        fbpi_order_nr: row.orderNr,
        awbs: [{ courier, awb_nr: awbNr }],
        items: open.map((i) => ({ mp_item_nr: i.mpItemNr })),
      });
    } catch (e) {
      await this.db.execute(
        `INSERT INTO noonshipment (shopId, noonOrderId, integrationShipmentNr, courier, awbNr, status, lastError, updatedAt)
         VALUES (?, ?, ?, ?, ?, 'failed', ?, ?)`,
        [
          ctx.shopId,
          row.id,
          integrationShipmentNr,
          courier,
          awbNr,
          (e instanceof NoonApiError ? e.message : 'failed').slice(0, 500),
          new Date(),
        ],
      );
      await this.connections.recordFailure(ctx.shopId, e);
      throw new ConflictException(
        `noon did not create the shipment: ${e instanceof NoonApiError ? e.message : 'failed'}`,
      );
    }
    await this.db.execute(
      `INSERT INTO noonshipment (shopId, noonOrderId, integrationShipmentNr, courier, awbNr, status, updatedAt)
       VALUES (?, ?, ?, ?, ?, 'created', ?)`,
      [ctx.shopId, row.id, integrationShipmentNr, courier, awbNr, new Date()],
    );
    const items = (row.items ?? []).map((i) =>
      open.some((o) => o.mpItemNr === i.mpItemNr)
        ? { ...i, integrationStatus: 'INTEGRATION_ITEM_STATUS_SHIPPED' }
        : i,
    );
    await this.db.execute(
      `UPDATE noonorder SET items = ?, updatedAt = ? WHERE id = ?`,
      [JSON.stringify(items), new Date(), row.id],
    );
    await this.audit.logCtx(ctx, {
      action: 'noon.shipment_created',
      entityType: 'order',
      entityId: orderId,
      after: { integrationShipmentNr, courier, awbNr },
    });
    return this.orderPanel(ctx, orderId);
  }

  async cancelShipment(ctx: TenantContext, orderId: number) {
    const row = await this.noonOrderFor(ctx, orderId, true);
    const s = await this.connections.session(ctx.shopId);
    if (!s)
      throw new ConflictException(
        'noon is not connected, or is paused. Check Integrations > noon.',
      );
    const live = await this.db.query<RowDataPacket[]>(
      `SELECT id, integrationShipmentNr FROM noonshipment WHERE shopId = ? AND noonOrderId = ? AND status = 'created' ORDER BY id DESC LIMIT 1`,
      [ctx.shopId, row.id],
    );
    if (!live[0] || !row.warehouseCode)
      throw new NotFoundException('There is no shipment to cancel');
    try {
      await this.api.cancelShipment(
        s,
        row.warehouseCode,
        live[0].integrationShipmentNr as string,
      );
    } catch (e) {
      await this.connections.recordFailure(ctx.shopId, e);
      throw new ConflictException(
        `noon did not cancel the shipment: ${e instanceof NoonApiError ? e.message : 'failed'}`,
      );
    }
    await this.db.execute(
      `UPDATE noonshipment SET status = 'cancelled', updatedAt = ? WHERE id = ?`,
      [new Date(), Number(live[0].id)],
    );
    await this.audit.logCtx(ctx, {
      action: 'noon.shipment_cancelled',
      entityType: 'order',
      entityId: orderId,
      after: { integrationShipmentNr: live[0].integrationShipmentNr as string },
    });
    return this.orderPanel(ctx, orderId);
  }

  // The invoice PDF the merchant uploads (noon accepts PDF only, at most 5 MiB).
  // TODO-CONFIRM: Requital's own invoice is HTML (print to PDF), so the merchant
  // uploads the PDF they saved.
  async uploadInvoice(
    ctx: TenantContext,
    orderId: number,
    dto: { pdfBase64: string; invoiceNr: string; issuedAt: string },
  ) {
    const row = await this.noonOrderFor(ctx, orderId, true);
    const s = await this.connections.session(ctx.shopId);
    if (!s)
      throw new ConflictException(
        'noon is not connected, or is paused. Check Integrations > noon.',
      );
    const b64 = String(dto.pdfBase64 ?? '').replace(
      /^data:application\/pdf;base64,/,
      '',
    );
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64))
      throw new BadRequestException('Upload a PDF file');
    const bytes = Buffer.from(b64, 'base64');
    if (
      bytes.length === 0 ||
      bytes.subarray(0, 5).toString('latin1') !== '%PDF-'
    ) {
      throw new BadRequestException('Upload a PDF file');
    }
    if (bytes.length > 5 * 1024 * 1024)
      throw new BadRequestException('The PDF must be 5 MB or smaller');
    if (!/^[A-Za-z0-9/_-]{1,64}$/.test(dto.invoiceNr ?? ''))
      throw new BadRequestException('Enter the invoice number');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.issuedAt ?? ''))
      throw new BadRequestException('Enter the invoice date');
    const idempotencyKey = createHash('sha256')
      .update(`${row.orderNr}:${dto.invoiceNr}:${bytes.length}`)
      .digest('hex')
      .slice(0, 64);
    try {
      await this.api.uploadOrderInvoice(s, {
        fbpi_order_nr: row.orderNr,
        invoice: bytes.toString('base64'),
        invoice_nr: dto.invoiceNr,
        issued_at: dto.issuedAt,
        idempotency_key: idempotencyKey,
      });
    } catch (e) {
      await this.connections.recordFailure(ctx.shopId, e);
      throw new ConflictException(
        `noon did not accept the invoice: ${e instanceof NoonApiError ? e.message : 'failed'}`,
      );
    }
    await this.db.execute(
      `UPDATE noonshipment SET invoiceNr = ?, invoiceUploadedAt = ?, updatedAt = ? WHERE shopId = ? AND noonOrderId = ? AND status = 'created'`,
      [dto.invoiceNr, new Date(), new Date(), ctx.shopId, row.id],
    );
    await this.audit.logCtx(ctx, {
      action: 'noon.invoice_uploaded',
      entityType: 'order',
      entityId: orderId,
      after: { invoiceNr: dto.invoiceNr },
    });
    return this.orderPanel(ctx, orderId);
  }

  async recentOrders(ctx: TenantContext) {
    await this.connections.assertAvailable(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT n.orderNr, n.orderId, n.state, n.lastError, n.estimatedShipBy, n.createdAt, o.shopOrderNumber, o.status AS orderStatus
         FROM noonorder n LEFT JOIN \`order\` o ON o.id = n.orderId AND o.shopId = n.shopId
        WHERE n.shopId = ? ORDER BY n.id DESC LIMIT 50`,
      [ctx.shopId],
    );
    return rows.map((r) => ({
      orderNr: r.orderNr as string,
      orderId: (r.orderId as number | null) ?? null,
      shopOrderNumber: (r.shopOrderNumber as number | null) ?? null,
      orderStatus: (r.orderStatus as string | null) ?? null,
      state: r.state as string,
      lastError: (r.lastError as string | null) ?? null,
      estimatedShipBy: (r.estimatedShipBy as Date | null) ?? null,
      createdAt: r.createdAt as Date,
    }));
  }

  async retryImport(ctx: TenantContext, orderNr: string) {
    await this.connections.assertAvailable(ctx.shopId);
    if (!ORDER_NR_RE.test(orderNr))
      throw new BadRequestException('Unknown noon order');
    const res = await this.db.execute(
      `UPDATE noonorder SET state = 'received', attempts = 0, updatedAt = ? WHERE shopId = ? AND orderNr = ? AND state IN ('failed', 'ignored')`,
      [new Date(), ctx.shopId, orderNr],
    );
    if (res.affectedRows === 0)
      throw new NotFoundException('Nothing to retry for that order');
    logger.info('noon order import retried', { shopId: ctx.shopId });
    return { ok: true };
  }
}
