import { contactFor } from '../common/order-receiver';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { assertPaidOnline } from '../orders/unpaid-online';
import { OutletsService } from '../outlets/outlets.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { ExternalDeliveriesService } from '../external-deliveries/external-deliveries.service';
import { SliderSettingsService } from './slider-settings.service';
import { SliderDeliveryProvider } from './slider/slider-delivery.provider';
import { geocodeCandidates } from '../common/nominatim';
import { createLogger } from '../common/logging/logger';
import {
  buildDropoffQueries,
  confidentMatch,
  resolveDropoffByTiers,
} from './slider/dropoff-geocode';
import { AuditLogService } from '../audit-log/audit-log.service';
import { isUsablePin } from '../common/geo';
import { normalizePhoneToE164 } from '../common/phone';
import { roundMoney } from '../common/currency-minor-units';
import { amountDueDecimal } from '../common/amount-due';
import type { TenantContext } from '../common/tenant-context';
import type { CreateSliderDeliveryDto } from './dto/create-slider-delivery.dto';
import { DeliveryProviderNotConfiguredException } from './slider-not-configured.exception';
import {
  cleanReportedStatus,
  mapSliderStatus,
} from './slider/slider-status-map';
import { SliderPollService } from './slider-poll.service';
import {
  assertPaymentOnDeliveryWithinCap,
  assertShopCountryIsUae,
  assertScheduleAtOk,
  assertVehicleDistanceOk,
  isWithinUae,
} from './slider/slider-caps';

const logger = createLogger('SliderDropoff');

// The stable reason the admin reads to open the map pin picker.
export const DROPOFF_NOT_FOUND_CODE = 'dropoff_location_not_found';
export const DROPOFF_NOT_FOUND_MESSAGE =
  "We couldn't find this address on the map";

// Only UAE places are looked up for a Slider dropoff (Slider is UAE-only).
const lookupUae = (query: string) =>
  geocodeCandidates(query, { countryCodes: 'ae', limit: 5 });

