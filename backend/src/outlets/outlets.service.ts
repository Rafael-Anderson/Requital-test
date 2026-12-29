import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import type { OutletRow } from '../db/types';
import { CreateOutletDto } from './dto/create-outlet.dto';
import { UpdateOutletDto } from './dto/update-outlet.dto';
import { UpdateOutletStatusDto } from './dto/update-outlet-status.dto';
import { computeIsOpen } from './outlet-status';
import { geocodeAddress, reverseGeocodeAddress } from '../common/nominatim';
import { isOutletPinned } from '../common/outlet-scope';
import type { TenantContext } from '../common/tenant-context';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { RegionsService, attachRegion } from '../regions/regions.service';
import { normalizePhoneToE164 } from '../common/phone';
import { deleteMetafieldValues } from '../metafields/metafield-cleanup';

@Injectable()
export class OutletsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRolesService: BranchRolesService,
    private readonly regionsService: RegionsService,
  ) {}

  // Admin sees every outlet in the shop (for the switcher / management
  // page). A branch user only ever sees their own outlet — same
  // outlet-override rule as everywhere else, applied here so a branch
  // account can't enumerate its siblings even read-only. The permission
  // check only applies to the branch case: an admin listing every outlet
  // is inherently an aggregate view (no single outlet in play), same
  // aggregate-ignores-overrides reasoning as Dashboard.
  async findAll(ctx: TenantContext) {
    if (isOutletPinned(ctx)) {
      await this.branchRolesService.assertPermission(
        ctx,
        ctx.outletId!,
        'outlets.view_own',
      );
    }
    const conditions = ['shopId = ?'];
    const params: (string | number)[] = [ctx.shopId];
    if (isOutletPinned(ctx)) {
      conditions.push('id = ?');
      params.push(ctx.outletId!);
    }
    const [outlets, shopRows] = await Promise.all([
      this.db.query<(OutletRow & RowDataPacket)[]>(
        `SELECT * FROM outlet WHERE ${conditions.join(' AND ')} ORDER BY id ASC`,
        params,
      ),
      this.db.query<RowDataPacket[]>(`SELECT timezone FROM shop WHERE id = ?`, [
        ctx.shopId,
      ]),
    ]);
    const timezone = shopRows[0].timezone as string;
    return (await attachRegion(this.db, outlets)).map((o) =>
      this.withComputedStatus(o, timezone),
    );
  }

  async findOne(ctx: TenantContext, id: number) {
    // A branch user asking for any id other than their own outlet must get
    // a 404, not a substitution — writing this as a plain `id` key in the
    // where object below and then spreading `{ id: ctx.outletId }` after it
    // would silently overwrite the requested id with the caller's own
    // (object spread, last key wins), turning "not found" into "here's your
    // own outlet instead." Checked explicitly up front instead.
    if (isOutletPinned(ctx) && id !== ctx.outletId) {
      throw new NotFoundException(`Outlet ${id} not found`);
    }
    // Always checked (never skipped) — unlike findAll, this is always a
    // single concrete outlet, whether the caller is admin or branch.
    await this.branchRolesService.assertPermission(ctx, id, 'outlets.view_own');
    const [outletRows, shopRows] = await Promise.all([
      this.db.query<(OutletRow & RowDataPacket)[]>(
        `SELECT * FROM outlet WHERE id = ? AND shopId = ?`,
        [id, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(`SELECT timezone FROM shop WHERE id = ?`, [
        ctx.shopId,
      ]),
    ]);
    const outlet = outletRows[0];
    if (!outlet) {
      throw new NotFoundException(`Outlet ${id} not found`);
    }
    const [withRegion] = await attachRegion(this.db, [outlet]);
    return this.withComputedStatus(withRegion, shopRows[0].timezone as string);
  }

  // Local numbers are read in the dial code of the shop's own country; a
  // shop with no countryCode keeps the legacy +971 (common/phone.ts). Same
  // as the old DTO transform otherwise: an unparseable value is stored as
  // typed, never rejected.
  private async normalizePhones(
    shopId: number,
    dto: { phone?: string; whatsapp?: string },
  ): Promise<{ phone?: string; whatsapp?: string }> {
    if (dto.phone === undefined && dto.whatsapp === undefined) return {};
    const rows = await this.db.query<
      ({ countryCode: string | null } & RowDataPacket)[]
    >(`SELECT countryCode FROM shop WHERE id = ?`, [shopId]);
    const cc = rows[0]?.countryCode ?? null;
    const norm = (v?: string) =>
      typeof v === 'string' ? (normalizePhoneToE164(v, cc) ?? v) : v;
    return { phone: norm(dto.phone), whatsapp: norm(dto.whatsapp) };
  }

  async create(ctx: TenantContext, dto: CreateOutletDto) {
    await this.validateDelivery(
      null,
      dto.deliveryEnabled ?? false,
      dto.deliveryRadiusKm,
      dto.latitude,
      dto.longitude,
    );
    // Optional for an outlet: a real region of the shop's own country.
    const region = await this.regionsService.resolveForShop(ctx.shopId, dto, {
      required: false,
    });
    const closedOverride = dto.closedOverride ?? false;
    const phones = await this.normalizePhones(ctx.shopId, dto);
    const result = await this.db.execute(
      `INSERT INTO outlet (
        shopId, name, nameAr, email, whatsapp, active, regionId, area, phone,
        latitude, longitude, businessHours, closedOverride, closedOverrideSetAt,
        pickupEnabled, deliveryEnabled, deliveryRadiusKm
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ctx.shopId,
        dto.name,
        dto.nameAr ?? null,
        dto.email ?? null,
        phones.whatsapp ?? null,
        dto.active ?? true,
        region.regionId,
        dto.area ?? null,
        phones.phone ?? null,
        dto.latitude ?? null,
        dto.longitude ?? null,
        dto.businessHours ? JSON.stringify(dto.businessHours) : null,
        closedOverride,
        // Stamped here, not accepted from the client — see outlet-status.ts
        // for how this drives the next-day auto-expiry.
        closedOverride ? new Date() : null,
        dto.pickupEnabled ?? false,
        dto.deliveryEnabled ?? false,
        dto.deliveryRadiusKm ?? null,
      ],
    );
    const rows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ?`,
      [result.insertId],
    );
    return (await attachRegion(this.db, [rows[0]]))[0];
  }

  async update(ctx: TenantContext, id: number, dto: UpdateOutletDto) {
    const current = await this.assertBelongsToShop(ctx, id);

    await this.validateDelivery(
      id,
      dto.deliveryEnabled ?? current.deliveryEnabled,
      dto.deliveryRadiusKm !== undefined
        ? dto.deliveryRadiusKm
        : current.deliveryRadiusKm,
      dto.latitude !== undefined ? dto.latitude : current.latitude,
      dto.longitude !== undefined ? dto.longitude : current.longitude,
    );

    // Only re-resolved when the caller changes the region.
    const region =
      dto.regionId != null
        ? await this.regionsService.resolveForShop(ctx.shopId, dto, {
            required: true,
          })
        : undefined;

    const phones = await this.normalizePhones(ctx.shopId, dto);
    const set = buildSetClause({
      name: dto.name,
      nameAr: dto.nameAr,
      email: dto.email,
      whatsapp: phones.whatsapp,
      active: dto.active,
      regionId: region?.regionId,
      area: dto.area,
      phone: phones.phone,
      latitude: dto.latitude,
      longitude: dto.longitude,
      businessHours:
        dto.businessHours !== undefined
          ? JSON.stringify(dto.businessHours)
          : undefined,
      closedOverride: dto.closedOverride,
      // Re-stamped every time this request turns the override on (even if
      // it was already on) — flipping it is "today" by definition of the
      // action. Cleared when explicitly turned off. Left untouched (omitted
      // from the SET clause) when this update doesn't mention it.
      ...(dto.closedOverride !== undefined && {
        closedOverrideSetAt: dto.closedOverride ? new Date() : null,
      }),
      pickupEnabled: dto.pickupEnabled,
      deliveryEnabled: dto.deliveryEnabled,
      deliveryRadiusKm: dto.deliveryRadiusKm,
    });
    if (set) {
      await this.db.execute(`UPDATE outlet SET ${set.setClause} WHERE id = ?`, [
        ...set.params,
        id,
      ]);
    }
    const rows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ?`,
      [id],
    );
    return (await attachRegion(this.db, [rows[0]]))[0];
  }

  // Branch Status tab's write path — deliberately narrower than update()
  // above: only the two accepting-orders toggles, reachable by
  // branch/order_manager (not just admin), never touching the rest of the
  // outlet record. A branch user may only flip their OWN outlet — checked
  // explicitly here (id !== ctx.outletId), not via a spread that could
  // silently be overwritten last, per the documented outlets.service.ts
  // gotcha (see "Tenant and outlet isolation" in CLAUDE.md). An admin/
  // order_manager isn't outlet-pinned, so the shop-boundary check in
  // assertBelongsToShop is sufficient for them.
  async updateStatus(
    ctx: TenantContext,
    id: number,
    dto: UpdateOutletStatusDto,
  ) {
    const current = await this.assertBelongsToShop(ctx, id);
    if (isOutletPinned(ctx) && id !== ctx.outletId) {
      throw new NotFoundException(`Outlet ${id} not found`);
    }

    await this.validateDelivery(
      id,
      dto.deliveryEnabled ?? current.deliveryEnabled,
      current.deliveryRadiusKm,
      current.latitude,
      current.longitude,
    );

    const set = buildSetClause({
      pickupEnabled: dto.pickupEnabled,
      deliveryEnabled: dto.deliveryEnabled,
    });
    if (set) {
      await this.db.execute(`UPDATE outlet SET ${set.setClause} WHERE id = ?`, [
        ...set.params,
        id,
      ]);
    }
    const rows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  async remove(ctx: TenantContext, id: number) {
    await this.assertBelongsToShop(ctx, id);

    // A purchase order points at its receiving outlet with a RESTRICT foreign
    // key: refuse here with the same 409 instead of surfacing a raw FK error.
    const [orderRows, userRows, poRows] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM \`order\` WHERE outletId = ?`,
        [id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM user WHERE outletId = ?`,
        [id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM purchaseorder WHERE outletId = ?`,
        [id],
      ),
    ]);
    // A marketplace connection also points at the outlet (RESTRICT): disable and
    // delete it first.
    const connRows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM channelconnection WHERE outletId = ?`,
      [id],
    );
    if (Number(connRows[0].c) > 0) {
      throw new ConflictException(
        'Cannot delete: this outlet has a marketplace connection. Remove it first.',
      );
    }
    // A linked Udora shop sends its orders to this outlet (FK RESTRICT): move it
    // to another outlet or unlink it first.
    const udoraRows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM udorashoplink WHERE outletId = ?`,
      [id],
    );
    if (Number(udoraRows[0].c) > 0) {
      throw new ConflictException(
        'Cannot delete: Udora orders go to this outlet. Choose another outlet for that Udora shop first.',
      );
    }
    const orderCount = Number(orderRows[0].c);
    const userCount = Number(userRows[0].c);
    const poCount = Number(poRows[0].c);
    if (orderCount > 0 || userCount > 0 || poCount > 0) {
      throw new ConflictException(
        `Cannot delete: this outlet has ${orderCount} order${orderCount === 1 ? '' : 's'}, ${userCount} assigned user${userCount === 1 ? '' : 's'} and ${poCount} purchase order${poCount === 1 ? '' : 's'}. Reassign or remove them first.`,
      );
    }

    const [paper] = await this.db.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM supplierbill WHERE outletId = ?) + (SELECT COUNT(*) FROM supplierpayment WHERE outletId = ?)
            + (SELECT COUNT(*) FROM pricerequest WHERE outletId = ?) AS c`,
      [id, id, id],
    );
    if (Number(paper.c) > 0) {
      throw new ConflictException(
        'Cannot delete: supplier bills or price requests belong to this outlet.',
      );
    }

    // outletstock rows cascade on delete — an outlet with no orders/users
    // but existing stock rows is safe to remove outright.
    await this.db.execute(`DELETE FROM outlet WHERE id = ?`, [id]);
    await deleteMetafieldValues(this.db, 'outlet', [id]);
    return { id, deleted: true };
  }

  // This is a manual, merchant-triggered lookup (not autocomplete-as-you-type),
  // so it stays well within Nominatim's free-tier rate limit without needing
  // extra throttling. See common/nominatim.ts for the proxy rationale.
  async geocode(query?: string) {
    return geocodeAddress(query);
  }

  // Pin-drag reverse lookup for MapPicker — same manual-trigger rate-limit
  // reasoning as geocode() above (dragend fires once per drag, not per pixel).
  async reverseGeocode(lat?: number, lon?: number) {
    return reverseGeocodeAddress(lat, lon);
  }

  // Admin-only endpoints (create/update/remove are gated by @Roles('admin')
  // at the controller) still only need the shop boundary, never the branch
  // one — an admin manages every outlet in their own shop.
  private async assertBelongsToShop(ctx: TenantContext, id: number) {
    const rows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Outlet ${id} not found`);
    }
    return rows[0];
  }

  // Delivery needs to know where. Either the outlet's own circle (a radius with its
  // centre) or at least one active delivery area. Checked against the merged (existing +
  // incoming) state, not just whatever this request happens to include.
  private async validateDelivery(
    outletId: number | null,
    deliveryEnabled: boolean,
    deliveryRadiusKm: number | null | undefined,
    latitude: number | null | undefined,
    longitude: number | null | undefined,
  ) {
    if (!deliveryEnabled) return;
    if (deliveryRadiusKm == null || deliveryRadiusKm <= 0) {
      const areas =
        outletId === null
          ? []
          : await this.db.query<RowDataPacket[]>(
              `SELECT id FROM deliveryzone WHERE outletId = ? AND isActive = 1 LIMIT 1`,
              [outletId],
            );
      if (areas.length > 0) return;
      throw new BadRequestException(
        'Add a delivery area first, so we know where you deliver and what it costs',
      );
    }
    if (latitude == null || longitude == null) {
      throw new BadRequestException(
        'Outlet coordinates are required when delivery is enabled',
      );
    }
  }

  private withComputedStatus(outlet: OutletRow, timezone: string) {
    return {
      ...outlet,
      isOpen: computeIsOpen(
        outlet.businessHours,
        outlet.closedOverride,
        outlet.closedOverrideSetAt,
        timezone,
      ),
    };
  }
}
