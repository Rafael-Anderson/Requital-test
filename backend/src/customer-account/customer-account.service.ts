import { requestLanguage } from '../common/request-language';
import {
  ArabicContentService,
  type OrderedLine,
} from '../translations/arabic-content.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { exportCustomerMetafields } from '../metafields/metafields.service';
import { deleteMetafieldValues } from '../metafields/metafield-cleanup';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { buildSetClause } from '../database/update.util';
import { trimDecimal } from '../database/decimal.util';
import type { RowDataPacket } from 'mysql2/promise';
import { normalizePhoneToE164 } from '../common/phone';
import type { CustomerRow, ShopRow } from '../db/types';
import type { CustomerContext } from '../customer-auth/customer-context';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { SaveAddressDto } from './dto/save-address.dto';
import { UpdateAddressDto } from './dto/update-address.dto';
import { InvoicesService } from '../invoices/invoices.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { PublicService } from '../public/public.service';
import { RegionsService, attachRegion } from '../regions/regions.service';
import { generateOpaqueToken, hashToken } from '../common/token-hash';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { clearRecipientsOnOrders } from '../gift-recipients/recipient-privacy';
import { GiftRecipientsService } from '../gift-recipients/gift-recipients.service';
import { anonymiseCustomerCrm } from '../customer-crm/crm-anonymise';
import { JobsService } from '../jobs/jobs.service';
import { anonymiseCustomerDeliveryProofs } from '../drivers/proof-photo-cleanup';
import { StoreCreditService } from '../store-credit/store-credit.service';
import { CustomerConsentService } from '../customer-crm/customer-consent.service';
import type { ConsentChannel } from '../customer-crm/consent-wording';
import { CustomerEmailVerificationService } from '../customer-auth/customer-email-verification.service';
import { isEmailVerified } from '../customer-auth/email-verified';
import { isWithinLoginCooldown } from '../customer-auth/login-lockout';
import { meaningfulVariantLabel } from '../common/variant-label';

// UAE PDPL: max one data-export request per customer per rolling 24h
// window — a courtesy/anti-abuse rate limit, not a hard security boundary,
// so a plain read-then-write check (not a CAS) is enough; the worst case
// under a race is two exports going out within the same narrow window.
const EXPORT_RATE_LIMIT_MS = 24 * 60 * 60 * 1000;
// Two-step delete (see requestDeletion/confirmDeletion): short-lived so a
// confirmationToken issued but never acted on can't be replayed much later.
const DELETION_TOKEN_LIFETIME_MINUTES = 10;
// Ceiling on customer.wishlist — the whole array is read on every account
// bootstrap and rewritten on every toggle, so it stays O(small). Far beyond
// any real shopper; at the cap an add is rejected (409), never silently
// dropped or evicted.
const WISHLIST_MAX = 100;

export interface CustomerAddress {
  id: string;
  label?: string;
  address: string;
  regionId?: number | null;
  area?: string;
  latitude?: number;
  longitude?: number;
}

interface OrderWithItems extends RowDataPacket {
  id: number;
  status: string;
  orderType: string | null;
  paymentStatus: string;
  paymentMethod: string | null;
  outletName: string;
  deliveryDate: Date | null;
  deliveryTimeSlot: string | null;
  customerAddress: string;
  // The person who gets the order when it is not the customer (NULL/NULL = the customer).
  receiverName: string | null;
  receiverPhone: string | null;
  receiverMessage: string | null;
  isGift: number;
  giftHidePrices: number;
  giftHideSender: number;
  deliveryFee: string | null;
  taxAmount: string | null;
  discountAmount: string | null;
  total: string;
  trackingToken: string | null;
  createdAt: Date;
  orderitem: {
    productName: string;
    variantLabel: string | null;
    quantity: number;
    priceAtPurchase: string;
  }[];
}

@Injectable()
export class CustomerAccountService {
  constructor(
    private readonly db: DatabaseService,
    private readonly invoicesService: InvoicesService,
    private readonly auditLogService: AuditLogService,
    private readonly publicService: PublicService,
    private readonly regionsService: RegionsService,
    private readonly consentService: CustomerConsentService,
    private readonly storeCreditService: StoreCreditService,
    private readonly jobs: JobsService,
    private readonly emailVerification: CustomerEmailVerificationService,
    private readonly loyaltyService: LoyaltyService,
    private readonly giftRecipients: GiftRecipientsService,
  ) {}

