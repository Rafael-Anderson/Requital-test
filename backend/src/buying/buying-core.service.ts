import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import {
  addMoney,
  lineMoney,
  netPrice,
  pickPrice,
  priceOrSmallest,
  shopDay,
  taxOn,
  toUnits,
  type BillPolicy,
  type PriceRow,
} from './buying-rules';

export type Exec = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;

export const execOn =
  (conn: PoolConnection): Exec =>
  async (sql, params) => {
    const [rows] = await conn.query<RowDataPacket[]>(sql, params);
    return rows;
  };

export interface BuyingSettings {
  approvalLimit: number | null;
  approvalCurrency: string | null;
  overReceivePercent: number | null;
  billPolicy: BillPolicy;
  priceTolerancePercent: number;
}

// One line of a purchase order, priced and ready to store. The unit fields are NULL for a
// shop without the fuller buying.
export interface ResolvedLine {
  ingredientId: number;
  productId: number | null;
  variantId: number | null;
  supplierSku: string | null;
  description: string;
  // In whole stock units.
  quantity: number;
  // For one stock unit, after discount.
  unitCost: number;
  lineTotal: number;
  unitName?: string | null;
  unitFactor?: number | null;
  unitQuantity?: number | null;
  unitPrice?: number | null;
  discountPercent?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;
  billPolicy?: BillPolicy | null;
  agreementLineId?: number | null;
}

export interface WantedLine {
  ingredientId: number;
  // How many of `unitId` (or of the stock unit when there is none).
  quantity: number;
  unitId?: number | null;
  // A unit by name and size, copied from a template, a request or an agreement.
  unit?: { name: string | null; factor: number };
  price?: number;
  discountPercent?: number;
  taxRate?: number | null;
  supplierSku?: string;
  description?: string;
  agreementLineId?: number | null;
}

export const MAX_UNITS = 1_000_000;

export const inList = (values: unknown[]) => values.map(() => '?').join(', ');

export function priceRow(r: RowDataPacket): PriceRow {
  return {
    id: r.id as number,
    supplierId: r.supplierId as number,
    ingredientId: r.ingredientId as number,
    unitName: (r.unitName as string | null) ?? null,
    unitFactor: r.unitFactor as number,
    minQuantity: r.minQuantity as number,
    price: Number(r.price),
    discountPercent: Number(r.discountPercent),
    currency: r.currency as string,
    leadTimeDays: (r.leadTimeDays as number | null) ?? null,
    validFrom: (r.fromDay as string | null) ?? null,
    validTo: (r.toDay as string | null) ?? null,
  };
}

export const PRICE_COLUMNS = `sp.*, DATE_FORMAT(sp.validFrom, '%Y-%m-%d') AS fromDay, DATE_FORMAT(sp.validTo, '%Y-%m-%d') AS toDay`;

