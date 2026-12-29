import {
  ConflictException,
  HttpException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { retryOnLockConflict } from '../database/mysql-errors';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import { createLogger } from '../common/logging/logger';
import {
  requestLanguage,
  type ShopperLanguage,
} from '../common/request-language';
import { storefrontUrl } from '../common/storefront-url';
import { DraftOrdersService } from '../draft-orders/draft-orders.service';
import { isGatewayCurrencyBlocked } from '../payments/blocked-gateway-currencies';
import type { WebhookResult } from '../payments/payment-provider.interface';
import { PaymentProviderRegistry } from '../payments/payment-provider.registry';
import { PaymentSettingsService } from '../payments/payment-settings.service';
import { PaymentsService } from '../payments/payments.service';
import {
  CompanyCoreService,
  execOn,
  type InvoicePolicy,
  type ShopFacts,
} from './company-core.service';
import { CompanyAlertsService } from './company-alerts.service';
import { CompanyInvoicesService, openOf } from './company-invoices.service';
import { CompanyMoneyService } from './company-money.service';
import { CompanyPapersService } from './company-papers.service';
import { minorOf } from './company-rules';

const logger = createLogger('CompanyCharges');
const ASK_AFTER_MINUTES = 15;
const GIVE_UP_DAYS = 7;

type Subject =
  | { what: 'deposit' | 'all'; quoteId: number }
  | { what: 'invoices'; invoiceIds: number[] };

export interface NewCharge {
  shop: ShopFacts;
  companyId: number;
  subject: Subject;
  amount: number;
  currency: string;
  label: string;
  customerName: string;
  customerEmail: string | null;
  // Where the card page sends them back to, on the shop's own site.
  back: string;
}

// Card payments of companies, through the shop's own card company. What was paid is only
// ever believed from the card company: its message, or its answer when we ask.
@Injectable()
export class CompanyChargesService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly invoices: CompanyInvoicesService,
    private readonly money: CompanyMoneyService,
    private readonly papers: CompanyPapersService,
    private readonly alerts: CompanyAlertsService,
    private readonly drafts: DraftOrdersService,
    private readonly payments: PaymentsService,
    private readonly providers: PaymentProviderRegistry,
    private readonly settings: PaymentSettingsService,
  ) {}

  onModuleInit() {
    this.payments.onCompanyPaid((chargeId, gateway, result, shopId) =>
      this.apply(chargeId, gateway, result, shopId),
    );
  }

  async cardAvailable(shop: ShopFacts, currency: string) {
    return (
      (await this.drafts.cardAvailable(shop.id)) &&
      !isGatewayCurrencyBlocked(shop.row.paymentGateway as string, currency)
    );
  }

  // One open card page for the same thing at a time: an older one is closed first, and if
  // it turns out to be paid, there is nothing left to do.
  async start(
    p: NewCharge,
  ): Promise<
    { alreadyPaid: true } | { alreadyPaid: false; checkoutUrl: string }
  > {
    const { shop } = p;
    if (!(await this.cardAvailable(shop, p.currency)))
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'card_unavailable',
        message:
          'Card payment is temporarily unavailable. Please contact the shop.',
      });
    if (await this.settleOpen(shop.id, p.companyId, p.subject))
      return { alreadyPaid: true };
    const gateway = shop.row.paymentGateway as string;
    const credentials = await this.settings.resolveCredentials(
      shop.id,
      gateway,
    );
    const res = await this.db.execute(
      `INSERT INTO companycharge (shopId, companyId, quoteId, partsJson, amount, currency, gateway) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        shop.id,
        p.companyId,
        'quoteId' in p.subject ? p.subject.quoteId : null,
        JSON.stringify({ ...p.subject, email: p.customerEmail }),
        p.amount,
        p.currency,
        gateway,
      ],
    );
    const chargeId = res.insertId;
    const language: ShopperLanguage | undefined = shop.row.arabicEnabled
      ? requestLanguage()
      : undefined;
    try {
      const session = await this.providers.get(gateway).createCheckoutSession({
        shopId: shop.id,
        orderId: 0,
        orderNumber: 0,
        company: {
          chargeId,
          label: p.label,
          customerName: p.customerName,
          customerEmail: p.customerEmail,
        },
        amount: p.amount,
        currency: p.currency,
        successUrl: storefrontUrl(
          shop.row as never,
          `${p.back}?paid=1`,
          language,
        ),
        cancelUrl: storefrontUrl(shop.row as never, p.back, language),
        language,
        credentials,
      });
      await this.settings.observeProviderCall(shop.id, gateway, credentials, {
        ok: true,
      });
      await this.db.execute(
        `UPDATE companycharge SET sessionId = ?, lastCheckedAt = NOW(3) WHERE id = ? AND shopId = ?`,
        [session.providerReference, chargeId, shop.id],
      );
      return { alreadyPaid: false, checkoutUrl: session.checkoutUrl };
    } catch (err) {
      await this.settings
        .observeProviderCall(shop.id, gateway, credentials, {
          ok: false,
          error: err,
        })
        .catch(() => undefined);
      await this.db.execute(
        `UPDATE companycharge SET status = 'failed' WHERE id = ? AND shopId = ? AND status = 'open'`,
        [chargeId, shop.id],
      );
      logger.warn('company card page could not be opened', {
        shopId: shop.id,
        chargeId,
        error: err instanceof Error ? err.name : 'unknown',
      });
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'card_unavailable',
        message:
          'Card payment is temporarily unavailable. Please try again or contact the shop.',
      });
    }
  }

  private async openFor(shopId: number, companyId: number, s: Subject) {
    const rows = await this.core.pool(
      `SELECT * FROM companycharge WHERE shopId = ? AND companyId = ? AND status = 'open' AND sessionId IS NOT NULL ORDER BY id`,
      [shopId, companyId],
    );
    return rows.filter((r) => {
      const was = r.partsJson as Subject;
      return 'quoteId' in s
        ? r.quoteId === s.quoteId
        : 'invoiceIds' in was &&
            was.invoiceIds.some((id) => s.invoiceIds.includes(id));
    });
  }

  // True when one of them turned out to be paid.
  private async settleOpen(shopId: number, companyId: number, s: Subject) {
    for (const c of await this.openFor(shopId, companyId, s)) {
      if ((await this.ask(c)) === 'paid') return true;
      const provider = this.providers.get(c.gateway as string);
      const credentials = await this.settings.resolveCredentials(
        shopId,
        c.gateway as string,
      );
      const closed = await provider
        .closeSession?.(c.sessionId as string, credentials)
        .catch(() => false);
      // Not closed: perhaps paid this second.
      if (!closed && (await this.ask(c)) === 'paid') return true;
      if (closed)
        await this.db.execute(
          `UPDATE companycharge SET status = 'expired' WHERE id = ? AND shopId = ? AND status = 'open'`,
          [c.id, shopId],
        );
    }
    return false;
  }

  // Back from the card page: ask now instead of waiting for the message. True while the
  // card company has no answer yet.
  async check(shopId: number, companyId: number, s: Subject): Promise<boolean> {
    let waiting = false;
    for (const c of await this.openFor(shopId, companyId, s))
      if ((await this.ask(c)) === 'open') waiting = true;
    return waiting;
  }

  private async ask(c: RowDataPacket): Promise<'paid' | 'open' | 'expired'> {
    const gateway = c.gateway as string;
    const shopId = c.shopId as number;
    const provider = this.providers.get(gateway);
    if (!provider.retrieveSessionOutcome || !c.sessionId) return 'open';
    const outcome = await provider
      .retrieveSessionOutcome(
        c.sessionId as string,
        await this.settings.resolveCredentials(shopId, gateway),
      )
      .catch((err: unknown) => {
        logger.warn('the card company did not answer about a payment', {
          shopId,
          chargeId: c.id as number,
          error: err instanceof Error ? err.name : 'unknown',
        });
        return null;
      });
    if (outcome?.status === 'paid') {
      await this.apply(
        c.id as number,
        gateway,
        {
          providerReference: `check:${c.sessionId as string}`,
          orderId: 0,
          companyChargeId: c.id as number,
          status: 'paid',
          chargeReference: outcome.chargeReference,
        },
        shopId,
      );
      return 'paid';
    }
    if (outcome?.status === 'expired') {
      await this.db.execute(
        `UPDATE companycharge SET status = 'expired' WHERE id = ? AND shopId = ? AND status = 'open'`,
        [c.id, shopId],
      );
      return 'expired';
    }
    return 'open';
  }

  // The money is there. Written down once, whoever says so first, with the invoice it
  // belongs to. If no invoice can be made for it, it stays as unused money of the company.
  async apply(
    chargeId: number,
    gateway: string,
    result: WebhookResult,
    shopId?: number,
  ) {
    const [c] = await this.core.pool(
      `SELECT * FROM companycharge WHERE id = ?`,
      [chargeId],
    );
    if (
      !c ||
      c.gateway !== gateway ||
      (shopId !== undefined && c.shopId !== shopId)
    ) {
      logger.warn('a company payment does not belong here, ignored', {
        chargeId,
        shopId,
      });
      return;
    }
    if (result.status === 'failed') {
      await this.db.execute(
        `UPDATE companycharge SET status = 'failed' WHERE id = ? AND status = 'open'`,
        [chargeId],
      );
      return;
    }
    const shop = await this.core.shop(c.shopId as number);
    const subject = c.partsJson as Subject & { email: string | null };
    const currency = c.currency as string;
    const amount = minorOf(c.amount as string, currency);
    const done = await retryOnLockConflict(() =>
      this.db.transaction(async (conn) => {
        const exec = execOn(conn);
        const company = await this.core.lockCompany(
          conn,
          shop.id,
          c.companyId as number,
        );
        const [res] = await conn.query<ResultSetHeader>(
          `UPDATE companycharge SET status = 'paid', paidAt = NOW(3), gatewayReference = ?, chargeReference = ? WHERE id = ? AND status <> 'paid'`,
          [
            result.providerReference.slice(0, 191),
            result.chargeReference?.slice(0, 191) ?? null,
            chargeId,
          ],
        );
        if (res.affectedRows !== 1) return null;
        const payment = {
          companyId: c.companyId as number,
          direction: 'in' as const,
          paidOn: shop.today,
          method: 'card_online',
          reference: (result.chargeReference ?? result.providerReference).slice(
            0,
            191,
          ),
          amount,
          currency,
          note: null,
          outletId: null,
          chargeId,
          clientKey: null,
          userId: null,
        };
        let ids: number[] = [];
        if ('invoiceIds' in subject) ids = subject.invoiceIds;
        else {
          const [co] = await exec(
            `SELECT orderId FROM companyorder WHERE quoteId = ? AND shopId = ?`,
            [subject.quoteId, shop.id],
          );
          if (co) {
            const orderId = co.orderId as number;
            await this.invoices.lockOrders(conn, shop.id, [orderId]);
            const papers = await exec(
              `SELECT DISTINCT i.* FROM companyinvoice i JOIN companyinvoiceline l ON l.invoiceId = i.id AND l.orderId = ?
                WHERE i.shopId = ? AND i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0 ORDER BY i.id`,
              [orderId, shop.id],
            );
            // Papers that are there already come first, a new one is for the rest.
            ids = papers.map((x) => x.id as number);
            const rest =
              amount -
              papers.reduce(
                (n, x) => n + Math.round(openOf(x) * minorUnitFactor(currency)),
                0,
              );
            if (rest > 0) {
              const made = await this.paperFor(
                conn,
                shop,
                company,
                orderId,
                subject.what === 'all',
                rest,
              );
              if (made) ids.push(made);
            }
          }
        }
        // Each paper takes what is open on it; the rest is unused money.
        let left = amount;
        const parts: { invoiceId: number; amount: number }[] = [];
        for (const id of ids) {
          const i = await this.invoices.row(shop.id, id, exec);
          const open = Math.round(openOf(i) * minorUnitFactor(currency));
          const take = Math.min(left, open);
          if (take > 0 && i.currency === currency) {
            parts.push({ invoiceId: id, amount: take });
            left -= take;
          }
        }
        const paymentId = await this.money.record(
          conn,
          shop.id,
          payment,
          parts,
        );
        return { paymentId, ids: parts.map((x) => x.invoiceId), left };
      }),
    );
    if (!done) return;
    const paid = roundMoney(amount / minorUnitFactor(currency), currency);
    await this.alerts
      .paid(shop, c.companyId as number, paid, currency, done.left > 0)
      .catch(() => undefined);
    if (subject.email)
      for (const id of done.ids)
        await this.papers
          .queue(shop.id, {
            paper: 'invoice',
            id,
            email: subject.email,
            message: null,
            why: 'paid',
          })
          .catch(() => undefined);
  }

  private async paperFor(
    conn: Parameters<Parameters<DatabaseService['transaction']>[0]>[0],
    shop: ShopFacts,
    company: RowDataPacket,
    orderId: number,
    all: boolean,
    amount: number,
  ): Promise<number | null> {
    const exec = execOn(conn);
    const settings = await this.core.settings(shop.id, exec);
    const policy =
      (company.invoicePolicy as InvoicePolicy | null) ?? settings.invoicePolicy;
    try {
      let built: Awaited<ReturnType<CompanyInvoicesService['build']>> | null =
        all && policy === 'ordered'
          ? await this.invoices.build(exec, shop, company, {
              kind: 'invoice',
              companyId: company.id as number,
              orders: [{ orderId }],
              clientKey: '',
            })
          : null;
      const whole = built?.total === amount;
      if (!built || !whole)
        built = await this.invoices.buildDeposit(
          exec,
          shop,
          company,
          orderId,
          amount,
        );
      return await this.invoices.write(conn, shop, company, {
        ...built,
        kind: whole ? 'invoice' : 'deposit',
        note: null,
        clientKey: null,
        userId: null,
      });
    } catch (err) {
      // Changed since the card page was opened. The money is kept as unused.
      if (err instanceof HttpException) return null;
      throw err;
    }
  }

  // Pages that were opened and never came back.
  async sweep(onlyShopId?: number): Promise<number> {
    const rows = await this.core.pool(
      `SELECT * FROM companycharge WHERE status = 'open' AND sessionId IS NOT NULL
          AND createdAt < NOW(3) - INTERVAL ${ASK_AFTER_MINUTES} MINUTE
          AND (lastCheckedAt IS NULL OR lastCheckedAt < NOW(3) - INTERVAL LEAST(720, ${ASK_AFTER_MINUTES} * POW(2, LEAST(checks, 6))) MINUTE)
          ${onlyShopId === undefined ? '' : 'AND shopId = ?'}
        ORDER BY lastCheckedAt LIMIT 30`,
      onlyShopId === undefined ? [] : [onlyShopId],
    );
    let paid = 0;
    for (const c of rows) {
      const claim = await this.db.execute(
        `UPDATE companycharge SET lastCheckedAt = NOW(3), checks = checks + 1 WHERE id = ? AND status = 'open' AND checks = ?`,
        [c.id, c.checks],
      );
      if (claim.affectedRows !== 1) continue;
      if ((await this.ask(c)) === 'paid') paid++;
      else if (
        (c.createdAt as Date).getTime() <
        Date.now() - GIVE_UP_DAYS * 86_400_000
      )
        await this.db.execute(
          `UPDATE companycharge SET status = 'expired' WHERE id = ? AND status = 'open'`,
          [c.id],
        );
    }
    return paid;
  }

  assertPayable(open: number) {
    if (open <= 0) throw new ConflictException('Nothing is left to pay');
  }
}
