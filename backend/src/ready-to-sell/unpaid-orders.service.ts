import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { amountDueDecimal, type AmountDueOrder } from '../common/amount-due';
import { storefrontUrl, type ShopUrlFields } from '../common/storefront-url';
import { MARKETPLACE_ORDER_CHANNELS } from '../channels/marketplace-channels';
import { NEEDS_PAYMENT, unpaidOnlineSql } from '../orders/unpaid-online';

const LIMIT = 300;

export interface UnpaidOrder {
  id: number;
  number: number;
  shopId: number;
  shopName: string;
  shopAddress: string;
  status: string;
  createdAt: Date;
  deliveryDate: Date | null;
  due: string;
  currency: string;
  method: string | null;
  // online: meant to be paid on a payment page. unknown: nobody wrote down how it is paid.
  kind: 'online' | 'unknown';
  // Why staff went on without the money, when they said so.
  reason: string | null;
}

// Orders that were prepared or delivered and have no payment, for the owner to chase.
// Money still to be collected at the door or the counter is not here, nor is what a
// marketplace collected. No customer is named: the owner finds them by order number.
@Injectable()
export class UnpaidOrdersService {
  constructor(private readonly db: DatabaseService) {}

  async list(): Promise<{ orders: UnpaidOrder[]; more: boolean }> {
    const online = unpaidOnlineSql('o');
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopOrderNumber, o.shopId, o.status, o.createdAt, o.deliveryDate, o.total, o.currency,
              o.giftCardAmount, o.storeCreditAmount, o.paymentMethod, ${online} AS online, k.reason,
              COALESCE(s.displayName, s.name) AS shopName, s.subdomain, s.domainType, s.customDomain, s.customDomainStatus
         FROM \`order\` o
         JOIN shop s ON s.id = o.shopId
         LEFT JOIN orderunpaidok k ON k.orderId = o.id
        WHERE s.practiceOfShopId IS NULL AND o.awaitingPayment = 0 AND o.status IN (${NEEDS_PAYMENT.map(() => '?').join(', ')})
          AND (${online}
               OR (o.paymentStatus = 'unpaid' AND o.paymentMethod IS NULL AND o.cashCollectedAt IS NULL
                   AND o.total - COALESCE(o.giftCardAmount, 0) - COALESCE(o.storeCreditAmount, 0) > 0
                   AND COALESCE(o.channel, '') NOT IN (${MARKETPLACE_ORDER_CHANNELS.map(() => '?').join(', ')})))
        ORDER BY online DESC, o.createdAt DESC, o.id DESC
        LIMIT ${LIMIT + 1}`,
      [...NEEDS_PAYMENT, ...MARKETPLACE_ORDER_CHANNELS],
    );
    return {
      more: rows.length > LIMIT,
      orders: rows.slice(0, LIMIT).map((r) => ({
        id: r.id as number,
        number: r.shopOrderNumber as number,
        shopId: r.shopId as number,
        shopName: r.shopName as string,
        shopAddress: storefrontUrl(r as unknown as ShopUrlFields, '/'),
        status: r.status as string,
        createdAt: r.createdAt as Date,
        deliveryDate: r.deliveryDate as Date | null,
        due: amountDueDecimal(r as unknown as AmountDueOrder),
        currency: r.currency as string,
        method: r.paymentMethod as string | null,
        kind: Number(r.online) ? 'online' : 'unknown',
        reason: (r.reason as string | null) ?? null,
      })),
    };
  }
}