// What every part of buying shares: is it switched on, the shop's choices, units, prices,
// notes and numbers.
@Injectable()
export class BuyingCoreService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
  ) {}

  readonly pool: Exec = (sql, params) =>
    this.db.query<RowDataPacket[]>(sql, params as never[]);

  isOn(shopId: number): Promise<boolean> {
    return this.features.isEnabled(shopId, 'buying_plus');
  }

  async assertOn(shopId: number) {
    if (!(await this.isOn(shopId)))
      throw new NotFoundException('Buying is not available');
    // The practice copy of a shop has no suppliers to pay.
    const [shop] = await this.pool(
      `SELECT practiceOfShopId FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!shop || shop.practiceOfShopId !== null)
      throw new NotFoundException('Buying is not available');
  }

  async settings(shopId: number, exec = this.pool): Promise<BuyingSettings> {
    const [r] = await exec(`SELECT * FROM buyingsetting WHERE shopId = ?`, [
      shopId,
    ]);
    const num = (v: unknown) =>
      v === null || v === undefined ? null : Number(v);
    return {
      approvalLimit: num(r?.approvalLimit),
      approvalCurrency: (r?.approvalCurrency as string | undefined) ?? null,
      overReceivePercent: num(r?.overReceivePercent),
      billPolicy: (r?.billPolicy as BillPolicy | undefined) ?? 'received',
      priceTolerancePercent: num(r?.priceTolerancePercent) ?? 0,
    };
  }

  async today(shopId: number, exec = this.pool): Promise<string> {
    const [r] = await exec(`SELECT timezone FROM shop WHERE id = ?`, [shopId]);
    return shopDay((r?.timezone as string | undefined) ?? null);
  }

  // One number after the other, per shop and kind of paper.
  async nextNumber(
    conn: PoolConnection,
    shopId: number,
    kind: 'request' | 'agreement' | 'bill' | 'payment',
  ): Promise<string> {
    await conn.query(
      `INSERT INTO buyingcounter (shopId, kind, lastNumber)
       VALUES (?, ?, LAST_INSERT_ID(1))
       ON DUPLICATE KEY UPDATE lastNumber = LAST_INSERT_ID(lastNumber + 1)`,
      [shopId, kind],
    );
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT LAST_INSERT_ID() AS seq`,
    );
    const prefix = {
      request: 'PR',
      agreement: 'AG',
      bill: 'BILL',
      payment: 'PAY',
    }[kind];
    return `${prefix}-${String(rows[0].seq).padStart(4, '0')}`;
  }

  async prices(
    shopId: number,
    ingredientIds: number[],
    supplierId?: number,
    exec = this.pool,
  ): Promise<PriceRow[]> {
    if (!ingredientIds.length) return [];
    const rows = await exec(
      `SELECT ${PRICE_COLUMNS} FROM supplierprice sp
       WHERE sp.shopId = ? AND sp.ingredientId IN (${inList(ingredientIds)})
       ${supplierId ? 'AND sp.supplierId = ?' : ''}`,
      [shopId, ...ingredientIds, ...(supplierId ? [supplierId] : [])],
    );
    return rows.map(priceRow);
  }

  // Notes somebody wrote on a supplier or an item. A blocking one stops new orders.
  async notes(
    shopId: number,
    supplierId: number | null,
    ingredientIds: number[],
  ) {
    const rows = await this.pool(
      `SELECT n.id, n.kind, n.text, n.supplierId, n.ingredientId, COALESCE(i.name, s.name) AS about
       FROM buyingnote n
       LEFT JOIN ingredient i ON i.id = n.ingredientId
       LEFT JOIN supplier s ON s.id = n.supplierId
       WHERE n.shopId = ? AND (n.supplierId = ?${ingredientIds.length ? ` OR n.ingredientId IN (${inList(ingredientIds)})` : ''})
       ORDER BY n.kind, n.id`,
      [shopId, supplierId ?? 0, ...ingredientIds],
    );
    return rows.map((r) => ({
      id: r.id as number,
      kind: r.kind as 'warn' | 'block',
      text: r.text as string,
      supplierId: (r.supplierId as number | null) ?? null,
      ingredientId: (r.ingredientId as number | null) ?? null,
      about: r.about as string,
    }));
  }

  async assertNotBlocked(
    shopId: number,
    supplierId: number,
    ingredientIds: number[],
  ) {
    const stop = (await this.notes(shopId, supplierId, ingredientIds)).find(
      (n) => n.kind === 'block',
    );
    if (stop)
      throw new ConflictException({
        statusCode: 409,
        code: 'buying_blocked',
        message: `${stop.about}: ${stop.text}`,
      });
  }

  // Items with their units, only those of this shop. An unknown id is the same 404 as
  // another shop's.
  async items(shopId: number, ingredientIds: number[], exec = this.pool) {
    const ids = [...new Set(ingredientIds)];
    if (!ids.length) return new Map<number, RowDataPacket>();
    const rows = await exec(
      `SELECT i.id, i.name, i.unit, i.shadowProductId, i.shadowVariantId, pv.productId AS variantProductId,
              b.billPolicy
       FROM ingredient i
       LEFT JOIN productvariant pv ON pv.id = i.shadowVariantId
       LEFT JOIN buyingitem b ON b.ingredientId = i.id
       WHERE i.shopId = ? AND i.id IN (${inList(ids)})`,
      [shopId, ...ids],
    );
    if (rows.length !== ids.length)
      throw new NotFoundException('Item not found');
    return new Map(rows.map((r) => [r.id as number, r]));
  }

  async unitsById(shopId: number, unitIds: number[], exec = this.pool) {
    const ids = [...new Set(unitIds)];
    if (!ids.length)
      return new Map<
        number,
        { ingredientId: number; name: string; factor: number }
      >();
    const rows = await exec(
      `SELECT id, ingredientId, name, factor FROM buyingunit WHERE shopId = ? AND id IN (${inList(ids)})`,
      [shopId, ...ids],
    );
    if (rows.length !== ids.length)
      throw new NotFoundException('Unit not found');
    return new Map(
      rows.map((r) => [
        r.id as number,
        {
          ingredientId: r.ingredientId as number,
          name: r.name as string,
          factor: r.factor as number,
        },
      ]),
    );
  }

  // Turns "4 boxes of roses" into a priced line. A price comes from the person, else from
  // the agreement, else from the supplier's price list for this quantity and day, else
  // from the cost on the supplier's item. Nothing known: the caller is told, never zero.
  async priceLines(
    shopId: number,
    supplierId: number,
    currency: string,
    asked: WantedLine[],
    exec: Exec = this.pool,
  ): Promise<ResolvedLine[]> {
    const ids = asked.map((w) => w.ingredientId);
    const items = await this.items(shopId, ids, exec);
    const wanted = await this.withUnits(shopId, asked, exec);
    const prices = await this.prices(shopId, ids, supplierId, exec);
    const day = await this.today(shopId, exec);
    const settings = await this.settings(shopId, exec);
    const catalogue = new Map(
      (
        await exec(
          `SELECT ingredientId, supplierSku, unitCost, currency FROM supplieritem
           WHERE shopId = ? AND supplierId = ? AND ingredientId IN (${inList(ids)})`,
          [shopId, supplierId, ...ids],
        )
      ).map((r) => [r.ingredientId as number, r]),
    );
    const agreed = await this.agreedPrices(
      shopId,
      supplierId,
      currency,
      wanted,
      day,
      exec,
    );

    return wanted.map((w, i) => {
      const item = items.get(w.ingredientId)!;
      const unit = w.unit;
      const stockQuantity = w.quantity * unit.factor;
      if (stockQuantity > MAX_UNITS)
        throw new BadRequestException(`Line ${i + 1}: that is too many`);
      const deal = agreed.get(i);
      const list =
        w.price === undefined && !deal
          ? pickPrice(
              prices.filter((p) => p.ingredientId === w.ingredientId),
              { stockQuantity, day, currency, unitFactor: unit.factor },
            )
          : null;
      const known = catalogue.get(w.ingredientId);
      const price =
        w.price ??
        deal?.price ??
        (list ? (list.price / list.unitFactor) * unit.factor : undefined) ??
        (known && known.unitCost !== null && known.currency === currency
          ? Number(known.unitCost) * unit.factor
          : undefined);
      if (price === undefined)
        throw new BadRequestException(
          `Line ${i + 1}: a price in ${currency} is needed for "${item.name as string}"`,
        );
      const unitPrice = Math.round(price * 10_000) / 10_000;
      const discountPercent =
        w.discountPercent ??
        (w.price === undefined ? (list?.discountPercent ?? 0) : 0);
      const lineTotal = lineMoney(
        w.quantity,
        unitPrice,
        discountPercent,
        currency,
      );
      const taxRate = w.taxRate ?? null;
      return {
        ingredientId: w.ingredientId,
        productId:
          (item.shadowProductId as number | null) ??
          (item.variantProductId as number | null) ??
          null,
        variantId: (item.shadowVariantId as number | null) ?? null,
        supplierSku:
          w.supplierSku ?? (known?.supplierSku as string | null) ?? null,
        description: (w.description ?? (item.name as string)).slice(0, 255),
        quantity: stockQuantity,
        unitCost: netPrice(unitPrice / unit.factor, discountPercent),
        lineTotal,
        unitName: unit.name,
        unitFactor: unit.factor,
        unitQuantity: w.quantity,
        unitPrice,
        discountPercent,
        taxRate,
        taxAmount:
          taxRate === null ? null : taxOn(lineTotal, taxRate, currency),
        billPolicy:
          (item.billPolicy as BillPolicy | null) ?? settings.billPolicy,
        agreementLineId: deal?.id ?? null,
      };
    });
  }

  // Every line with its unit filled in: the one picked, the one copied, or the stock unit.
  async withUnits<
    T extends Pick<WantedLine, 'ingredientId' | 'unitId' | 'unit'>,
  >(
    shopId: number,
    lines: T[],
    exec = this.pool,
  ): Promise<(T & { unit: { name: string | null; factor: number } })[]> {
    const units = await this.unitsById(
      shopId,
      lines.flatMap((l) => (l.unitId ? [l.unitId] : [])),
      exec,
    );
    return lines.map((l) => {
      const own = l.unitId ? units.get(l.unitId)! : undefined;
      if (own && own.ingredientId !== l.ingredientId)
        throw new NotFoundException('Unit not found');
      return {
        ...l,
        unit: own
          ? { name: own.name, factor: own.factor }
          : (l.unit ?? { name: null, factor: 1 }),
      };
    });
  }

  // The agreement a line belongs to: the one named, else the supplier's running agreement
  // for this item that still has enough left.
  private async agreedPrices(
    shopId: number,
    supplierId: number,
    currency: string,
    wanted: (WantedLine & { unit: { name: string | null; factor: number } })[],
    day: string,
    exec: Exec,
  ) {
    const rows = await exec(
      `SELECT l.id, l.ingredientId, l.unitFactor, l.price, l.quantity * l.unitFactor AS agreed,
              (SELECT COALESCE(SUM(CASE WHEN po.closedShortAt IS NULL THEN pl.quantityOrdered ELSE pl.quantityReceived END), 0)
                 FROM purchaseorderline pl JOIN purchaseorder po ON po.id = pl.poId
                WHERE pl.agreementLineId = l.id AND po.status <> 'cancelled') AS used
       FROM supplieragreementline l
       JOIN supplieragreement a ON a.id = l.agreementId
       WHERE a.shopId = ? AND a.supplierId = ? AND a.currency = ? AND a.status = 'active'
         AND a.startsOn <= ? AND a.endsOn >= ?
       ORDER BY a.endsOn, l.id`,
      [shopId, supplierId, currency, day, day],
    );
    const out = new Map<number, { id: number; price: number }>();
    wanted.forEach((w, i) => {
      const named = w.agreementLineId;
      const row = rows.find((r) =>
        named
          ? r.id === named && r.ingredientId === w.ingredientId
          : r.ingredientId === w.ingredientId &&
            w.price === undefined &&
            Number(r.agreed) - Number(r.used) >= w.quantity * w.unit.factor,
      );
      if (named && !row) throw new NotFoundException('Agreement not found');
      if (!row) return;
      const { factor } = w.unit;
      out.set(i, {
        id: row.id as number,
        price:
          w.price ?? (Number(row.price) / (row.unitFactor as number)) * factor,
      });
    });
    return out;
  }

  // The supplier for each item: the order the shop chose first, else the lowest price when
  // all prices are in one currency, else the shortest delivery.
  async defaultSuppliers(
    shopId: number,
    needs: { ingredientId: number; quantity: number }[],
    exec: Exec = this.pool,
  ) {
    const ids = needs.map((n) => n.ingredientId);
    const out = new Map<number, SupplierChoice[]>();
    if (!ids.length) return out;
    const links = await exec(
      `SELECT si.ingredientId, si.supplierId, si.unitCost, si.currency, si.minOrderQty, si.leadTimeDays,
              si.position, s.name, s.currency AS supplierCurrency, s.leadTimeDays AS usualLead
       FROM supplieritem si
       JOIN supplier s ON s.id = si.supplierId AND s.status = 'active'
       WHERE si.shopId = ? AND si.ingredientId IN (${inList(ids)})
         AND NOT EXISTS (SELECT 1 FROM buyingnote n WHERE n.shopId = si.shopId AND n.kind = 'block'
                          AND (n.supplierId = si.supplierId OR n.ingredientId = si.ingredientId))`,
      [shopId, ...ids],
    );
    const prices = await this.prices(shopId, ids, undefined, exec);
    const day = await this.today(shopId, exec);
    for (const need of needs) {
      const options: SupplierChoice[] = links
        .filter((l) => l.ingredientId === need.ingredientId)
        .map((l) => {
          const own = prices.filter(
            (x) =>
              x.ingredientId === need.ingredientId &&
              x.supplierId === l.supplierId,
          );
          const p = priceOrSmallest(own, Math.max(1, need.quantity), day);
          return {
            supplierId: l.supplierId as number,
            supplierName: l.name as string,
            position: (l.position as number | null) ?? null,
            cost: p
              ? netPrice(p.price / p.unitFactor, p.discountPercent)
              : l.unitCost === null
                ? null
                : Number(l.unitCost),
            currency:
              p?.currency ??
              (l.unitCost === null ? null : (l.currency as string | null)),
            unitName: p?.unitName ?? null,
            unitFactor: p?.unitFactor ?? 1,
            minOrderQty: (l.minOrderQty as number | null) ?? null,
            sellsFrom: p ? p.minQuantity * p.unitFactor : 1,
            leadTimeDays:
              p?.leadTimeDays ??
              (l.leadTimeDays as number | null) ??
              (l.usualLead as number | null) ??
              null,
          };
        });
      const priced = options.filter((o) => o.cost !== null);
      const oneCurrency = new Set(priced.map((o) => o.currency)).size === 1;
      const far = Number.MAX_SAFE_INTEGER;
      options.sort(
        (a, b) =>
          (a.position ?? far) - (b.position ?? far) ||
          Number(a.cost === null) - Number(b.cost === null) ||
          (oneCurrency && a.cost !== null && b.cost !== null
            ? a.cost - b.cost
            : 0) ||
          (a.leadTimeDays ?? far) - (b.leadTimeDays ?? far) ||
          a.supplierId - b.supplierId,
      );
      out.set(need.ingredientId, options);
    }
    return out;
  }
}

export interface SupplierChoice {
  supplierId: number;
  supplierName: string;
  position: number | null;
  // For one stock unit, after discount. NULL: not known.
  cost: number | null;
  currency: string | null;
  unitName: string | null;
  unitFactor: number;
  minOrderQty: number | null;
  // The fewest stock units this price is for.
  sellsFrom: number;
  leadTimeDays: number | null;
}

export function orderTotals(lines: ResolvedLine[], currency: string) {
  const subtotal = addMoney(
    lines.map((l) => l.lineTotal),
    currency,
  );
  const known = lines.filter(
    (l) => l.taxAmount !== null && l.taxAmount !== undefined,
  );
  // Tax on some lines only: the rest is not known, so there is no total tax.
  const taxTotal =
    known.length === lines.length && lines.length > 0
      ? addMoney(
          known.map((l) => l.taxAmount as number),
          currency,
        )
      : null;
  return {
    subtotal,
    taxTotal,
    total: addMoney([subtotal, taxTotal ?? 0], currency),
  };
}

export { toUnits };
