import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { OrdersService } from '../orders/orders.service';
import { StorageService } from '../storage/storage.service';
import { sniffImageType } from '../storage/image-sniff';
import type { UdoraorderinfoRow } from '../db/types';
import {
  UDORA_DELIVERY_TYPE_LABELS,
  UDORA_TIME_TYPE_LABELS,
  udoraStatusLabel,
} from './udora-order-mapper';
import { UDORA_REFUSE_REASONS } from './udora-security';
import {
  linkDisplayName,
  UdoraConnectionsService,
} from './udora-connections.service';
import {
  queueUdoraWriteback,
  UDORA_WRITEBACK_KINDS,
} from './udora-writeback-queue';
import { UdoraWritebackService } from './udora-writeback.service';

export interface UdoraOrderPanel {
  udoraOrderId: number;
  udoraShopId: number;
  // The linked Udora shop's display name (NULL = the shop is not linked any more).
  udoraShopName: string | null;
  // Write-back OFF (or the shop unlinked): the order is worked in Udora and
  // Requital only follows its status. Nothing is accepted here.
  managedInUdora: boolean;
  status: { code: number | null; label: string };
  deliveryType: { code: number | null; label: string | null };
  timeType: { code: number | null; label: string | null };
  deliveryFrom: Date | null;
  deliveryTo: Date | null;
  courierInfo: string | null;
  recipientNamePending: string | null;
  photoBeforeUrl: string | null;
  photoAfterUrl: string | null;
  cancelledOnUdoraAt: Date | null;
  finishedOnUdoraAt: Date | null;
  writeBackEnabled: boolean;
  refuseReasons: { code: number; label: string }[];
  writebacks: {
    kind: string;
    status: string;
    lastError: string | null;
    syncedAt: Date | null;
    updatedAt: Date;
  }[];
  hasDriverProofPhoto: boolean;
}