@Injectable()
export class SliderDeliveryService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly outletsService: OutletsService,
    private readonly branchRolesService: BranchRolesService,
    private readonly externalDeliveriesService: ExternalDeliveriesService,
    private readonly sliderSettingsService: SliderSettingsService,
    private readonly sliderProvider: SliderDeliveryProvider,
    private readonly sliderPoll: SliderPollService,
    private readonly auditLog: AuditLogService,
  ) {}

  // Text search for the map pin picker ("try another text"): UAE places only,
  // at most 5, each a point the merchant can then confirm on the map.
  async searchDropoff(ctx: TenantContext, orderId: number, query: string) {
    await this.ordersService.findOne(ctx, orderId);
    const q = (query ?? '').trim().slice(0, 200);
    if (!q) throw new BadRequestException('Type an address or area to search');
    const results = await lookupUae(q);
    return results
      .filter((r) => confidentMatch([r]) !== null)
      .slice(0, 5)
      .map((r) => ({
        latitude: r.latitude,
        longitude: r.longitude,
        displayName: r.displayName,
      }));
  }

  // The merchant placed the dropoff on a map: saved on the order (shop-scoped,
  // same columns as the shopper's checkout pin) and the address counts as
  // verified. Every later quote and dispatch uses this point, no text search.
  async saveDropoffPin(
    ctx: TenantContext,
    orderId: number,
    latitude: number,
    longitude: number,
  ) {
    const order = await this.ordersService.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    if (!isUsablePin(latitude, longitude)) {
      throw new BadRequestException('Choose a point on the map');
    }
    const res = await this.db.execute(
      `UPDATE \`order\` SET dropoffLatitude = ?, dropoffLongitude = ?, addressUnverified = 0
        WHERE id = ? AND shopId = ?`,
      [latitude, longitude, order.id, ctx.shopId],
    );
    if (res.affectedRows !== 1) throw new NotFoundException('Order not found');
    await this.auditLog.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'order.dropoff_pin_set',
        entityType: 'order',
        entityId: order.id,
        // No coordinates: the customer's location is personal data.
        metadata: { wasUnverified: !!order.addressUnverified },
      },
    );
    return { saved: true, addressUnverified: false };
  }

  async getQuote(ctx: TenantContext, orderId: number) {
    const order = await this.ordersService.findOne(ctx, orderId);
    await this.assertShopIsUae(ctx.shopId);
    const credentials = await this.sliderSettingsService.resolveCredentials(
      ctx.shopId,
    );
    if (!credentials) {
      throw new DeliveryProviderNotConfiguredException('Slider');
    }
    const { pickup, delivery } = await this.resolvePoints(ctx, order);
    return this.sliderProvider.getQuote({ pickup, delivery, credentials });
  }

  async dispatch(
    ctx: TenantContext,
    orderId: number,
    dto: CreateSliderDeliveryDto,
  ) {
    const order = await this.ordersService.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    await assertPaidOnline(
      (sql, params) => this.db.query(sql, params),
      ctx.shopId,
      [orderId],
    );
    await this.assertShopIsUae(ctx.shopId);
    // Checked BEFORE calling Slider: a 409 after the call would leave a live
    // Slider delivery with nothing in Requital pointing at it. Only a Slider
    // delivery that failed (cancelled, or returned by the rider) may be
    // replaced by a new one.
    const existing =
      await this.externalDeliveriesService.findByOrderIdOrNull(orderId);
    if (
      existing &&
      !(
        existing.provider === 'slider' &&
        ['cancelled', 'return_trip_started'].includes(existing.status)
      )
    ) {
      throw new ConflictException(
        'This order already has an external delivery logged',
      );
    }
    const credentials = await this.sliderSettingsService.resolveCredentials(
      ctx.shopId,
    );
    if (!credentials) {
      throw new DeliveryProviderNotConfiguredException('Slider');
    }
    const { outlet, pickup, delivery } = await this.resolvePoints(ctx, order);

    // Slider is UAE-only, so both numbers are read as UAE numbers and sent
    // as E.164. The customer phone is stored raw at checkout ("0501234567");
    // outlet phones were normalised on write but legacy rows may not be.
    const pickupPhone = outlet.phone ?? outlet.whatsapp ?? '';
    if (!pickupPhone.trim()) {
      throw new BadRequestException(
        'This outlet has no phone number. Add one in Outlet settings before dispatching a Slider delivery',
      );
    }

    // Re-quote to get a real distance for the bike-cap check — trusting a
    // client-supplied distance here would be a spoof vector, and the fare
    // endpoint is a cheap read, so paying for one extra call is worth it.
    const quote = await this.sliderProvider.getQuote({
      pickup,
      delivery,
      credentials,
    });
    assertVehicleDistanceOk(dto.vehicleType, quote.distanceKm);
    // What is still to pay at the door: a gift card or store credit already took its part.
    const due = Number(amountDueDecimal(order));
    assertPaymentOnDeliveryWithinCap(
      order.paymentMethod,
      due,
      order.currency as string,
    );
    assertScheduleAtOk(dto.scheduleAt);

    // COD amount: what is still due on the order, in AED (assertPaymentOnDeliveryWithinCap
    // above refuses any other currency), rounded once to the currency's minor
    // unit so the JSON number is the exact 2dp figure the customer pays, not a
    // 30-scale DECIMAL's nearest double.
    const codAmount = roundMoney(due, 'AED');
    const paymentOnDelivery =
      codAmount <= 0
        ? undefined
        : order.paymentMethod === 'cash_on_delivery'
          ? ({ type: 'cash', amount: codAmount } as const)
          : order.paymentMethod === 'card_on_delivery'
            ? ({ type: 'card', amount: codAmount } as const)
            : undefined;

    const created = await this.sliderProvider.createDelivery({
      // Slider validates order_id as a STRING (a numeric id was answered
      // with 422 "The order id field must be a string"). It is still the
      // REAL id: the webhook echoes it back and the controller does
      // Number(body.order_id) to resolve the order.
      orderId: String(order.id),
      // Display only - Slider's webhook resolves our order by `order_id`
      // (the real id, sent alongside this), never by display_order_id, so this
      // can safely carry the merchant-facing number. Verified in
      // slider-webhook.controller.ts, which reads body.order_id.
      displayOrderId: `#${order.shopOrderNumber}`,
      vehicleType: dto.vehicleType,
      scheduleAt: dto.scheduleAt ?? null,
      driverTip: dto.driverTip,
      pickup: {
        address: [
          outlet.name,
          outlet.area,
          await this.regionName(outlet.regionId),
        ]
          .filter(Boolean)
          .join(', '),
        latitude: pickup.latitude,
        longitude: pickup.longitude,
        contactNumber: normalizePhoneToE164(pickupPhone, 'AE') ?? pickupPhone,
      },
      dropoff: {
        address: order.customerAddress,
        latitude: delivery.latitude,
        longitude: delivery.longitude,
        // Who the courier calls at the door: the receiver when the order has one,
        // else the customer.
        contactNumber:
          normalizePhoneToE164(contactFor(order).phone, 'AE') ??
          contactFor(order).phone,
      },
      paymentOnDelivery,
      credentials,
    });

    // Duplicate-key -> ConflictException happens here for free (see
    // ExternalDeliveriesService.createSliderDelivery) if this order somehow
    // already has a delivery logged — the unique index on orderId is the
    // real guard, not a separate pre-check.
    const createdStatus = mapSliderStatus(created.status);
    await this.externalDeliveriesService.createSliderDelivery(orderId, {
      vehicleType: dto.vehicleType,
      price: created.fee,
      destination: order.customerAddress,
      // Slider documents searching_rider as the initial status; anything it
      // does not document is kept visible (unknownStatus), not guessed.
      status: createdStatus ?? 'searching_rider',
      reportedStatus: cleanReportedStatus(created.status),
      unknownStatus: createdStatus ? null : cleanReportedStatus(created.status),
      sliderOrderNumber: created.orderNumber,
      trackingUrl: created.trackingUrl,
      codType: paymentOnDelivery?.type ?? null,
      codAmount: paymentOnDelivery?.amount ?? null,
      pickup,
      dropoff: delivery,
    });

    return this.ordersService.findOneDetail(ctx, orderId);
  }

  async cancel(ctx: TenantContext, orderId: number) {
    const order = await this.ordersService.findOne(ctx, orderId);
    await this.branchRolesService.assertPermission(
      ctx,
      order.outletId,
      'orders.manage',
    );
    const delivery =
      await this.externalDeliveriesService.findByOrderIdOrNull(orderId);
    if (
      !delivery ||
      delivery.provider !== 'slider' ||
      !delivery.sliderOrderNumber
    ) {
      throw new BadRequestException(
        'No Slider delivery to cancel for this order',
      );
    }
    const credentials = await this.sliderSettingsService.resolveCredentials(
      ctx.shopId,
    );
    if (!credentials) {
      throw new DeliveryProviderNotConfiguredException('Slider');
    }
    // Slider itself is the authority on "only pending deliveries can be
    // cancelled" — its own error (mapped to an HttpException with the real
    // status/message, see SliderDeliveryProvider) surfaces directly rather
    // than us guessing which of our locally-mapped statuses still count as
    // cancellable on Slider's side.
    await this.sliderProvider.cancelDelivery(
      delivery.sliderOrderNumber,
      credentials,
    );
    // Cancelled by staff: recorded as such, and marked as already handled so
    // the failed-delivery alert and the move back to preparing (meant for a
    // cancellation on Slider's side) never fire for it.
    await this.db.execute(
      `UPDATE externaldelivery
          SET status = 'cancelled', statusChangedAt = NOW(3), failedAt = COALESCE(failedAt, NOW(3)),
              failureReason = COALESCE(failureReason, 'Cancelled by staff in Requital'),
              failureAlertedAt = COALESCE(failureAlertedAt, NOW(3)), nextPollAt = NULL
        WHERE id = ? AND provider = 'slider'`,
      [delivery.id],
    );
    return this.ordersService.findOneDetail(ctx, orderId);
  }

  // Everything the admin's Slider tracking popup shows, from what Requital
  // holds (the webhook and the poller keep it current). With refresh, an open
  // delivery is read from Slider first, at most once a minute per delivery.
  async tracking(ctx: TenantContext, orderId: number, refresh: boolean) {
    const order = await this.ordersService.findOne(ctx, orderId);
    const delivery =
      await this.externalDeliveriesService.findByOrderIdOrNull(orderId);
    if (!delivery || delivery.provider !== 'slider') {
      throw new BadRequestException('This order has no Slider delivery');
    }
    let refreshed = false;
    if (refresh) {
      refreshed = await this.sliderPoll.refreshNow(delivery.id, ctx.shopId);
    }
    const d = refreshed
      ? await this.externalDeliveriesService.findByOrderIdOrNull(orderId)
      : delivery;
    if (!d) throw new BadRequestException('This order has no Slider delivery');
    const outlet = await this.outletsService.findOne(ctx, order.outletId);
    const contact = contactFor(order);
    const iso = (v: Date | null | undefined) =>
      v ? new Date(v).toISOString() : null;
    const num = (v: string | number | null | undefined) =>
      v === null || v === undefined ? null : Number(v);
    return {
      orderId: order.id,
      shopOrderNumber: order.shopOrderNumber,
      sliderOrderNumber: d.sliderOrderNumber,
      status: d.status,
      reportedStatus: d.reportedStatus,
      unknownStatus: d.unknownStatus,
      trackingUrl: d.trackingUrl,
      vehicleType: d.vehicleType,
      etaMinutes: d.estimatedDeliveryMinutes,
      stages: {
        dispatchedAt: iso(d.dispatchedAt ?? d.createdAt),
        riderAssignedAt: iso(d.riderAssignedAt),
        pickedUpAt: iso(d.pickedUpAt),
        startedAt: iso(d.inTransitAt),
        reachedAt: iso(d.atDropoffAt),
        completedAt: iso(d.completedAt),
        failedAt: iso(d.failedAt),
      },
      failureReason: d.failureReason,
      deliveredOutcome:
        d.deliveredOutcome === 'applying' ? null : d.deliveredOutcome,
      rider: d.driverName
        ? {
            name: d.driverName,
            phone: d.driverPhone,
            vehicle: d.driverVehicle,
            latitude: num(d.driverLat),
            longitude: num(d.driverLng),
          }
        : null,
      pickup: {
        address: [outlet.name, outlet.area].filter(Boolean).join(', '),
        latitude: num(d.pickupLat) ?? outlet.latitude,
        longitude: num(d.pickupLng) ?? outlet.longitude,
      },
      dropoff: {
        address: order.customerAddress,
        latitude: num(d.dropoffLat),
        longitude: num(d.dropoffLng),
      },
      recipientPhone: contact.phone || null,
      cod: d.codType
        ? {
            type: d.codType,
            amount: d.codAmount === null ? null : String(Number(d.codAmount)),
            currency: 'AED',
            collectedAt: iso(d.codCollectedAt),
          }
        : null,
      statusChangedAt: iso(d.statusChangedAt),
      lastReportAt: iso(d.lastReportAt),
      lastPolledAt: iso(d.lastPolledAt),
      refreshed,
    };
  }

  private async resolvePoints(
    ctx: TenantContext,
    order: Awaited<ReturnType<OrdersService['findOne']>>,
  ) {
    const outlet = await this.outletsService.findOne(ctx, order.outletId);
    if (outlet.latitude === null || outlet.longitude === null) {
      throw new BadRequestException(
        'This outlet has no map location set: set one in Outlet settings before dispatching a Slider delivery',
      );
    }
    // The customer's own map pin (order.dropoffLatitude/Longitude, F1) is the
    // dropoff when the order has a usable one: re-geocoding the typed text can land
    // anywhere. An order with none (admin or draft order, typed address, placed
    // before the column existed) or an unusable one falls back to the geocode.
    // Read here, shop-scoped, because the order response strips the pin.
    const pinRows = await this.db.query<
      ({
        dropoffLatitude: number | null;
        dropoffLongitude: number | null;
      } & RowDataPacket)[]
    >(
      `SELECT dropoffLatitude, dropoffLongitude FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
      [order.id, ctx.shopId],
    );
    const pin = pinRows[0];
    if (
      pin &&
      isUsablePin(pin.dropoffLatitude, pin.dropoffLongitude) &&
      isWithinUae(pin.dropoffLatitude!, pin.dropoffLongitude!)
    ) {
      return {
        outlet,
        pickup: { latitude: outlet.latitude, longitude: outlet.longitude },
        delivery: {
          latitude: pin.dropoffLatitude!,
          longitude: pin.dropoffLongitude!,
        },
      };
    }
    // Manual-trigger geocode (the merchant clicking Calculate or Send),
    // never autocomplete-as-you-type: progressively simpler queries, first
    // single confident match wins (dropoff-geocode.ts). Only the tier is
    // logged, never the address.
    const queries = buildDropoffQueries({
      address: order.customerAddress,
      area: order.area,
      regionName: await this.regionName(order.regionId),
      cityNames: await this.uaeRegionNames(),
    });
    const match = await resolveDropoffByTiers(queries, lookupUae);
    if (!match) {
      logger.info('Slider dropoff not found', {
        shopId: ctx.shopId,
        orderId: order.id,
        tiersTried: queries.length,
      });
      throw new NotFoundException({
        statusCode: 404,
        message: DROPOFF_NOT_FOUND_MESSAGE,
        code: DROPOFF_NOT_FOUND_CODE,
      });
    }
    logger.info('Slider dropoff geocoded', {
      shopId: ctx.shopId,
      orderId: order.id,
      tier: match.tier,
    });
    const deliveryPoint = match.point;
    return {
      outlet,
      pickup: { latitude: outlet.latitude, longitude: outlet.longitude },
      delivery: {
        latitude: deliveryPoint.latitude,
        longitude: deliveryPoint.longitude,
      },
    };
  }

  private async assertShopIsUae(shopId: number): Promise<void> {
    const rows = await this.db.query<
      ({ countryCode: string | null } & RowDataPacket)[]
    >(`SELECT countryCode FROM shop WHERE id = ?`, [shopId]);
    assertShopCountryIsUae(rows[0]?.countryCode ?? null);
  }

  // The emirates' English names (Slider is UAE-only), from the region table.
  private async uaeRegionNames(): Promise<string[]> {
    const rows = await this.db.query<({ nameEn: string } & RowDataPacket)[]>(
      `SELECT nameEn FROM region WHERE countryCode = 'AE'`,
    );
    return rows.map((r) => r.nameEn);
  }

  // The region's English name for the printed address; nothing when the order or
  // outlet has no region.
  private async regionName(regionId: number | null): Promise<string | null> {
    if (regionId == null) return null;
    const rows = await this.db.query<({ nameEn: string } & RowDataPacket)[]>(
      `SELECT nameEn FROM region WHERE id = ?`,
      [regionId],
    );
    return rows[0]?.nameEn ?? null;
  }
}
