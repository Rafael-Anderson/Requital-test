import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { AuditLogService } from '../audit-log/audit-log.service';
import { roundMoney } from '../common/currency-minor-units';
import type { TenantContext } from '../common/tenant-context';
import type { PospricelistpriceRow, PospricelistRow } from '../db/types';
import { PosAccessService } from './pos-access.service';
import type { PriceList } from './pos-bill';
import type { PriceListDto } from './pos.dto';

const MAX_LISTS = 30;

type ListRow = PospricelistRow & RowDataPacket;
type PriceRow = PospricelistpriceRow & RowDataPacket;

// Special prices at the till, such as VIP: a percent off, and own prices for some products.
// A bill only remembers which list it is on; the prices are worked out in pos-bill.ts.
@Injectable()
export class PosPriceListsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ------------------------------------------------------------ for a bill

  // Which list comes with this customer.
  async ofCustomer(shopId: number, customerId: number) {
    const rows = await this.db.query<ListRow[]>(
      `SELECT l.id, l.name FROM pospricelistcustomer c JOIN pospricelist l ON l.id = c.priceListId
        WHERE c.customerId = ? AND c.shopId = ? AND l.shopId = ?`,
      [customerId, shopId, shopId],
    );
    return rows[0] ? { id: rows[0].id, name: rows[0].name } : null;
  }

  // A list somebody picks by hand. NULL: back to the normal prices.
  async choose(ctx: TenantContext, id: number | null) {
    const { priceLists: may } = this.access.can(
      ctx,
      await this.access.settings(ctx.shopId),
    );
    if (may === 'none')
      throw new BadRequestException('Ask the till to change the prices');
    if (id === null) return null;
    const rows = await this.db.query<ListRow[]>(
      `SELECT id, name, cashierMayChoose FROM pospricelist WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    const list = rows[0];
    if (!list) throw new NotFoundException('Price list not found');
    if (may === 'some' && !list.cashierMayChoose)
      throw new BadRequestException(`Ask a manager to use ${list.name} prices`);
    return { id: list.id, name: list.name };
  }

  async pricesFor(
    shopId: number,
    id: number,
    productIds: number[],
  ): Promise<PriceList | null> {
    const ids = [...new Set(productIds)];
    const [lists, prices] = await Promise.all([
      this.db.query<ListRow[]>(
        `SELECT id, name, percentOff FROM pospricelist WHERE id = ? AND shopId = ?`,
        [id, shopId],
      ),
      ids.length
        ? this.db.query<PriceRow[]>(
            `SELECT x.productId, x.variantId, x.price FROM pospricelistprice x JOIN pospricelist l ON l.id = x.priceListId
              WHERE x.priceListId = ? AND l.shopId = ? AND x.productId IN (${ids.map(() => '?').join(', ')})`,
            [id, shopId, ...ids],
          )
        : [],
    ]);
    return lists[0] ? shape(lists[0], prices) : null;
  }

  // What the tiles need to show the prices of a list.
  async forTill(ctx: TenantContext) {
    const { priceLists: may } = this.access.can(
      ctx,
      await this.access.settings(ctx.shopId),
    );
    const { lists, prices } = await this.read(ctx.shopId);
    return lists.map((l) => ({
      ...shape(
        l,
        prices.filter((p) => p.priceListId === l.id),
      ),
      mayChoose: may === 'all' || (may === 'some' && !!l.cashierMayChoose),
    }));
  }

  // --------------------------------------------------------------- settings

  async list(ctx: TenantContext) {
    await this.access.assertLists(ctx.shopId);
    const [{ lists, prices }, people] = await Promise.all([
      this.read(ctx.shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT x.priceListId, c.id, c.name, c.phone FROM pospricelistcustomer x JOIN customer c ON c.id = x.customerId
          WHERE x.shopId = ? AND c.shopId = ? ORDER BY c.name, c.id`,
        [ctx.shopId, ctx.shopId],
      ),
    ]);
    return lists.map((l) => ({
      ...shape(
        l,
        prices.filter((p) => p.priceListId === l.id),
      ),
      cashierMayChoose: Boolean(l.cashierMayChoose),
      customers: people
        .filter((c) => c.priceListId === l.id)
        .map((c) => ({
          id: c.id as number,
          name: c.name as string,
          phone: c.phone as string,
        })),
    }));
  }

  async save(ctx: TenantContext, dto: PriceListDto, id?: number) {
    await this.access.assertLists(ctx.shopId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the price list a name');
    if (!dto.percentOff && !dto.prices.length)
      throw new BadRequestException(
        'Enter a percent off, or a price for at least one product',
      );
    const currency = await this.check(ctx.shopId, dto);
    const customers = [...new Set(dto.customerIds)];
    let saved: number;
    try {
      saved = await this.db.transaction(async (conn) => {
        const values = [name, dto.percentOff, dto.cashierMayChoose ? 1 : 0];
        let listId = id;
        if (listId) {
          const [mine] = await conn.query<RowDataPacket[]>(
            `SELECT id FROM pospricelist WHERE id = ? AND shopId = ? FOR UPDATE`,
            [listId, ctx.shopId],
          );
          if (!mine[0]) throw new NotFoundException('Price list not found');
          await conn.query(
            `UPDATE pospricelist SET name = ?, percentOff = ?, cashierMayChoose = ? WHERE id = ? AND shopId = ?`,
            [...values, listId, ctx.shopId],
          );
        } else {
          const [n] = await conn.query<RowDataPacket[]>(
            `SELECT COUNT(*) AS n, COALESCE(MAX(sortOrder), 0) AS last FROM pospricelist WHERE shopId = ?`,
            [ctx.shopId],
          );
          if (Number(n[0].n) >= MAX_LISTS)
            throw new BadRequestException(
              `A shop can have ${MAX_LISTS} price lists`,
            );
          const [res] = await conn.query<ResultSetHeader>(
            `INSERT INTO pospricelist (name, percentOff, cashierMayChoose, shopId, sortOrder) VALUES (?, ?, ?, ?, ?)`,
            [...values, ctx.shopId, Number(n[0].last) + 1],
          );
          listId = res.insertId;
        }
        await conn.query(
          `DELETE FROM pospricelistprice WHERE priceListId = ?`,
          [listId],
        );
        if (dto.prices.length)
          await conn.query(
            `INSERT INTO pospricelistprice (priceListId, productId, variantId, price) VALUES ?`,
            [
              dto.prices.map((p) => [
                listId,
                p.productId,
                p.variantId ?? null,
                roundMoney(p.price, currency),
              ]),
            ],
          );
        await conn.query(
          `DELETE FROM pospricelistcustomer WHERE priceListId = ? AND shopId = ?`,
          [listId, ctx.shopId],
        );
        // Somebody on another list moves to this one.
        if (customers.length)
          await conn.query(
            `INSERT INTO pospricelistcustomer (customerId, priceListId, shopId) VALUES ?
             ON DUPLICATE KEY UPDATE priceListId = VALUES(priceListId)`,
            [customers.map((c) => [c, listId, ctx.shopId])],
          );
        return listId;
      });
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw new ConflictException(
          'There is already a price list with this name',
        );
      throw err;
    }
    await this.log(ctx, saved, {
      name,
      percentOff: dto.percentOff,
      cashierMayChoose: dto.cashierMayChoose,
      prices: dto.prices.length,
      customers: customers.length,
    });
    return this.list(ctx);
  }

  async remove(ctx: TenantContext, id: number) {
    await this.access.assertLists(ctx.shopId);
    const res = await this.db.execute(
      `DELETE FROM pospricelist WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!res.affectedRows) throw new NotFoundException('Price list not found');
    await this.log(ctx, id, { removed: true });
    return this.list(ctx);
  }

  // Every product, variant and customer named must be this shop's.
  private async check(shopId: number, dto: PriceListDto): Promise<string> {
    const products = [...new Set(dto.prices.map((p) => p.productId))];
    const customers = [...new Set(dto.customerIds)];
    const seen = new Set(
      dto.prices.map((p) => `${p.productId}:${p.variantId ?? ''}`),
    );
    if (seen.size !== dto.prices.length)
      throw new BadRequestException('A product is there twice');
    const marks = (ids: number[]) => ids.map(() => '?').join(', ');
    const [shops, found, people] = await Promise.all([
      this.db.query<RowDataPacket[]>(`SELECT currency FROM shop WHERE id = ?`, [
        shopId,
      ]),
      products.length
        ? this.db.query<RowDataPacket[]>(
            `SELECT p.id, v.id AS variantId FROM product p LEFT JOIN productvariant v ON v.productId = p.id
              WHERE p.shopId = ? AND p.isGiftCard = 0 AND p.systemRole IS NULL AND p.id IN (${marks(products)})`,
            [shopId, ...products],
          )
        : [],
      customers.length
        ? this.db.query<RowDataPacket[]>(
            `SELECT id FROM customer WHERE shopId = ? AND id IN (${marks(customers)})`,
            [shopId, ...customers],
          )
        : [],
    ]);
    const known = new Set(
      (found as { id: number; variantId: number | null }[]).flatMap((r) => [
        `${r.id}:`,
        `${r.id}:${r.variantId ?? ''}`,
      ]),
    );
    if ([...seen].some((k) => !known.has(k)))
      throw new NotFoundException('Product not found');
    if (people.length !== customers.length)
      throw new NotFoundException('Customer not found');
    return shops[0].currency as string;
  }

  private async read(shopId: number) {
    const [lists, prices] = await Promise.all([
      this.db.query<ListRow[]>(
        `SELECT id, name, percentOff, cashierMayChoose FROM pospricelist WHERE shopId = ? ORDER BY sortOrder, id`,
        [shopId],
      ),
      this.db.query<PriceRow[]>(
        `SELECT x.priceListId, x.productId, x.variantId, x.price FROM pospricelistprice x JOIN pospricelist l ON l.id = x.priceListId
          WHERE l.shopId = ? ORDER BY x.id`,
        [shopId],
      ),
    ]);
    return { lists, prices };
  }

  private log(ctx: TenantContext, id: number, after: object) {
    return this.auditLog.logCtx(ctx, {
      action: 'pos.price_lists_changed',
      entityType: 'pos_price_list',
      entityId: id,
      after: { ...after },
    });
  }
}

const shape = (
  l: Pick<PospricelistRow, 'id' | 'name' | 'percentOff'>,
  prices: Pick<PospricelistpriceRow, 'productId' | 'variantId' | 'price'>[],
): PriceList => ({
  id: l.id,
  name: l.name,
  percentOff: Number(l.percentOff),
  prices: prices.map((p) => ({
    productId: p.productId,
    variantId: p.variantId,
    price: Number(p.price),
  })),
});
