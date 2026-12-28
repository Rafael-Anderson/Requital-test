import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { findCustomerByPhone } from './customer-by-phone';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { buildSetClause } from '../database/update.util';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { roundMoney } from '../common/currency-minor-units';
import {
  otherCurrencies,
  shopCurrencyOf,
  type OtherCurrency,
} from '../common/report-currency';
import { trimOrderRow } from '../database/decimal.util';
import type { CustomerRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { ListCustomersQueryDto } from './dto/list-customers-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { toSafeCustomer } from './customer-response.util';
import { CustomerTagsService } from '../customer-crm/customer-tags.service';
import { CustomerSegmentsService } from '../customer-segments/customer-segments.service';

interface CustomerListRow {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  createdAt: Date;
  orderCount: number;
  lifetimeValue: string | null;
  lastOrderDate: Date | null;
}

// Cancelled orders never completed — excluded from lifetime value and order
// count everywhere in this file, same convention as the dashboard's revenue
// queries (order.status != 'cancelled').
const SORT_COLUMN: Record<string, string> = {
  name: 'c.name',
  phone: 'c.phone',
  orderCount: 'orderCount',
  lifetimeValue: 'lifetimeValue',
  lastOrderDate: 'lastOrderDate',
};

@Injectable()
export class CustomersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly tagsService: CustomerTagsService,
    private readonly segmentsService: CustomerSegmentsService,
  ) {}

  // Shared by both the storefront checkout flow (PublicService) and
  // admin-entered orders (OrdersService) — the one place phone-matching
  // logic lives, so the two paths can never drift apart. Matches by phone
  // within the shop (never globally), and only a guest record or an account that
  // proved the number (findCustomerByPhone).
  //
  // A MATCH IS NEVER WRITTEN TO. The phone number is not a credential: anyone
  // who knows it can place an order with it, and this used to copy the name and
  // email typed on that order onto the matched customer, which let a guest
  // replace the email of a registered account. The contact details typed for an
  // order live on the order row (order.customerName/customerEmail, which is also
  // where every order notification reads them), and a customer's own record is
  // changed only by its owner (account profile, then verified) or by staff
  // (PATCH /customers). Password reset does not trust customer.email either, only
  // customer.verifiedEmail, but this stays closed as well so the CRM record is
  // not rewritable by strangers. Only a brand-new phone creates a row.
  async findOrCreateForOrder(
    shopId: number,
    data: { name: string; phone: string; email?: string | null; language?: string },
  ) {
    const existing = await findCustomerByPhone(this.db, shopId, data.phone);
    if (existing) {
      return existing;
    }
    // A phone that belonged to a customer who was merged into another one
    // resolves to that customer, so merging is not undone by the next order.
    const aliasRows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT c.* FROM customermerge m
         JOIN customer c ON c.id = m.primaryCustomerId AND c.shopId = m.shopId
        WHERE m.shopId = ? AND m.duplicatePhone = ?
        ORDER BY m.id DESC LIMIT 1`,
      [shopId, data.phone],
    );
    if (aliasRows[0]) {
      return aliasRows[0];
    }
    try {
      const result = await this.db.execute(
        `INSERT INTO customer (shopId, name, phone, email, language) VALUES (?, ?, ?, ?, ?)`,
        [shopId, data.name, data.phone, data.email ?? null, data.language ?? null],
      );
      const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
        `SELECT * FROM customer WHERE id = ?`,
        [result.insertId],
      );
      return rows[0];
    } catch (error) {
      // Two concurrent orders for the same brand-new phone number can both
      // miss the SELECT above and both attempt to create — the loser hits
      // the [shopId, phone] unique constraint instead of actually losing
      // data. Re-fetch and resolve to the winner's row (unchanged, like any
      // other match).
      if (isDuplicateKeyError(error)) {
        const winner = await findCustomerByPhone(this.db, shopId, data.phone);
        if (winner) return winner;
      }
      throw error;
    }
  }

  async findAll(ctx: TenantContext, query: ListCustomersQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const sortColumn = SORT_COLUMN[query.sortBy ?? 'lastOrderDate'];
    const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';
    // Filters are accumulated as SQL fragments over alias `c` plus their bound
    // params. Every fragment is a literal in this file; the only client-supplied
    // values (search text, the tag id) travel as parameters.
    const conditions: string[] = [];
    const filterParams: (string | number)[] = [];
    if (search) {
      conditions.push('(c.name LIKE ? OR c.phone LIKE ?)');
      filterParams.push(`%${search}%`, `%${search}%`);
    }
    if (query.tagId !== undefined) {
      // Scoped on the assignment's own shopId as well as the customer's.
      conditions.push(
        `EXISTS (SELECT 1 FROM customertagassignment a WHERE a.customerId = c.id AND a.tagId = ? AND a.shopId = c.shopId)`,
      );
      filterParams.push(query.tagId);
    }
    if (query.segmentId !== undefined) {
      // A saved segment's compiled predicate (validated rule tree, bound params).
      // Looked up in the caller's shop: another shop's id is a 404.
      const predicate = await this.segmentsService.predicateFor(
        ctx.shopId,
        query.segmentId,
      );
      conditions.push(predicate.sql);
      filterParams.push(...predicate.params);
    }
    const searchCondition = conditions.length
      ? `AND ${conditions.join(' AND ')}`
      : '';
    const searchParams = filterParams;

    const currency = await shopCurrencyOf(this.db, ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT c.id, c.name, c.phone, c.email, c.createdAt,
              COUNT(o.id) AS orderCount,
              COALESCE(SUM(IF(o.currency = ?, o.total, 0)), 0) AS lifetimeValue,
              MAX(o.createdAt) AS lastOrderDate
       FROM customer c
       LEFT JOIN \`order\` o ON o.awaitingPayment = 0 AND o.customerId = c.id AND o.status != 'cancelled'
       WHERE c.shopId = ? ${searchCondition}
       GROUP BY c.id
       ORDER BY ${sortColumn} ${sortDir}
       LIMIT ? OFFSET ?`,
      [currency, ctx.shopId, ...searchParams, pageSize, (page - 1) * pageSize],
    );
    // What each of them spent in any other currency, never added to the figure above.
    const elsewhere = new Map<number, RowDataPacket[]>();
    if (rows.length > 0) {
      const spent = await this.db.query<RowDataPacket[]>(
        `SELECT customerId, currency, SUM(total) AS revenue, COUNT(*) AS orders
           FROM \`order\`
          WHERE awaitingPayment = 0 AND shopId = ? AND status != 'cancelled' AND currency <> ?
            AND customerId IN (${rows.map(() => '?').join(', ')})
          GROUP BY customerId, currency`,
        [ctx.shopId, currency, ...rows.map((r) => r.id as number)],
      );
      for (const s of spent) {
        const list = elsewhere.get(s.customerId as number) ?? [];
        list.push(s);
        elsewhere.set(s.customerId as number, list);
      }
    }

    const totalRows = await this.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM customer c WHERE c.shopId = ? ${searchCondition}`,
      [ctx.shopId, ...searchParams],
    );

    const tagsByCustomer = await this.tagsService.tagsByCustomer(
      ctx.shopId,
      (rows as unknown as CustomerListRow[]).map((r) => r.id),
    );

    return {
      data: (rows as unknown as CustomerListRow[]).map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        createdAt: r.createdAt,
        orderCount: Number(r.orderCount),
        lifetimeValue: Number(r.lifetimeValue ?? 0),
        otherCurrencies: otherCurrencies(elsewhere.get(r.id) ?? [], currency),
        lastOrderDate: r.lastOrderDate,
        tags: tagsByCustomer.get(r.id) ?? [],
      })),
      page,
      pageSize,
      total: Number(totalRows[0].total),
    };
  }

  async findOne(ctx: TenantContext, id: number) {
    const customer = await this.assertBelongsToShop(ctx, id);

    // Not outlet-scoped — customers are shop-wide (a customer isn't tied to
    // one branch), and this endpoint is admin-only anyway (see
    // customers.controller.ts), so there's no branch-outlet filter to apply.
    const orderRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM \`order\` WHERE awaitingPayment = 0 AND customerId = ? AND shopId = ? ORDER BY createdAt DESC`,
      [id, ctx.shopId],
    );
    const orderIds = orderRows.map((o) => o.id as number);
    const items =
      orderIds.length > 0
        ? await this.db.query<RowDataPacket[]>(
            `SELECT * FROM orderitem WHERE orderId IN (${orderIds.map(() => '?').join(', ')})`,
            orderIds,
          )
        : [];
    const itemsByOrder = new Map<number, RowDataPacket[]>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId as number) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId as number, list);
    }
    const orders = orderRows.map((o) =>
      trimOrderRow({
        ...o,
        orderitem: (itemsByOrder.get(o.id as number) ?? []) as {
          priceAtPurchase?: unknown;
          autoDiscountAmount?: unknown;
        }[],
      }),
    ) as ({ status: string; total: string; createdAt: Date } & RowDataPacket & {
        orderitem: RowDataPacket[];
      })[];

    const completedOrders = orders.filter((o) => o.status !== 'cancelled');
    // The shop's own currency makes the figure; any other is listed beside it.
    const currency = await shopCurrencyOf(this.db, ctx.shopId);
    const spent = new Map<string, OtherCurrency>();
    for (const o of completedOrders) {
      const code = o.currency as string;
      const sum = spent.get(code) ?? { currency: code, revenue: 0, orders: 0 };
      sum.revenue = roundMoney(sum.revenue + Number(o.total), code);
      sum.orders += 1;
      spent.set(code, sum);
    }
    const lifetimeValue = spent.get(currency)?.revenue ?? 0;
    const orderDates = completedOrders.map((o) => o.createdAt.getTime());

    return {
      ...toSafeCustomer(customer),
      orderCount: completedOrders.length,
      lifetimeValue,
      otherCurrencies: [...spent.values()]
        .filter((s) => s.currency !== currency)
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      firstOrderDate: orderDates.length
        ? new Date(Math.min(...orderDates))
        : null,
      lastOrderDate: orderDates.length
        ? new Date(Math.max(...orderDates))
        : null,
      orders,
    };
  }

  async update(ctx: TenantContext, id: number, dto: UpdateCustomerDto) {
    await this.assertBelongsToShop(ctx, id);
    try {
      const set = buildSetClause({
        name: dto.name,
        phone: dto.phone,
        email: dto.email,
        birthday: dto.birthday ? new Date(dto.birthday) : undefined,
      });
      if (set) {
        await this.db.execute(
          // A proof belongs to the number it was given for. Read before the new
          // number is written (MySQL assigns left to right).
          `UPDATE customer SET phoneVerifiedAt = IF(? IS NULL OR phone = ?, phoneVerifiedAt, NULL), ${set.setClause} WHERE id = ?`,
          [dto.phone ?? null, dto.phone ?? null, ...set.params, id],
        );
      }
      const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
        `SELECT * FROM customer WHERE id = ?`,
        [id],
      );
      return toSafeCustomer(rows[0]);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          'Another customer with this phone number already exists',
        );
      }
      throw error;
    }
  }

  private async assertBelongsToShop(ctx: TenantContext, id: number) {
    const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Customer ${id} not found`);
    }
    return rows[0];
  }
}
