import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { buildVariantLabel } from '../products/variant-generator';
import type { TenantContext } from '../common/tenant-context';
import { PosAccessService } from './pos-access.service';
import type { ChoiceGroupDto } from './pos.dto';

const MAX_GROUPS = 300;

export interface ChoiceRow {
  id: number;
  groupId: number;
  productId: number | null;
  variantId: number | null;
  name: string | null;
  extraPrice: string;
}

export interface ChoiceGroup {
  id: number;
  name: string;
  minPick: number;
  maxPick: number;
  choices: (ChoiceRow & { label: string; available: boolean })[];
  productIds: number[];
}

// The questions a product asks at the till: the courses of a set menu, extras, how it is
// cooked. One question can be used on many products.
@Injectable()
export class PosChoicesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly auditLog: AuditLogService,
  ) {}

  async groups(shopId: number, productId?: number): Promise<ChoiceGroup[]> {
    const groups = await this.db.query<RowDataPacket[]>(
      `SELECT g.id, g.name, g.minPick, g.maxPick FROM poschoicegroup g
        WHERE g.shopId = ?${productId ? ' AND EXISTS (SELECT 1 FROM poschoiceproduct p WHERE p.groupId = g.id AND p.productId = ?)' : ''}
        ORDER BY g.sortOrder, g.id`,
      productId ? [shopId, productId] : [shopId],
    );
    if (!groups.length) return [];
    const ids = groups.map((g) => g.id as number);
    const marks = ids.map(() => '?').join(', ');
    const [choices, products] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT c.id, c.groupId, c.productId, c.variantId, c.name, c.extraPrice, p.name AS productName, p.status,
                ov1.value AS o1, ov2.value AS o2, ov3.value AS o3
           FROM poschoice c LEFT JOIN product p ON p.id = c.productId
           LEFT JOIN productvariant v ON v.id = c.variantId
           LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
           LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
           LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
          WHERE c.groupId IN (${marks}) ORDER BY c.sortOrder, c.id`,
        ids,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT groupId, productId FROM poschoiceproduct WHERE groupId IN (${marks})`,
        ids,
      ),
    ]);
    return groups.map((g) => ({
      id: g.id as number,
      name: g.name as string,
      minPick: g.minPick as number,
      maxPick: g.maxPick as number,
      choices: choices
        .filter((c) => c.groupId === g.id)
        .map((c) => ({
          id: c.id as number,
          groupId: c.groupId as number,
          productId: c.productId as number | null,
          variantId: c.variantId as number | null,
          name: c.name as string | null,
          extraPrice: String(Number(c.extraPrice)),
          label: c.productId
            ? [
                c.productName as string,
                c.variantId
                  ? buildVariantLabel([
                      c.o1 as string | undefined,
                      c.o2 as string | undefined,
                      c.o3 as string | undefined,
                    ])
                  : null,
              ]
                .filter(Boolean)
                .join(', ')
            : (c.name as string),
          available: !c.productId || c.status === 'Available',
        })),
      productIds: products
        .filter((p) => p.groupId === g.id)
        .map((p) => p.productId as number),
    }));
  }

  // The answers given for one product, checked against its questions.
  async answer(
    shopId: number,
    productId: number,
    picks: { id: number; quantity: number }[],
  ): Promise<{ choice: ChoiceRow; quantity: number }[]> {
    const groups = await this.groups(shopId, productId);
    if (new Set(picks.map((p) => p.id)).size !== picks.length)
      throw new BadRequestException('A choice is there twice');
    const known = groups.flatMap((g) => g.choices);
    if (picks.some((p) => !known.some((c) => c.id === p.id)))
      throw new BadRequestException(
        'The choices of this product have changed. Choose again.',
      );
    for (const g of groups) {
      const n = picks
        .filter((p) => g.choices.some((c) => c.id === p.id))
        .reduce((sum, p) => sum + p.quantity, 0);
      if (n < g.minPick)
        throw new BadRequestException(`Choose ${g.minPick}: ${g.name}`);
      if (n > g.maxPick)
        throw new BadRequestException(
          `At most ${g.maxPick} can be chosen: ${g.name}`,
        );
    }
    // In the order the questions are asked, however they were sent.
    return known.flatMap((choice) => {
      const pick = picks.find((p) => p.id === choice.id);
      return pick ? [{ choice, quantity: pick.quantity }] : [];
    });
  }

  async list(ctx: TenantContext) {
    await this.access.assertOn(ctx.shopId);
    return this.groups(ctx.shopId);
  }

  async save(ctx: TenantContext, dto: ChoiceGroupDto, id?: number) {
    await this.access.assertOn(ctx.shopId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the question a name');
    if (dto.minPick > dto.maxPick)
      throw new BadRequestException('The smallest number is above the largest');
    await this.checkProducts(ctx.shopId, dto);
    const saved = await this.db.transaction(async (conn) => {
      let groupId = id;
      if (groupId) {
        const [mine] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM poschoicegroup WHERE id = ? AND shopId = ? FOR UPDATE`,
          [groupId, ctx.shopId],
        );
        if (!mine[0]) throw new NotFoundException('Question not found');
        await conn.query(
          `UPDATE poschoicegroup SET name = ?, minPick = ?, maxPick = ? WHERE id = ? AND shopId = ?`,
          [name, dto.minPick, dto.maxPick, groupId, ctx.shopId],
        );
      } else {
        const [n] = await conn.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM poschoicegroup WHERE shopId = ?`,
          [ctx.shopId],
        );
        if (Number(n[0].n) >= MAX_GROUPS)
          throw new BadRequestException(
            `A shop can have ${MAX_GROUPS} questions`,
          );
        const [res] = await conn.query<ResultSetHeader>(
          `INSERT INTO poschoicegroup (shopId, name, minPick, maxPick, sortOrder) VALUES (?, ?, ?, ?, ?)`,
          [ctx.shopId, name, dto.minPick, dto.maxPick, Number(n[0].n)],
        );
        groupId = res.insertId;
      }
      await this.saveChoices(conn, groupId, dto);
      return groupId;
    });
    await this.log(ctx, saved, { name, choices: dto.choices.length });
    return this.groups(ctx.shopId);
  }

  // Keeps the id of a choice that stays, so a till with the list open can still use it.
  private async saveChoices(
    conn: PoolConnection,
    groupId: number,
    dto: ChoiceGroupDto,
  ) {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM poschoice WHERE groupId = ?`,
      [groupId],
    );
    const old = new Set(rows.map((r) => r.id as number));
    for (const [i, c] of dto.choices.entries()) {
      const values = [
        c.productId ?? null,
        c.productId ? (c.variantId ?? null) : null,
        c.productId ? null : c.name!.trim(),
        c.extraPrice,
        i,
      ];
      if (c.id && old.delete(c.id))
        await conn.query(
          `UPDATE poschoice SET productId = ?, variantId = ?, name = ?, extraPrice = ?, sortOrder = ? WHERE id = ? AND groupId = ?`,
          [...values, c.id, groupId],
        );
      else
        await conn.query(
          `INSERT INTO poschoice (productId, variantId, name, extraPrice, sortOrder, groupId) VALUES (?, ?, ?, ?, ?, ?)`,
          [...values, groupId],
        );
    }
    if (old.size)
      await conn.query(
        `DELETE FROM poschoice WHERE groupId = ? AND id IN (?)`,
        [groupId, [...old]],
      );
    await conn.query(`DELETE FROM poschoiceproduct WHERE groupId = ?`, [
      groupId,
    ]);
    const products = [...new Set(dto.productIds)];
    if (products.length)
      await conn.query(
        `INSERT INTO poschoiceproduct (groupId, productId) VALUES ?`,
        [products.map((p) => [groupId, p])],
      );
  }

  async remove(ctx: TenantContext, id: number) {
    await this.access.assertOn(ctx.shopId);
    const res = await this.db.execute(
      `DELETE FROM poschoicegroup WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!res.affectedRows) throw new NotFoundException('Question not found');
    await this.log(ctx, id, { removed: true });
    return this.groups(ctx.shopId);
  }

  // Every product and variant named must be this shop's, and a normal one.
  private async checkProducts(shopId: number, dto: ChoiceGroupDto) {
    for (const c of dto.choices)
      if (!c.productId && !c.name?.trim())
        throw new BadRequestException('Choose a product or type a name');
    const ids = [
      ...new Set([
        ...dto.productIds,
        ...dto.choices.flatMap((c) => (c.productId ? [c.productId] : [])),
      ]),
    ];
    if (!ids.length) return;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT p.id, v.id AS variantId FROM product p LEFT JOIN productvariant v ON v.productId = p.id
        WHERE p.shopId = ? AND p.isGiftCard = 0 AND p.systemRole IS NULL AND p.id IN (${ids.map(() => '?').join(', ')})`,
      [shopId, ...ids],
    );
    const found = new Set(rows.map((r) => r.id as number));
    if (ids.some((i) => !found.has(i)))
      throw new NotFoundException('Product not found');
    for (const c of dto.choices)
      if (
        c.productId &&
        c.variantId &&
        !rows.some((r) => r.id === c.productId && r.variantId === c.variantId)
      )
        throw new NotFoundException('Product not found');
  }

  private log(ctx: TenantContext, id: number, after: object) {
    return this.auditLog.logCtx(ctx, {
      action: 'pos.choices_changed',
      entityType: 'pos_choices',
      entityId: id,
      after: { ...after },
    });
  }
}
