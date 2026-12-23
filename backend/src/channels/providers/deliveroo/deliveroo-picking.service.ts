import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2';
import { AuditLogService } from '../../../audit-log/audit-log.service';
import type { TenantContext } from '../../../common/tenant-context';
import { DatabaseService } from '../../../database/database.service';
import { ChannelConnectionsService } from '../../channel-connections.service';
import { DeliverooCallError } from './deliveroo-api.client';
import { DeliverooChannelProvider } from './deliveroo-channel.provider';
import { DeliverooRetailService } from './deliveroo-retail.service';

export const SANDBOX_ACTIONS = [
  'active_orders',
  'order_prep_state',
  'item_prep_state',
  'item_scan',
  'item_amend',
  'more_time',
] as const;
export type SandboxAction = (typeof SANDBOX_ACTIONS)[number];

interface Item {
  id: string;
  name: string;
  quantity: number;
  barcode?: string | null;
}
const itemsOf = (r: RowDataPacket) =>
  (Array.isArray(r.itemsJson) ? r.itemsJson : []) as Item[];

// Picking an order item by item, asking for more time, and the test calls
// Requital staff make for a shop in Deliveroo sandbox mode.
@Injectable()
export class DeliverooPickingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly retail: DeliverooRetailService,
    private readonly provider: DeliverooChannelProvider,
    private readonly connections: ChannelConnectionsService,
    private readonly audit: AuditLogService,
  ) {}

  // --- the merchant's order panel -------------------------------------------

  private async openOrder(ctx: TenantContext, orderId: number) {
    const r = await this.retail.orderRecord(ctx, orderId, true);
    if (r.apiSuite !== 'retail' || r.status !== 'placed')
      throw new ConflictException(
        'This can only be done before the order is accepted',
      );
    return r;
  }

  async setPicked(
    ctx: TenantContext,
    orderId: number,
    itemId: string,
    picked: boolean,
  ) {
    const r = await this.openOrder(ctx, orderId);
    if (!itemsOf(r).some((i) => i.id === itemId))
      throw new BadRequestException('Unknown item');
    const res = await this.provider.setItemPrepState(
      await this.retail.boundFor(r),
      String(r.externalOrderId),
      itemId,
      picked,
    );
    if (!res.ok)
      throw new ConflictException(
        res.message ?? 'Deliveroo did not accept the change',
      );
    // One key at a time, in SQL: two people can pick the same order.
    await this.db.execute(
      `UPDATE deliverooorder
          SET pickedJson = JSON_SET(COALESCE(pickedJson, JSON_OBJECT()), ?, CAST(? AS JSON)), updatedAt = ?
        WHERE id = ? AND shopId = ?`,
      [
        `$."${itemId}"`,
        picked ? 'true' : 'false',
        new Date(),
        Number(r.id),
        ctx.shopId,
      ],
    );
    return { ok: true };
  }

  async moreTime(ctx: TenantContext, orderId: number, minutes: number) {
    const r = await this.openOrder(ctx, orderId);
    if (r.riderFlow !== 'JUST_IN_TIME')
      throw new ConflictException(
        'More time is only possible for orders where the rider comes while you pick',
      );
    await this.askMoreTime(r, minutes);
    await this.audit.logCtx(ctx, {
      action: 'order.deliveroo_more_time',
      entityType: 'order',
      entityId: orderId,
      metadata: { minutes },
    });
    return { ok: true };
  }

  // Deliveroo itself refuses a second request, so no local claim is needed.
  private async askMoreTime(r: RowDataPacket, minutes: number) {
    const res = await this.provider.requestMoreTime(
      await this.retail.boundFor(r),
      String(r.externalOrderId),
      minutes,
    );
    if (!res.ok)
      throw new ConflictException(
        res.message ?? 'Deliveroo did not give more time',
      );
    await this.db.execute(
      `UPDATE deliverooorder SET moreTimeMinutes = ?, updatedAt = ? WHERE id = ?`,
      [minutes, new Date(), Number(r.id)],
    );
  }

  // --- Platform admin: calls merchants never make, for the portal's scenarios -

  private async assertSandbox(shopId: number) {
    if ((await this.retail.envOfShop(shopId)) !== 'sandbox')
      throw new ConflictException(
        'Only for a shop in Deliveroo sandbox mode (deliveroo_sandbox)',
      );
  }

  async sandboxState(shopId: number) {
    if ((await this.retail.envOfShop(shopId)) !== 'sandbox')
      return { available: false as const };
    const connections = await this.db.query<RowDataPacket[]>(
      `SELECT id, externalLocationId FROM channelconnection
        WHERE shopId = ? AND provider = 'deliveroo' AND apiSuite = 'retail' AND enabled = 1 ORDER BY id`,
      [shopId],
    );
    const orders = await this.db.query<RowDataPacket[]>(
      `SELECT id, displayId, externalOrderId, status, riderFlow, itemsJson, lastEventAt
         FROM deliverooorder WHERE shopId = ? AND environment = 'sandbox'
        ORDER BY id DESC LIMIT 10`,
      [shopId],
    );
    return {
      available: true as const,
      connections: connections.map((c) => ({
        id: Number(c.id),
        locationId: (c.externalLocationId as string | null) ?? null,
      })),
      orders: orders.map((o) => ({
        id: Number(o.id),
        displayId: (o.displayId as string | null) ?? null,
        externalOrderId: o.externalOrderId as string,
        status: (o.status as string | null) ?? null,
        justInTime: o.riderFlow === 'JUST_IN_TIME',
        receivedAt: o.lastEventAt as Date,
        items: itemsOf(o).map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          barcode: i.barcode ?? null,
        })),
      })),
    };
  }

  // One call to Deliveroo's sandbox, with its answer in a few plain lines (never
  // a customer's details).
  async runSandbox(
    shopId: number,
    input: {
      action: SandboxAction;
      connectionId?: number;
      orderId?: number;
      itemId?: string;
      barcode?: string;
      minutes?: number;
    },
  ): Promise<{ ok: boolean; message: string; lines: string[] }> {
    await this.assertSandbox(shopId);
    if (input.action === 'active_orders') {
      const conn = await this.connections.findById(input.connectionId ?? 0);
      if (
        !conn ||
        conn.shopId !== shopId ||
        conn.provider !== 'deliveroo' ||
        conn.apiSuite !== 'retail'
      )
        throw new NotFoundException();
      try {
        const open = await this.provider.listOpenOrders(
          this.connections.bind(conn),
        );
        return {
          ok: true,
          message: `Deliveroo has ${open.length} open ${open.length === 1 ? 'order' : 'orders'} at this location.`,
          lines: open.map((o) => {
            const order = (
              o.payload as {
                body: { order: { id: string; display_id?: unknown } };
              }
            ).body.order;
            return `${typeof order.display_id === 'string' ? `#${order.display_id} ` : ''}${order.id}`;
          }),
        };
      } catch (e) {
        return failed(e instanceof DeliverooCallError ? e.message : null);
      }
    }

    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT d.* FROM deliverooorder d
         JOIN channelconnection c ON c.id = d.connectionId AND c.shopId = d.shopId AND c.apiSuite = 'retail'
        WHERE d.id = ? AND d.shopId = ? AND d.environment = 'sandbox'`,
      [input.orderId ?? 0, shopId],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException();
    const ext = String(r.externalOrderId);
    const conn = await this.retail.boundFor(r);

    if (input.action === 'order_prep_state')
      return describe(r, await this.provider.getPrepState(conn, ext));
    if (input.action === 'more_time') {
      try {
        await this.askMoreTime(r, input.minutes ?? 4);
        return {
          ok: true,
          message: `Deliveroo gave ${input.minutes ?? 4} more minutes.`,
          lines: [],
        };
      } catch (e) {
        if (e instanceof ConflictException) return failed(e.message);
        throw e;
      }
    }

    const item = itemsOf(r).find((i) => i.id === input.itemId);
    if (!item) throw new BadRequestException('Choose an item');
    if (input.action === 'item_prep_state')
      return describe(r, await this.provider.getPrepState(conn, ext, item.id));
    if (input.action === 'item_scan') {
      if (!input.barcode) throw new BadRequestException('Enter a barcode');
      const res = await this.provider.setItemPrepState(
        conn,
        ext,
        item.id,
        true,
        input.barcode,
      );
      return res.ok
        ? {
            ok: true,
            message: `${item.name} was sent as scanned.`,
            lines: [],
          }
        : failed(res.message);
    }
    const res = await this.provider.reduceByAmendment(
      conn,
      ext,
      item.id,
      item.quantity,
    );
    const no = await this.retail.settleChange(
      r,
      [
        {
          id: item.id,
          quantity: item.quantity,
          leaves: item.quantity === 1,
        },
      ],
      res,
      { userId: null, label: 'Requital (sandbox test)' },
    );
    if (no) return failed(no);
    return {
      ok: true,
      message: `${item.name}: ${item.quantity} changed to ${item.quantity - 1}.`,
      lines: [],
    };
  }
}

function failed(message: string | null | undefined) {
  return { ok: false, message: message ?? 'Deliveroo call failed', lines: [] };
}

function describe(
  r: RowDataPacket,
  res: Awaited<ReturnType<DeliverooChannelProvider['getPrepState']>>,
) {
  if (!res.ok) return failed(res.message);
  const names = new Map(itemsOf(r).map((i) => [i.id, i.name]));
  const lines = (res.items ?? []).map((i) =>
    [
      names.get(i.itemId) ?? i.itemId,
      `${i.fulfilled ?? '?'} of ${i.original ?? '?'} picked`,
      i.state,
      i.method,
      i.amendment,
    ]
      .filter(Boolean)
      .join(', '),
  );
  return {
    ok: true,
    message: `Deliveroo returned ${lines.length} ${lines.length === 1 ? 'item' : 'items'}.`,
    lines,
  };
}
