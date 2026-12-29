import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import { isDuplicateKeyError } from '../database/mysql-errors';
import type { RowDataPacket } from 'mysql2/promise';
import type { ExternaldeliveryRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { assertPaidOnline } from '../orders/unpaid-online';
import { CreateExternalDeliveryDto } from './dto/create-external-delivery.dto';
import { UpdateExternalDeliveryDto } from './dto/update-external-delivery.dto';

@Injectable()
export class ExternalDeliveriesService {
  constructor(private readonly db: DatabaseService) {}

  async create(
    ctx: TenantContext,
    orderId: number,
    dto: CreateExternalDeliveryDto,
  ) {
    await this.assertOrderBelongsToShop(ctx, orderId);
    await assertPaidOnline(
      (sql, params) => this.db.query(sql, params),
      ctx.shopId,
      [orderId],
    );
    try {
      const result = await this.db.execute(
        `INSERT INTO externaldelivery (orderId, carrier, vehicleType, price, destination, status, currency)
         VALUES (?, ?, ?, ?, ?, ?, (SELECT currency FROM \`order\` WHERE id = ?))`,
        [
          orderId,
          dto.carrier,
          dto.vehicleType ?? null,
          dto.price,
          dto.destination,
          dto.status ?? 'pending',
          orderId, // the currency subselect above
        ],
      );
      return this.findById(result.insertId);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        // One record per order, by design — see the schema comment.
        throw new ConflictException(
          'This order already has an external delivery logged',
        );
      }
      throw error;
    }
  }

  async update(
    ctx: TenantContext,
    orderId: number,
    dto: UpdateExternalDeliveryDto,
  ) {
    await this.assertOrderBelongsToShop(ctx, orderId);
    const existing = await this.findByOrderId(orderId);
    if (!existing) {
      throw new NotFoundException(
        'No external delivery logged for this order yet',
      );
    }
    const set = buildSetClause({
      status: dto.status,
      carrier: dto.carrier,
      vehicleType: dto.vehicleType,
      price: dto.price,
      destination: dto.destination,
    });
    if (set) {
      await this.db.execute(
        `UPDATE externaldelivery SET ${set.setClause} WHERE orderId = ?`,
        [...set.params, orderId],
      );
    }
    return this.findByOrderId(orderId);
  }

  // Public counterpart of the private findByOrderId below — used by
  // SliderDeliveryService to check whether an order already has a delivery
  // logged (manual or Slider) before dispatching a new one, and by the
  // Slider webhook job handler to resolve which row a status update
  // belongs to.
  async findByOrderIdOrNull(orderId: number) {
    return this.findByOrderId(orderId);
  }

  // Slider-specific insert: same table, same one-per-order uniqueness as the
  // manual create() above, plus the provider-tracking columns. An order whose
  // previous Slider delivery FAILED (cancelled, or returned by the rider) may be
  // sent again: that row is reused (one delivery row per order) and every
  // tracking column is reset. Anything else already logged is a 409.
  async createSliderDelivery(
    orderId: number,
    data: {
      vehicleType: string;
      price: number;
      destination: string;
      status: string;
      reportedStatus: string | null;
      unknownStatus: string | null;
      sliderOrderNumber: number;
      trackingUrl: string;
      codType: 'cash' | 'card' | null;
      codAmount: number | null;
      pickup: { latitude: number; longitude: number };
      dropoff: { latitude: number; longitude: number };
    },
  ) {
    const values = [
      data.vehicleType,
      data.price,
      data.destination,
      data.status,
      data.reportedStatus,
      data.unknownStatus,
      data.sliderOrderNumber,
      data.trackingUrl,
      data.codType,
      data.codAmount,
      data.pickup.latitude,
      data.pickup.longitude,
      data.dropoff.latitude,
      data.dropoff.longitude,
    ];
    try {
      const result = await this.db.execute(
        `INSERT INTO externaldelivery
           (orderId, carrier, vehicleType, price, destination, status, reportedStatus, unknownStatus,
            provider, sliderOrderNumber, trackingUrl, codType, codAmount,
            pickupLat, pickupLng, dropoffLat, dropoffLng,
            dispatchedAt, statusChangedAt, nextPollAt, currency)
         VALUES (?, 'Slider', ?, ?, ?, ?, ?, ?, 'slider', ?, ?, ?, ?, ?, ?, ?, ?,
                 NOW(3), NOW(3), NOW(3) + INTERVAL 3 MINUTE,
                 (SELECT currency FROM \`order\` WHERE id = ?))`,
        [orderId, ...values, orderId],
      );
      return this.findById(result.insertId);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
    const reused = await this.db.execute(
      `UPDATE externaldelivery SET
          carrier = 'Slider', vehicleType = ?, price = ?, destination = ?, status = ?,
          reportedStatus = ?, unknownStatus = ?, sliderOrderNumber = ?, trackingUrl = ?,
          codType = ?, codAmount = ?, pickupLat = ?, pickupLng = ?, dropoffLat = ?, dropoffLng = ?,
          driverName = NULL, driverPhone = NULL, driverLat = NULL, driverLng = NULL,
          driverVehicle = NULL, estimatedDeliveryMinutes = NULL,
          dispatchedAt = NOW(3), statusChangedAt = NOW(3), lastReportAt = NULL,
          lastPolledAt = NULL, nextPollAt = NOW(3) + INTERVAL 3 MINUTE, pollFailures = 0,
          riderAssignedAt = NULL, pickedUpAt = NULL, inTransitAt = NULL, atDropoffAt = NULL,
          completedAt = NULL, failedAt = NULL, failureReason = NULL, failureAlertedAt = NULL,
          deliveredOutcome = NULL, deliveredAppliedAt = NULL, codCollectedAt = NULL,
          currency = (SELECT currency FROM \`order\` WHERE id = ?)
        WHERE orderId = ? AND provider = 'slider' AND status IN ('cancelled', 'return_trip_started')`,
      [...values, orderId, orderId],
    );
    if (reused.affectedRows !== 1) {
      throw new ConflictException(
        'This order already has an external delivery logged',
      );
    }
    return this.findByOrderId(orderId);
  }

  private async findById(id: number) {
    const rows = await this.db.query<(ExternaldeliveryRow & RowDataPacket)[]>(
      `SELECT * FROM externaldelivery WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  private async findByOrderId(orderId: number) {
    const rows = await this.db.query<(ExternaldeliveryRow & RowDataPacket)[]>(
      `SELECT * FROM externaldelivery WHERE orderId = ?`,
      [orderId],
    );
    return rows[0];
  }

  private async assertOrderBelongsToShop(ctx: TenantContext, orderId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
      [orderId, ctx.shopId],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
  }
}
