import { diagnoseUdoraError } from './udora-diagnostics';
import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { minorToDecimal } from '../drivers/cash';
import { ChannelParseError } from '../channels/channel.types';
import type { UdorashoplinkRow } from '../db/types';
import {
  UdoraApiClient,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import {
  linkDisplayName,
  UdoraConnectionsService,
  UdoraPausedError,
} from './udora-connections.service';
import {
  deliveryWindow,
  isUdoraCancelledStatus,
  mirroredRequitalStatus,
  parseUdoraOrder,
  udoraStatusLabel,
  udoraTimeUnit,
  UDORA_DELIVERY_TYPE_LABELS,
  UDORA_TIME_TYPE_LABELS,
} from './udora-order-mapper';
import { maskPhone } from './udora-security';

export const PREVIEW_DAYS = 7;
export const PREVIEW_VIEWS = 3;
const PREVIEW_COOLDOWN_MS = 60_000;

export interface UdoraPreviewOrder {
  id: number;
  status: { code: number | null; label: string };
  // What Requital would do with it today.
  outcome:
    | 'would_import'
    | 'already_imported'
    | 'would_skip_cancelled'
    | 'would_skip_history'
    | 'would_park';
  wouldBeStatus: string | null;
  createdRaw: number | null;
  createdUnit: 'seconds' | 'milliseconds' | null;
  createdAt: string | null;
  deliveryFromRaw: number | null;
  deliveryFromUnit: 'seconds' | 'milliseconds' | null;
  deliveryFrom: string | null;
  deliveryTo: string | null;
  deliveryDate: string | null;
  deliverySlot: string | null;
  deliveryType: string | null;
  timeType: string | null;
  items: {
    name: string;
    externalItemId: string;
    count: number;
    cost: string;
    price: string | null;
    discountPercent: number | null;
    currency: string;
    linkedToProduct: boolean;
  }[];
  total: string | null;
  currency: string | null;
  addressLines: string[];
  postcard: boolean;
  customerPhone: string | null;
  recipientPhone: string | null;
  warnings: string[];
}

export interface UdoraPreview {
  udoraShop: {
    id: number;
    name: string;
    visibleToToken: boolean;
    currency: string | null;
  };
  shopCurrency: string | null;
  shopTimezone: string;
  days: { date: string; listed: number }[];
  listedTotal: number;
  timestampUnits: ('seconds' | 'milliseconds' | 'unknown')[];
  orders: UdoraPreviewOrder[];
  warnings: string[];
  callsMade: number;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

// Part C: the read-only diagnostic. Calls ONLY Udora's read endpoints with the
// stored token (POST /shops, GET /orders/list for each of the last 7 days, GET
// /orders/view for up to 3 orders), through the same call gate as everything
// else (a refused token is not called; 429 waits; the rate budget), and shows
// how each order WOULD map. It imports nothing, writes nothing to any Requital
// order, customer, inbox or job table and calls nothing on Udora that changes
// anything. The only row it writes is the customer-data access log entry the
// caller adds. One Preview per linked shop per minute (in memory).
@Injectable()
export class UdoraPreviewService {
  private readonly lastRun = new Map<number, number>();

  constructor(
    private readonly db: DatabaseService,
    private readonly api: UdoraApiClient,
    private readonly connections: UdoraConnectionsService,
  ) {}

  async linkFor(shopId: number, linkId: number): Promise<UdorashoplinkRow> {
    return this.connections.ownLink(shopId, linkId);
  }

  async preview(shopId: number, linkId: number): Promise<UdoraPreview> {
    const link = await this.connections.ownLink(shopId, linkId);
    const last = this.lastRun.get(link.id) ?? 0;
    if (Date.now() - last < PREVIEW_COOLDOWN_MS) {
      throw new HttpException(
        {
          statusCode: 429,
          message: 'Wait a minute before running Preview again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.lastRun.set(link.id, Date.now());
    const shopRows = await this.db.query<RowDataPacket[]>(
      `SELECT timezone, currency FROM shop WHERE id = ?`,
      [shopId],
    );
    const tz = (shopRows[0]?.timezone as string | null) || 'Asia/Dubai';
    const shopCurrency = (shopRows[0]?.currency as string | null) ?? null;
    let calls = 0;
    const call = <T>(method: string, fn: (t: string) => Promise<T>) => {
      calls += 1;
      return this.connections.call(link.udoraConnectionId, method, fn, {
        alert: false,
      });
    };
    try {
      const shops = await call('shops', (t) => this.api.shops(t));
      const visible = shops.find((s) => s.shopId === link.udoraShopId);
      const days: { date: string; listed: number }[] = [];
      const listed: Record<string, unknown>[] = [];
      for (let i = 0; i < PREVIEW_DAYS; i++) {
        const date = new Date(Date.now() - i * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const r = await call('orders/list', (t) =>
          this.api.listOrders(t, link.udoraShopId, {
            createdDate: date,
            page: 0,
            limit: 20,
          }),
        );
        days.push({ date, listed: r.total || r.items.length });
        for (const it of r.items) {
          if (it && typeof it === 'object')
            listed.push(it as Record<string, unknown>);
        }
      }
      const units = new Set<'seconds' | 'milliseconds' | 'unknown'>();
      for (const it of listed)
        units.add(udoraTimeUnit(it.createdDate) ?? 'unknown');
      const ids = listed
        .map((it) => it.id)
        .filter((x): x is number => typeof x === 'number' && x > 0)
        .sort((a, b) => b - a)
        .slice(0, PREVIEW_VIEWS);
      const orders: UdoraPreviewOrder[] = [];
      for (const id of ids) {
        const raw = await call('orders/view', (t) =>
          this.api.viewOrder(t, link.udoraShopId, id),
        );
        orders.push(
          await this.describe(shopId, link, raw, id, tz, shopCurrency),
        );
      }
      const warnings: string[] = [];
      if (!visible)
        warnings.push('The saved token does not see this Udora shop any more.');
      if (units.has('unknown'))
        warnings.push(
          'Some Udora dates could not be read as a date (neither seconds nor milliseconds).',
        );
      if (units.size > 1)
        warnings.push('Udora dates came in more than one unit.');
      if (listed.length === 0)
        warnings.push(
          `Udora listed no orders for the last ${PREVIEW_DAYS} days.`,
        );
      return {
        udoraShop: {
          id: link.udoraShopId,
          name: linkDisplayName(link),
          visibleToToken: !!visible,
          currency: visible?.currency ?? link.currency,
        },
        shopCurrency,
        shopTimezone: tz,
        days,
        listedTotal: days.reduce((a, d) => a + d.listed, 0),
        timestampUnits: [...units],
        orders,
        warnings,
        callsMade: calls,
      };
    } catch (e) {
      if (e instanceof UdoraPausedError || e instanceof UdoraUnauthorizedError)
        throw new BadRequestException(
          'Udora refused the saved API token. Replace it, then run Preview again.',
        );
      if (e instanceof UdoraThrottledError)
        throw new BadGatewayException(
          'Udora is limiting requests right now. Try again in a minute.',
        );
      if (e instanceof NotFoundException) throw e;
      throw new BadGatewayException(diagnoseUdoraError(e).message);
    }
  }

  private async describe(
    shopId: number,
    link: UdorashoplinkRow,
    raw: unknown,
    id: number,
    tz: string,
    shopCurrency: string | null,
  ): Promise<UdoraPreviewOrder> {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
      string,
      unknown
    >;
    const status = typeof o.status === 'number' ? o.status : null;
    const warnings: string[] = [];
    const base: UdoraPreviewOrder = {
      id,
      status: { code: status, label: udoraStatusLabel(status) },
      outcome: 'would_park',
      wouldBeStatus: null,
      createdRaw: typeof o.createdDate === 'number' ? o.createdDate : null,
      createdUnit: udoraTimeUnit(o.createdDate),
      createdAt: null,
      deliveryFromRaw:
        typeof o.deliveryDateFrom === 'number' ? o.deliveryDateFrom : null,
      deliveryFromUnit: udoraTimeUnit(o.deliveryDateFrom),
      deliveryFrom: null,
      deliveryTo: null,
      deliveryDate: null,
      deliverySlot: null,
      deliveryType:
        typeof o.deliveryType === 'number'
          ? (UDORA_DELIVERY_TYPE_LABELS[o.deliveryType] ??
            `Type ${o.deliveryType}`)
          : null,
      timeType:
        typeof o.deliveryTimeType === 'number'
          ? (UDORA_TIME_TYPE_LABELS[o.deliveryTimeType] ?? null)
          : null,
      items: [],
      total: null,
      currency: null,
      addressLines: [],
      postcard: typeof o.message === 'string' && o.message.trim().length > 0,
      customerPhone: null,
      recipientPhone: null,
      warnings,
    };
    let d: ReturnType<typeof parseUdoraOrder>;
    try {
      d = parseUdoraOrder(raw, link.currency);
    } catch (e) {
      warnings.push(
        e instanceof ChannelParseError
          ? `Would not import: ${e.message}`
          : 'Would not import: the order could not be read',
      );
      return base;
    }
    const known = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM udoraorderinfo WHERE shopId = ? AND udoraOrderId = ? LIMIT 1`,
      [shopId, d.id],
    );
    const ids = [...new Set(d.lines.map((l) => l.externalItemId))];
    const maps = await this.db.query<RowDataPacket[]>(
      `SELECT externalItemId FROM channelitemmapping WHERE shopId = ? AND provider = 'udora'
          AND externalItemId IN (${ids.map(() => '?').join(', ')})`,
      [shopId, ...ids],
    );
    const mapped = new Set(maps.map((m) => m.externalItemId as string));
    const win = deliveryWindow(d, tz);
    let outcome: UdoraPreviewOrder['outcome'] = 'would_import';
    if (known.length > 0) outcome = 'already_imported';
    else if (isUdoraCancelledStatus(d.status)) outcome = 'would_skip_cancelled';
    else if (
      d.status === 3 &&
      (!d.createdAt ||
        (link.importFrom && d.createdAt < new Date(link.importFrom)))
    )
      outcome = 'would_skip_history';
    else if (shopCurrency && d.currency !== shopCurrency) {
      outcome = 'would_park';
      warnings.push(
        `The order is in ${d.currency} but the shop sells in ${shopCurrency}: it would be parked, never converted.`,
      );
    }
    if (d.deliveryFrom && d.createdAt && d.deliveryFrom < d.createdAt) {
      warnings.push('The delivery time is earlier than the order time.');
    }
    if (
      !d.user.phone &&
      !isUdoraCancelledStatus(d.status) &&
      d.status !== 1 &&
      d.status !== 3
    ) {
      warnings.push(
        'Udora sent no customer phone for an order in this status.',
      );
    }
    const unmapped = d.lines.filter(
      (l) => !mapped.has(l.externalItemId),
    ).length;
    if (unmapped > 0)
      warnings.push(
        `${unmapped} item(s) are not linked to a Requital product yet (they would wait in Unmapped items).`,
      );
    const mirrored = mirroredRequitalStatus(d.status);
    return {
      ...base,
      outcome,
      wouldBeStatus:
        mirrored === null ? (d.status === 1 ? 'pending' : null) : mirrored,
      createdAt: iso(d.createdAt),
      deliveryFrom: iso(d.deliveryFrom),
      deliveryTo: iso(d.deliveryTo),
      deliveryDate: win.date,
      deliverySlot: win.slot,
      items: d.lines.map((l) => ({
        name: l.name,
        externalItemId: l.externalItemId,
        count: l.quantity,
        cost: minorToDecimal(l.costMinor, d.currency),
        price:
          l.priceMinor === null
            ? null
            : minorToDecimal(l.priceMinor, d.currency),
        discountPercent: l.discountPercent,
        currency: d.currency,
        linkedToProduct: mapped.has(l.externalItemId),
      })),
      total: minorToDecimal(d.totalMinor, d.currency),
      currency: d.currency,
      addressLines: d.addressLines,
      postcard: !!d.postcard,
      customerPhone: maskPhone(d.user.phone),
      recipientPhone: maskPhone(d.recipient.phone),
      warnings,
    };
  }
}