// The order-detail side of Udora: what the order panel shows, the photo action
// and the Retry of a failed write-back. Every entry point loads the order through
// OrdersService.findOne first, so outlet scoping and orders.view apply; anything
// that changes something also needs orders.manage at the order's own outlet.
@Injectable()
export class UdoraOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orders: OrdersService,
    private readonly branchRoles: BranchRolesService,
    private readonly connections: UdoraConnectionsService,
    private readonly storage: StorageService,
    private readonly writeback: UdoraWritebackService,
  ) {}

  private async info(
    ctx: TenantContext,
    orderId: number,
  ): Promise<{ info: UdoraorderinfoRow; outletId: number }> {
    const order = (await this.orders.findOne(ctx, orderId)) as {
      outletId: number;
    };
    const rows = await this.db.query<(UdoraorderinfoRow & RowDataPacket)[]>(
      `SELECT * FROM udoraorderinfo WHERE orderId = ? AND shopId = ?`,
      [orderId, ctx.shopId],
    );
    if (!rows[0])
      throw new NotFoundException('This order did not come from Udora');
    return { info: rows[0], outletId: order.outletId };
  }

  private async driverProofKey(
    shopId: number,
    orderId: number,
  ): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT proofPhotoKey FROM deliveryrunstop
        WHERE shopId = ? AND orderId = ? AND proofPhotoKey IS NOT NULL
        ORDER BY id DESC LIMIT 1`,
      [shopId, orderId],
    );
    return (rows[0]?.proofPhotoKey as string | undefined) ?? null;
  }

  async panel(ctx: TenantContext, orderId: number): Promise<UdoraOrderPanel> {
    const { info } = await this.info(ctx, orderId);
    const lctx = await this.connections.linkContext(
      ctx.shopId,
      info.udoraShopId,
    );
    const names = await this.db.query<RowDataPacket[]>(
      `SELECT displayName, udoraShopName, udoraShopId FROM udorashoplink
        WHERE shopId = ? AND udoraShopId = ? ORDER BY status = 'linked' DESC, id DESC LIMIT 1`,
      [ctx.shopId, info.udoraShopId],
    );
    const writeBackEnabled = !!lctx?.link.writeBackEnabled;
    const wbs = await this.db.query<RowDataPacket[]>(
      `SELECT kind, status, lastError, syncedAt, updatedAt FROM udorawriteback WHERE orderId = ? AND shopId = ? ORDER BY id`,
      [orderId, ctx.shopId],
    );
    return {
      udoraOrderId: Number(info.udoraOrderId),
      udoraShopId: info.udoraShopId,
      udoraShopName: names[0]
        ? linkDisplayName({
            displayName: names[0].displayName as string | null,
            udoraShopName: names[0].udoraShopName as string | null,
            udoraShopId: info.udoraShopId,
          })
        : null,
      managedInUdora: !writeBackEnabled,
      status: {
        code: info.udoraStatus,
        label: udoraStatusLabel(info.udoraStatus),
      },
      deliveryType: {
        code: info.deliveryType,
        label:
          info.deliveryType === null
            ? null
            : (UDORA_DELIVERY_TYPE_LABELS[info.deliveryType] ??
              `Type ${info.deliveryType}`),
      },
      timeType: {
        code: info.deliveryTimeType,
        label:
          info.deliveryTimeType === null
            ? null
            : (UDORA_TIME_TYPE_LABELS[info.deliveryTimeType] ?? null),
      },
      deliveryFrom: info.deliveryFrom,
      deliveryTo: info.deliveryTo,
      courierInfo: info.courierInfo,
      recipientNamePending: info.recipientName,
      photoBeforeUrl: info.photoBeforeUrl,
      photoAfterUrl: info.photoAfterUrl,
      cancelledOnUdoraAt: info.cancelledOnUdoraAt,
      finishedOnUdoraAt: info.finishedOnUdoraAt,
      writeBackEnabled,
      refuseReasons: Object.entries(UDORA_REFUSE_REASONS).map(
        ([code, label]) => ({ code: Number(code), label }),
      ),
      writebacks: wbs.map((w) => ({
        kind: w.kind as string,
        status: w.status as string,
        lastError: (w.lastError as string | null) ?? null,
        syncedAt: (w.syncedAt as Date | null) ?? null,
        updatedAt: w.updatedAt as Date,
      })),
      hasDriverProofPhoto:
        (await this.driverProofKey(ctx.shopId, orderId)) !== null,
    };
  }

  // Sends a before- or after-delivery photo to Udora (JPEG or PNG; re-encoded to
  // JPEG and stored privately until Udora has it). The after photo may instead
  // reuse the driver's proof-of-delivery photo. Only while write-back is ON: a
  // photo exists here only to be sent to Udora.
  async uploadPhoto(
    ctx: TenantContext,
    orderId: number,
    type: 'before' | 'after',
    file: Express.Multer.File | undefined,
    useDriverProof: boolean,
  ): Promise<{ queued: boolean }> {
    const { outletId } = await this.info(ctx, orderId);
    await this.branchRoles.assertPermission(ctx, outletId, 'orders.manage');
    const lctx = await this.connections.linkContextForOrder(
      ctx.shopId,
      orderId,
    );
    if (!lctx || !lctx.link.writeBackEnabled) {
      throw new ConflictException(
        'Turn on write-back in Integrations, Sales channels, Udora to send photos to Udora',
      );
    }
    let key: string;
    let deleteAfterSync: boolean;
    if (useDriverProof) {
      if (type !== 'after')
        throw new BadRequestException(
          "The driver's photo can only be the after-delivery photo",
        );
      const proof = await this.driverProofKey(ctx.shopId, orderId);
      if (!proof)
        throw new BadRequestException('This order has no driver photo');
      key = proof;
      deleteAfterSync = false;
    } else {
      if (!file) throw new BadRequestException('Attach a photo');
      const sniffed = sniffImageType(file.buffer);
      if (!sniffed || (sniffed.ext !== 'jpg' && sniffed.ext !== 'png')) {
        throw new BadRequestException('Udora accepts JPEG or PNG photos only');
      }
      key = (await this.storage.uploadProof(ctx.shopId, file)).key;
      deleteAfterSync = true;
    }
    await this.db.transaction(async (c) => {
      await queueUdoraWriteback(
        c,
        ctx.shopId,
        orderId,
        type === 'before' ? 'photo_before' : 'photo_after',
        { key, deleteAfterSync },
        { replace: true },
      );
    });
    return { queued: true };
  }

  async retry(
    ctx: TenantContext,
    orderId: number,
    kind: string,
  ): Promise<{ status: string }> {
    if (!(UDORA_WRITEBACK_KINDS as readonly string[]).includes(kind))
      throw new NotFoundException('Nothing to retry');
    const { outletId } = await this.info(ctx, orderId);
    await this.branchRoles.assertPermission(ctx, outletId, 'orders.manage');
    return this.writeback.retry(ctx.shopId, orderId, kind);
  }
}