  getInvoiceHtml(ctx: CustomerContext, orderId: number) {
    return this.invoicesService.renderHtmlForCustomerOrder(
      ctx.shopId,
      ctx.customerId,
      orderId,
    );
  }

  async getProfile(ctx: CustomerContext) {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    return this.toProfileResponse(customer);
  }

  async updateProfile(ctx: CustomerContext, dto: UpdateProfileDto) {
    const current = await this.findCustomerOrThrow(ctx.customerId);
    const emailChanged =
      dto.email !== undefined &&
      dto.email.trim().toLowerCase() !== (current.email ?? '').toLowerCase();
    // Replacing the address of an account that already has a verified one is
    // the step that would redirect password resets, so a session alone (which
    // can be stolen) is not enough: the current password is required, with the
    // same progressive lockout as login. An account with nothing verified yet
    // has nothing to protect and can set its address freely (it stays unproven
    // until the new address is verified).
    if (emailChanged && current.verifiedEmail) {
      if (isWithinLoginCooldown(current)) {
        throw new ForbiddenException('Too many attempts. Try again shortly.');
      }
      const ok =
        !!dto.currentPassword &&
        !!current.passwordHash &&
        (await bcrypt.compare(dto.currentPassword, current.passwordHash));
      if (!ok) {
        await this.db.execute(
          `UPDATE customer SET failedLoginAttempts = failedLoginAttempts + 1, lastFailedLoginAt = ? WHERE id = ?`,
          [new Date(), current.id],
        );
        throw new ForbiddenException(
          'Enter your current password to change your email',
        );
      }
    }
    try {
      // currentPassword is a credential, not a column.
      const set = buildSetClause({
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
      });
      if (set) {
        await this.db.execute(
          // A phone proof belongs to the number it was given for. Read before the
          // new number is written (MySQL assigns left to right).
          `UPDATE customer SET phoneVerifiedAt = IF(? IS NULL OR phone = ?, phoneVerifiedAt, NULL), ${set.setClause} WHERE id = ?`,
          [dto.phone ?? null, dto.phone ?? null, ...set.params, ctx.customerId],
        );
      }
      const customer = await this.findCustomerOrThrow(ctx.customerId);
      if (emailChanged) {
        // verifiedEmail is deliberately untouched: the old proven address stays
        // the reset destination until the new one is verified. Best effort, the
        // profile change itself has already succeeded.
        await this.afterEmailChange(ctx.shopId, customer, current);
      }
      return this.toProfileResponse(customer);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          'Another account with this phone number already exists',
        );
      }
      throw error;
    }
  }

  // Verification link to the NEW address, and a notice to the old verified one.
  private async afterEmailChange(
    shopId: number,
    customer: CustomerRow,
    before: CustomerRow,
  ) {
    const shop = await this.findShop(shopId);
    await this.emailVerification
      .sendForCustomer(shop, customer)
      .catch(() => undefined);
    if (before.verifiedEmail) {
      await this.emailVerification
        .sendEmailChangedNotice(shop, before.name, before.verifiedEmail)
        .catch(() => undefined);
    }
  }

  // Authenticated "send me the link again" (generic answer, throttled per account
  // inside the service).
  async requestEmailVerification(ctx: CustomerContext) {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    const shop = await this.findShop(ctx.shopId);
    await this.emailVerification
      .sendForCustomer(shop, customer)
      .catch(() => undefined);
    return { success: true as const };
  }

  private async findShop(shopId: number): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!rows[0]) throw new NotFoundException('Shop not found');
    return rows[0];
  }

  // UAE PDPL data export — every piece of PII this shop holds for the
  // requesting customer, strictly scoped to (ctx.customerId, ctx.shopId):
  // the same phone/email on a different shop is a genuinely different
  // customer row (see the [shopId, phone] unique index), never included
  // here. Read-only — never generates or changes anything the customer
  // couldn't already see via the other account endpoints, just bundles it
  // into one downloadable file.
  async exportData(ctx: CustomerContext) {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    if (
      customer.lastDataExportAt &&
      Date.now() - customer.lastDataExportAt.getTime() < EXPORT_RATE_LIMIT_MS
    ) {
      const retryAt = new Date(
        customer.lastDataExportAt.getTime() + EXPORT_RATE_LIMIT_MS,
      );
      throw new BadRequestException(
        `You can request your data once every 24 hours. Try again after ${retryAt.toISOString()}`,
      );
    }

    const orders = await this.fetchOrdersWithItems(ctx.customerId, ctx.shopId);

    await this.db.execute(
      `UPDATE customer SET lastDataExportAt = ? WHERE id = ?`,
      [new Date(), ctx.customerId],
    );
    await this.logCustomerAction(
      ctx.shopId,
      ctx.customerId,
      'CUSTOMER_DATA_EXPORT',
    );

    return {
      exportedAt: new Date().toISOString(),
      profile: this.toProfileResponse(customer),
      // When the holder last proved control of the phone with a one-time code.
      phoneVerifiedAt: customer.phoneVerifiedAt,
      addresses: (customer.addresses as CustomerAddress[] | null) ?? [],
      // The people they send gifts to, and the reminders they asked for.
      ...(await this.giftRecipients.exportFor(ctx)),
      wishlist: this.readWishlist(customer),
      // Custom-field values the merchant holds on this customer (personal
      // data, so part of the export whatever its storefront visibility).
      customFields: await exportCustomerMetafields(
        this.db,
        ctx.shopId,
        ctx.customerId,
      ),
      orders: orders.map((o) => ({
        ...this.toOrderSummary(o, false),
        receiverMessage: o.receiverMessage ?? null,
      })),
      // What the customer agreed to receive, when, and under which wording
      // (CUS-11). Staff notes and tags are the merchant's internal working data
      // and are deliberately not part of this customer-facing export.
      marketingConsent: await this.consentService.exportFor(
        ctx.shopId,
        ctx.customerId,
      ),
      // Store credit the shop holds for them: balances and every ledger entry.
      storeCredit: await this.storeCreditService.overview(
        ctx.shopId,
        ctx.customerId,
        true,
      ),
      // Loyalty points the shop holds for them: balance and every ledger entry.
      loyalty: await this.loyaltyService.exportFor(
        ctx.shopId,
        ctx.customerId,
      ),
    };
  }

  // The customer's own balance(s), for checkout and the account page.
  async getStoreCredit(ctx: CustomerContext) {
    const [balances, entries] = await Promise.all([
      this.storeCreditService.balances(ctx.shopId, ctx.customerId),
      this.storeCreditService.entries(ctx.shopId, ctx.customerId, 1, 20, true),
    ]);
    return { balances, entries };
  }

  // CUS-11 storefront account toggle. The wording and its version are the
  // server's (CustomerConsentService), never the client's.
  async getConsent(ctx: CustomerContext) {
    const [wording, channels] = await Promise.all([
      this.consentService.wordingFor(ctx.shopId),
      this.consentService.channelsFor(ctx.shopId, ctx.customerId),
    ]);
    return { wording, channels };
  }

  async setConsent(
    ctx: CustomerContext,
    channel: ConsentChannel,
    granted: boolean,
  ) {
    const channels = await this.consentService.recordByCustomer(
      ctx.shopId,
      ctx.customerId,
      channel,
      granted,
    );
    return { channels };
  }

  // Step 1 of 2 — issues a short-lived confirmationToken rather than
  // deleting immediately, so a single stray/CSRF'd DELETE call can't
  // anonymise an account outright; the caller must present this same token
  // back to confirmDeletion within DELETION_TOKEN_LIFETIME_MINUTES. Reuses
  // `customerauthtoken` (same opaque-token + hash-at-rest + single-use-CAS
  // shape as password-reset) with its own 'account_deletion' purpose,
  // rather than a new table.
  async requestDeletion(ctx: CustomerContext) {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    if (this.isAnonymised(customer)) {
      return { alreadyDeleted: true as const };
    }

    const raw = generateOpaqueToken();
    await this.db.execute(
      `INSERT INTO customerauthtoken (customerId, purpose, tokenHash, expiresAt) VALUES (?, ?, ?, ?)`,
      [
        ctx.customerId,
        'account_deletion',
        hashToken(raw),
        new Date(Date.now() + DELETION_TOKEN_LIFETIME_MINUTES * 60 * 1000),
      ],
    );
    return {
      alreadyDeleted: false as const,
      confirmationToken: raw,
      expiresInMinutes: DELETION_TOKEN_LIFETIME_MINUTES,
    };
  }

  // Step 2 of 2 — executes the anonymisation. Idempotent: calling this
  // again on an already-anonymised customer (a second confirm click, a
  // retried request) is a no-op success rather than an error — in practice
  // this is also enforced one layer up by CustomerAuthGuard itself, since
  // anonymisation clears passwordHash and every bearer token for this
  // customer stops authenticating immediately (see anonymiseCustomer's own
  // comment), but this check keeps the service safe to call directly too.
  async confirmDeletion(ctx: CustomerContext, token: string) {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    if (this.isAnonymised(customer)) {
      return { success: true as const };
    }

    const storedRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM customerauthtoken WHERE tokenHash = ?`,
      [hashToken(token)],
    );
    const stored = storedRows[0];
    if (
      !stored ||
      stored.purpose !== 'account_deletion' ||
      stored.customerId !== ctx.customerId ||
      (stored.expiresAt as Date) < new Date()
    ) {
      throw new BadRequestException(
        'This confirmation link is invalid or has expired',
      );
    }
    // Single-use CAS, same pattern as CustomerAuthService.resetPassword —
    // a second delivery of the same token (double-click, retry) can't
    // re-run the anonymisation twice.
    const claimed = await this.db.execute(
      `UPDATE customerauthtoken SET usedAt = ? WHERE id = ? AND usedAt IS NULL`,
      [new Date(), stored.id],
    );
    if (claimed.affectedRows === 0) {
      throw new BadRequestException(
        'This confirmation link has already been used',
      );
    }

    await this.anonymiseCustomer(ctx.shopId, ctx.customerId);
    return { success: true as const };
  }

  private isAnonymised(customer: { email: string | null }): boolean {
    return customer.email?.endsWith('@deleted.requital') ?? false;
  }

  // Anonymises, not hard-deletes — orders/draftorder/giftcard/
  // discountredemption rows keep their real customerId FK pointing at this
  // now-scrubbed row (merchant order-history records are explicitly out of
  // scope for this deletion, per the task), only the customer's own PII is
  // scrubbed.
  private async anonymiseCustomer(shopId: number, customerId: number) {
    // One-time-code rows are keyed by the phone itself, which the UPDATE below
    // overwrites, so they are deleted first (they hold only a code hash and a
    // proof hash, but the phone is the personal data).
    const phoneRows = await this.db.query<RowDataPacket[]>(
      `SELECT c.phone, c.email, s.countryCode FROM customer c JOIN shop s ON s.id = c.shopId
        WHERE c.id = ? AND c.shopId = ?`,
      [customerId, shopId],
    );
    if (phoneRows[0]) {
      const e164 = normalizePhoneToE164(
        String(phoneRows[0].phone),
        phoneRows[0].countryCode as string | null,
      );
      if (e164) {
        await this.db.execute(
          `DELETE FROM phoneotp WHERE shopId = ? AND phone = ?`,
          [shopId, e164],
        );
      }
    }
    // MKT-1: campaign mail. The old address is read above (the UPDATE below
    // overwrites it). Past campaign rows keep their counts but lose the address and
    // the address goes on the shop's do-not-contact list: that record (an address
    // and a reason, no name) is KEPT on purpose, because deleting it would let a
    // confirmed newsletter row for the same address be mailed again.
    // Tables they booked: the booking stays in the shop's day, the person does not.
    if (phoneRows[0]?.phone)
      await this.db.execute(
        `UPDATE posbooking SET name = NULL, phone = NULL, note = NULL WHERE shopId = ? AND phone = ?`,
        [shopId, phoneRows[0].phone],
      );
    const oldEmail = phoneRows[0]?.email as string | null | undefined;
    if (oldEmail && !oldEmail.endsWith('@deleted.requital')) {
      await this.db.execute(
        `UPDATE campaignrecipient SET email = NULL
          WHERE shopId = ? AND email = ?`,
        [shopId, oldEmail],
      );
      await this.db.execute(
        `INSERT INTO emailsuppression (shopId, email, reason)
         VALUES (?, ?, 'manual') ON DUPLICATE KEY UPDATE id = id`,
        [shopId, oldEmail],
      );
    }
    await this.db.execute(
      `UPDATE customer SET name = ?, email = ?, phone = ?, birthday = NULL, addresses = NULL, wishlist = NULL, passwordHash = NULL, verifiedEmail = NULL, emailVerifiedAt = NULL, phoneVerifiedAt = NULL WHERE id = ?`,
      [
        'Deleted User',
        // Derived from the customer's own (globally unique) id, not a
        // fresh randomUUID() per call — this is what makes anonymisation
        // itself idempotent. confirmDeletion already guards against a
        // normal second call via isAnonymised(), but a random value here
        // would still mean two genuinely concurrent writes (e.g. two
        // outstanding confirmationTokens for the same customer, both
        // confirmed around the same moment, both passing the pre-write
        // isAnonymised() check before either has written yet) leave the
        // row in a different final state depending on write order, and
        // double the audit-log entries. A stable, id-derived value means
        // every call — racing or retried — converges on the exact same
        // result.
        `deleted-${customerId}@deleted.requital`,
        // `phone` is NOT NULL and part of the @@unique([shopId, phone])
        // index — a literal null isn't possible without widening the
        // column (a real schema change, out of proportion for this task).
        // customerId is a global autoincrement id (not scoped per shop),
        // so this is guaranteed unique across every shop's [shopId, phone]
        // rows too, same reasoning as the email above.
        `DELETED-${customerId}`,
        customerId,
      ],
    );
    // Custom-field values on the customer are personal data: scrubbed with the
    // rest of the profile (the definitions stay, they are the shop's own).
    await deleteMetafieldValues(this.db, 'customer', [customerId]);
    // CRM data: notes deleted, marketing consent withdrawn, ledger/merge text
    // scrubbed. See customer-crm/crm-anonymise.ts.
    await anonymiseCustomerCrm(this.db, shopId, customerId);
    // The people they sent gifts to never signed up: gone from the finished orders
    // too (the saved ones go with the CRM data above).
    await clearRecipientsOnOrders(this.db, { shopId, customerId });
    // SHP-5: proof-of-delivery photos of this customer's orders are removed.
    await anonymiseCustomerDeliveryProofs(
      this.db,
      this.jobs,
      shopId,
      customerId,
    );
    // MKT-14: the online identifiers an order captured for ad attribution (click
    // ids, Meta browser cookies, user agent) are personal data too. The UTM
    // source/medium/campaign stay, so the merchant's attribution report does not
    // change. A path that does not exist in a given row is a no-op.
    await this.db.execute(
      `UPDATE \`order\`
          SET attributionJson = JSON_REMOVE(attributionJson,
            '$.fbp', '$.fbc', '$.clientUserAgent',
            '$.firstTouch.gclid', '$.firstTouch.fbclid', '$.firstTouch.ttclid',
            '$.lastTouch.gclid', '$.lastTouch.fbclid', '$.lastTouch.ttclid')
        WHERE customerId = ? AND shopId = ? AND attributionJson IS NOT NULL`,
      [customerId, shopId],
    );
    // F1: the map pin the customer placed at checkout is location data. The
    // order keeps its typed address (the merchant's record), not the coordinates.
    await this.db.execute(
      `UPDATE \`order\` SET dropoffLatitude = NULL, dropoffLongitude = NULL
        WHERE customerId = ? AND shopId = ?`,
      [customerId, shopId],
    );
    // Deleting the account withdraws any consent to publish their feedback:
    // the review stops being served at once (the public read requires
    // publishConsent = 1) while the merchant's own order record is kept.
    await this.db.execute(
      `UPDATE surveyresponse s JOIN \`order\` o ON o.id = s.orderId
          SET s.publishConsent = 0, s.featuredAt = NULL
        WHERE o.customerId = ? AND o.shopId = ?`,
      [customerId, shopId],
    );
    // The feedback links in old emails stop working too.
    await this.db.execute(
      `UPDATE surveyresponse s JOIN \`order\` o ON o.id = s.orderId
          SET s.token = LEFT(UPPER(SHA2(CONCAT(s.token, ?), 256)), 32)
        WHERE o.customerId = ? AND o.shopId = ?`,
      [generateOpaqueToken(), customerId, shopId],
    );
    await this.db.execute(
      `UPDATE customerrefreshtoken SET revokedAt = ? WHERE customerId = ? AND revokedAt IS NULL`,
      [new Date(), customerId],
    );
    // Any outstanding password-reset/deletion-confirmation tokens for this
    // customer are dead the moment the account is gone.
    await this.db.execute(
      `UPDATE customerauthtoken SET usedAt = ? WHERE customerId = ? AND usedAt IS NULL`,
      [new Date(), customerId],
    );
    await this.logCustomerAction(shopId, customerId, 'CUSTOMER_DATA_DELETION');
  }

  // A customer is not a staff user, and auditlog.actorUserId is nullable, so a
  // customer-triggered action is recorded with NO user and the label "customer
  // (self-service)" rather than being attributed to a borrowed shop admin.
  private async logCustomerAction(
    shopId: number,
    customerId: number,
    action: 'CUSTOMER_DATA_EXPORT' | 'CUSTOMER_DATA_DELETION',
  ) {
    await this.auditLogService.log(
      { shopId, actorUserId: null, actorLabel: 'customer (self-service)' },
      {
        action,
        entityType: 'customer',
        entityId: customerId,
        metadata: { triggeredBy: 'customer-self-service' },
      },
    );
  }

  // Not outlet-scoped — a customer's order history spans every branch of
  // this shop they've ordered from, same as the admin CRM's per-customer
  // order list (CustomersService.findOne).
  async listOrders(ctx: CustomerContext) {
    const orders = await this.fetchOrdersWithItems(ctx.customerId, ctx.shopId);
    // One query for every order's invoice existence rather than N+1 —
    // "Download Invoice" only ever renders for the storefront-facing
    // INVOICE type, never PACKING_SLIP (that stays admin/courier-only).
    const invoicedOrderIds = await this.invoicedOrderIds(
      orders.map((o) => o.id),
    );
    return orders.map((o) =>
      this.toOrderSummary(o, invoicedOrderIds.has(o.id)),
    );
  }

  // customerId AND shopId both in the WHERE — an id belonging to another
  // customer (even one in this same shop) or another shop entirely simply
  // doesn't match, and returns the same 404 either way, never leaking which
  // case it was.
  async getOrder(ctx: CustomerContext, id: number) {
    const orders = await this.fetchOrdersWithItems(
      ctx.customerId,
      ctx.shopId,
      id,
    );
    const order = orders[0];
    if (!order) {
      throw new NotFoundException(`Order ${id} not found`);
    }
    const invoicedOrderIds = await this.invoicedOrderIds([order.id]);
    return this.toOrderSummary(order, invoicedOrderIds.has(order.id));
  }

  // Two queries (orders+outlet, then their items keyed by orderId) rather
  // than one multi-JOIN — orderitem is a one-to-many relation per order, so
  // joining it directly would fan out the order/outlet columns across
  // however many line items each order has.
  private async fetchOrdersWithItems(
    customerId: number,
    shopId: number,
    onlyOrderId?: number,
  ): Promise<OrderWithItems[]> {
    const conditions = [
      'o.customerId = ?',
      'o.shopId = ?',
      'o.awaitingPayment = 0',
    ];
    const params: number[] = [customerId, shopId];
    if (onlyOrderId !== undefined) {
      conditions.push('o.id = ?');
      params.push(onlyOrderId);
    }
    const orders = await this.db.query<RowDataPacket[]>(
      `SELECT o.*, otl.name AS outletName, otl.nameAr AS outletNameAr
       FROM \`order\` o
       JOIN outlet otl ON otl.id = o.outletId
       WHERE ${conditions.join(' AND ')}
       ORDER BY o.createdAt DESC`,
      params,
    );
    if (orders.length === 0) return [];

    const orderIds = orders.map((o) => o.id as number);
    const items = await this.db.query<RowDataPacket[]>(
      `SELECT orderId, productId, productName, variantLabel, quantity, priceAtPurchase
       FROM orderitem WHERE orderId IN (${orderIds.map(() => '?').join(', ')})`,
      orderIds,
    );
    const inArabic = requestLanguage() === 'ar';
    if (inArabic) {
      const names = await ArabicContentService.on(this.db).orderLineNames(
        shopId,
        items as unknown as OrderedLine[],
      );
      items.forEach((item, i) => Object.assign(item, names[i]));
    }
    const itemsByOrder = new Map<number, OrderWithItems['orderitem']>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId as number) ?? [];
      list.push({
        productName: item.productName as string,
        variantLabel: meaningfulVariantLabel(item.productName as string, item.variantLabel as string | null),
        quantity: item.quantity as number,
        priceAtPurchase: item.priceAtPurchase as string,
      });
      itemsByOrder.set(item.orderId as number, list);
    }

    return orders.map(
      (o) =>
        ({
          ...o,
          outletName: ((inArabic && o.outletNameAr) || o.outletName) as string,
          orderitem: itemsByOrder.get(o.id as number) ?? [],
        }) as OrderWithItems,
    );
  }

  private async invoicedOrderIds(orderIds: number[]): Promise<Set<number>> {
    if (orderIds.length === 0) return new Set();
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT orderId FROM invoice WHERE orderId IN (${orderIds.map(() => '?').join(', ')}) AND type = 'INVOICE'`,
      orderIds,
    );
    return new Set(rows.map((r) => r.orderId as number));
  }

  // The stored JSON, untouched. Every read-modify-write below works on this so a
  // decorated `region` object can never be written back into the column.
  private async loadAddresses(
    ctx: CustomerContext,
  ): Promise<CustomerAddress[]> {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    return (customer.addresses as CustomerAddress[] | null) ?? [];
  }

  async listAddresses(ctx: CustomerContext) {
    return attachRegion(this.db, await this.loadAddresses(ctx));
  }

  async createAddress(ctx: CustomerContext, dto: SaveAddressDto) {
    const addresses = await this.loadAddresses(ctx);
    const region = await this.regionsService.resolveForShop(ctx.shopId, dto, {
      required: true,
    });
    const { regionId: _r, ...rest } = dto;
    void _r;
    const address: CustomerAddress = {
      id: randomUUID().slice(0, 8),
      ...rest,
      regionId: region.regionId,
    };
    await this.db.execute(`UPDATE customer SET addresses = ? WHERE id = ?`, [
      JSON.stringify([...addresses, address]),
      ctx.customerId,
    ]);
    return (await attachRegion(this.db, [address]))[0];
  }

  async updateAddress(
    ctx: CustomerContext,
    addressId: string,
    dto: UpdateAddressDto,
  ) {
    const addresses = await this.loadAddresses(ctx);
    const index = addresses.findIndex((a) => a.id === addressId);
    if (index === -1) {
      throw new NotFoundException(`Address ${addressId} not found`);
    }
    const { regionId: _r, ...rest } = dto;
    void _r;
    // Only re-resolved when the caller changes the region.
    const region =
      dto.regionId != null
        ? await this.regionsService.resolveForShop(ctx.shopId, dto, {
            required: true,
          })
        : undefined;
    const updated: CustomerAddress = {
      ...addresses[index],
      ...rest,
      ...(region && { regionId: region.regionId }),
    };
    addresses[index] = updated;
    await this.db.execute(`UPDATE customer SET addresses = ? WHERE id = ?`, [
      JSON.stringify(addresses),
      ctx.customerId,
    ]);
    return (await attachRegion(this.db, [updated]))[0];
  }

  async deleteAddress(ctx: CustomerContext, addressId: string) {
    const addresses = await this.loadAddresses(ctx);
    if (!addresses.some((a) => a.id === addressId)) {
      throw new NotFoundException(`Address ${addressId} not found`);
    }
    const next = addresses.filter((a) => a.id !== addressId);
    await this.db.execute(`UPDATE customer SET addresses = ? WHERE id = ?`, [
      JSON.stringify(next),
      ctx.customerId,
    ]);
    return { id: addressId, deleted: true };
  }

  // --- Wishlist -----------------------------------------------------------
  // Storage mirrors `addresses`: a JSON array (of bare product ids) on the
  // customer row, read-modify-written whole. Every method derives the
  // customer + shop from ctx — a productId in the URL/body is only ever an
  // array value + an existence check scoped to ctx.shopId, never a lookup
  // key that could cross a tenant boundary.

  // Raw ids — the hot path (the storefront wishlist context reads this on
  // every page for a logged-in shopper), so it's a single-row read with no
  // product resolution. Stale ids (product later deleted/archived) stay in
  // the array and are simply filtered out by listWishlistProducts.
  async listWishlistIds(ctx: CustomerContext): Promise<number[]> {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    return this.readWishlist(customer);
  }

  // Resolved product cards for the account wishlist page. aggregateStock so
  // the "Out of stock" treatment fires on a real cross-outlet total (the
  // account area has no outlet context). Order-preserving; unavailable /
  // deleted / cross-shop ids drop out here (getProductsByIds re-filters by
  // shopId + status='Available').
  async listWishlistProducts(ctx: CustomerContext) {
    const ids = await this.listWishlistIds(ctx);
    return this.publicService.getProductsByIds(ctx.shopId, ids, {
      aggregateStock: true,
    });
  }

  async addToWishlist(
    ctx: CustomerContext,
    productId: number,
  ): Promise<{ productIds: number[] }> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE id = ? AND shopId = ? AND status = 'Available'`,
      [productId, ctx.shopId],
    );
    if (!rows[0]) {
      // Covers not-found, another shop's product, and a draft/archived one —
      // one 404 either way, never leaking which.
      throw new NotFoundException(`Product ${productId} not found`);
    }
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    const current = this.readWishlist(customer);
    if (current.includes(productId)) {
      return { productIds: current };
    }
    if (current.length >= WISHLIST_MAX) {
      throw new ConflictException(
        `Your wishlist is full (${WISHLIST_MAX} items). Remove one to add more.`,
      );
    }
    const next = [...current, productId];
    await this.db.execute(`UPDATE customer SET wishlist = ? WHERE id = ?`, [
      JSON.stringify(next),
      ctx.customerId,
    ]);
    return { productIds: next };
  }

  // Idempotent: removing an id that isn't there is a no-op success, same
  // shape as deleteAddress's tolerance for a re-issued delete.
  async removeFromWishlist(
    ctx: CustomerContext,
    productId: number,
  ): Promise<{ productIds: number[] }> {
    const customer = await this.findCustomerOrThrow(ctx.customerId);
    const current = this.readWishlist(customer);
    if (!current.includes(productId)) {
      return { productIds: current };
    }
    const next = current.filter((id) => id !== productId);
    await this.db.execute(`UPDATE customer SET wishlist = ? WHERE id = ?`, [
      JSON.stringify(next),
      ctx.customerId,
    ]);
    return { productIds: next };
  }

  // customer.wishlist is a real MySQL JSON column (auto-parsed by the mysql2
  // pool, same as addresses) — coerce defensively anyway: NULL ⇒ [], and
  // drop anything that isn't a positive integer so one bad write can't wedge
  // every later read.
  private readWishlist(customer: { wishlist: unknown }): number[] {
    const raw: unknown = customer.wishlist;
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[]).filter(
      (v): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0,
    );
  }

  private async findCustomerOrThrow(
    customerId: number,
  ): Promise<CustomerRow & RowDataPacket> {
    const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer WHERE id = ?`,
      [customerId],
    );
    if (!rows[0]) {
      throw new NotFoundException(`Customer ${customerId} not found`);
    }
    return rows[0];
  }

  private toProfileResponse(customer: {
    id: number;
    shopId: number;
    name: string;
    phone: string;
    email: string | null;
    verifiedEmail: string | null;
    registeredAt: Date | null;
    createdAt: Date;
  }) {
    const {
      id,
      shopId,
      name,
      phone,
      email,
      verifiedEmail,
      registeredAt,
      createdAt,
    } = customer;
    return {
      id,
      shopId,
      name,
      phone,
      email,
      emailVerified: isEmailVerified({ email, verifiedEmail }),
      registeredAt,
      createdAt,
    };
  }

  private toOrderSummary(order: OrderWithItems, hasInvoice: boolean) {
    return {
      id: order.id,
      // What the customer is shown ("Order #12"); `id` stays the identity.
      shopOrderNumber: order.shopOrderNumber,
      // The order's own captured currency, not whatever the shop is set to today.
      currency: order.currency,
      status: order.status,
      orderType: order.orderType,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      outletName: order.outletName,
      deliveryDate: order.deliveryDate,
      deliveryTimeSlot: order.deliveryTimeSlot,
      customerAddress: order.customerAddress,
      receiverName: order.receiverName ?? null,
      receiverPhone: order.receiverPhone ?? null,
      isGift: Boolean(order.isGift),
      giftHidePrices: Boolean(order.giftHidePrices),
      giftHideSender: Boolean(order.giftHideSender),
      items: order.orderitem,
      deliveryFee: order.deliveryFee,
      // trimDecimal, like the public tracking route already did. Without it this
      // returned the raw DECIMAL(65,30) and the account page rendered
      // "0.000000000000000000000000000000".
      taxAmount: trimDecimal(order.taxAmount),
      discountAmount: order.discountAmount,
      total: order.total,
      trackingToken: order.trackingToken,
      createdAt: order.createdAt,
      hasInvoice,
    };
  }
}
