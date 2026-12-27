// Stripe's objects are loose JSON here, as they are on the wire.
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { randomBytes } from 'crypto';
import { createServer, type IncomingMessage, type Server } from 'http';
import type { AddressInfo } from 'net';
import Stripe from 'stripe';

// A stand-in for Stripe Billing on this machine, for the merchant-billing tests and for
// trying the screens locally. It answers the endpoints Requital uses with the field names
// of the API version the `stripe` package pins, and it behaves over time: renewals, card
// retries, scheduled changes, pending updates and cancellations happen as its clock
// moves. Known simplification: an invoice is final at once (Stripe waits about an hour).
//
// Time is Date.now(), so a spec that moves the system clock moves this too: move the
// clock, then call `settle()`.
//
// Local run (prints its address; see docs/reference/billing.md):
//   npx ts-node test/helpers/fake-billing-stripe.ts

type Obj = Record<string, any>;
const DAY = 86_400;
// Stripe's default retry schedule spreads over about two weeks.
const RETRY_DAYS = [2, 4, 7, 10];
const RUNNING = ['active', 'trialing', 'past_due', 'unpaid'];

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${randomBytes(9).toString('hex')}`;
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// a[b][0][c]=x -> { a: { b: [{ c: 'x' }] } }
function parseForm(text: string): Obj {
  const out: Obj = {};
  for (const [key, value] of new URLSearchParams(text)) {
    const path = key.replace(/\]/g, '').split('[');
    let at = out;
    path.forEach((p, i) => {
      if (i === path.length - 1) at[p] = value;
      else at = at[p] ??= /^\d+$/.test(path[i + 1]) ? [] : {};
    });
  }
  return out;
}

function addInterval(from: number, interval: string): number {
  const d = new Date(from * 1000);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (interval === 'year' ? 12 : 1));
  const last = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return Math.floor(d.getTime() / 1000);
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly type = 'invalid_request_error',
  ) {
    super(message);
  }
}

export interface FakeEvent {
  id: string;
  object: 'event';
  type: string;
  created: number;
  livemode: boolean;
  data: { object: Obj };
}

export class FakeBillingStripe {
  private server?: Server;
  private store = new Map<string, Obj>();
  private replies = new Map<string, Obj>();
  private invoiceNo = 0;
  url = '';
  livemode = false;
  // Set to answer every API call with a 500, like an outage.
  down = false;
  // Every API call, for "nothing called Stripe" checks.
  calls: string[] = [];
  events: FakeEvent[] = [];
  onEvent?: (event: FakeEvent) => void;

  async start(port = 0): Promise<this> {
    this.server = createServer((req, res) => {
      void this.serve(req).then((r) => {
        res.writeHead(r.status, r.headers);
        res.end(r.body);
      });
    });
    await new Promise<void>((done) =>
      this.server!.listen(port, '127.0.0.1', done),
    );
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop() {
    this.server?.closeAllConnections();
    return new Promise<void>((done) => this.server?.close(() => done()));
  }

  sign(event: FakeEvent, secret: string, timestamp = now()) {
    const payload = JSON.stringify(event);
    return {
      payload,
      header: Stripe.webhooks.generateTestHeaderString({
        payload,
        secret,
        timestamp,
      }),
    };
  }

  all(object: string): Obj[] {
    return [...this.store.values()].filter((o) => o.object === object);
  }
  get(objectId: string): Obj {
    const o = this.store.get(objectId);
    if (!o) throw new ApiError(404, `No such object: '${objectId}'`);
    return o;
  }

  emit(type: string, object: Obj): FakeEvent {
    const event: FakeEvent = {
      id: id('evt'),
      object: 'event',
      type,
      created: now(),
      livemode: this.livemode,
      data: { object: structuredClone(object) },
    };
    this.events.push(event);
    this.onEvent?.(event);
    return event;
  }

  // ---- what a person does on Stripe's own pages ----

  addCard(customerId: string, last4 = '4242', works = true): Obj {
    return this.save({
      id: id('pm'),
      object: 'payment_method',
      type: 'card',
      customer: customerId,
      card: { brand: 'visa', last4, exp_month: 12, exp_year: 2034 },
      works,
    });
  }

  // Pays the open Checkout page. A refused card leaves the page open, as Stripe does.
  completeCheckout(
    sessionId: string,
    opts: { works?: boolean } = {},
  ): Obj | null {
    const s = this.get(sessionId);
    if (s.status !== 'open') throw new ApiError(400, 'This page has expired.');
    if (opts.works === false) return null;
    const card = this.addCard(s.customer as string);
    const price = this.get(s.line_items[0].price as string);
    const start = now();
    const sub = this.save({
      id: id('sub'),
      object: 'subscription',
      customer: s.customer,
      status: 'active',
      currency: price.currency,
      items: {
        object: 'list',
        data: [
          {
            id: id('si'),
            object: 'subscription_item',
            price,
            quantity: 1,
            current_period_start: start,
            current_period_end: addInterval(start, price.recurring.interval),
          },
        ],
      },
      default_payment_method: card.id,
      default_tax_rates: s.subscription_data?.default_tax_rates ?? [],
      metadata: s.subscription_data?.metadata ?? {},
      cancel_at_period_end: false,
      cancel_at: null,
      canceled_at: null,
      ended_at: null,
      schedule: null,
      pending_update: null,
      created: start,
      latest_invoice: null,
    });
    const inv = this.bill(sub, [
      { amount: price.unit_amount, text: 'First period' },
    ]);
    this.collect(inv);
    s.status = 'complete';
    s.payment_status = 'paid';
    s.subscription = sub.id;
    this.emit('customer.subscription.created', sub);
    this.emit('checkout.session.completed', s);
    return sub;
  }

  // Pays an invoice from its own page, with a card that works.
  payInvoice(invoiceId: string) {
    const inv = this.get(invoiceId);
    if (inv.status !== 'open') throw new ApiError(400, 'Invoice is not open');
    this.settlePaid(inv);
  }

  // ---- time ----

  // Everything that is due up to Date.now().
  settle() {
    for (;;) {
      const due = this.all('subscription')
        .filter((s) => RUNNING.includes(s.status as string))
        .map((s) => ({ s, at: this.nextStep(s) }))
        .filter((x) => x.at <= now())
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.step(due.s, due.at);
    }
  }

  private nextStep(s: Obj): number {
    const retry = this.retrying(s)?.next_payment_attempt ?? Infinity;
    const expires = s.pending_update?.expires_at ?? Infinity;
    return Math.min(s.items.data[0].current_period_end, retry, expires);
  }
  private retrying(s: Obj) {
    return this.all('invoice').find(
      (i) =>
        i.subscription === s.id &&
        i.status === 'open' &&
        i.next_payment_attempt,
    );
  }

  private step(s: Obj, at: number) {
    const item = s.items.data[0];
    if (s.pending_update && s.pending_update.expires_at <= at) {
      this.voidInvoice(this.get(s.latest_invoice as string));
      s.pending_update = null;
      this.emit('customer.subscription.pending_update_expired', s);
      return;
    }
    const inv = this.retrying(s);
    if (inv && inv.next_payment_attempt <= at) {
      this.collect(inv, at);
      return;
    }
    if (s.cancel_at_period_end) {
      this.end(s, item.current_period_end as number);
      return;
    }
    const schedule = s.schedule ? this.get(s.schedule as string) : null;
    if (schedule) {
      const next = schedule.phases[1];
      if (next) item.price = this.get(next.items[0].price as string);
      schedule.status = 'released';
      s.schedule = null;
    }
    item.current_period_start = item.current_period_end;
    item.current_period_end = addInterval(
      item.current_period_start as number,
      item.price.recurring.interval as string,
    );
    const bill = this.bill(
      s,
      [{ amount: item.price.unit_amount, text: 'Renewal' }],
      at,
    );
    this.collect(bill, at);
    this.emit('customer.subscription.updated', s);
  }

  private end(s: Obj, at: number) {
    s.status = 'canceled';
    s.canceled_at ??= at;
    s.ended_at = at;
    this.emit('customer.subscription.deleted', s);
  }

  // ---- invoices ----

  private draft(sub: Obj, lines: { amount: number; text: string }[]) {
    const subtotal = lines.reduce((n, l) => n + l.amount, 0);
    const rates = (sub.default_tax_rates as string[]).map((r) => this.get(r));
    const taxes = rates.map((r) => ({
      amount: Math.round((subtotal * r.percentage) / 100),
      tax_rate_details: { tax_rate: r.id },
    }));
    const total = subtotal + taxes.reduce((n, t) => n + t.amount, 0);
    return {
      object: 'invoice',
      customer: sub.customer,
      currency: sub.currency,
      subtotal,
      total_excluding_tax: subtotal,
      total_taxes: taxes,
      total,
      amount_due: Math.max(0, total),
      amount_paid: 0,
      amount_remaining: Math.max(0, total),
      lines: {
        object: 'list',
        data: lines.map((l) => ({ amount: l.amount, description: l.text })),
      },
    };
  }

  private bill(
    sub: Obj,
    lines: { amount: number; text: string }[],
    at = now(),
  ): Obj {
    const invoiceId = id('in');
    const inv = this.save({
      id: invoiceId,
      ...this.draft(sub, lines),
      subscription: sub.id,
      number: `REQ-${String((this.invoiceNo += 1)).padStart(4, '0')}`,
      status: 'open',
      customer_name: this.get(sub.customer as string).name,
      created: at,
      status_transitions: { finalized_at: at, paid_at: null, voided_at: null },
      attempt_count: 0,
      next_payment_attempt: null,
      hosted_invoice_url: `${this.url}/invoice/${invoiceId}`,
      invoice_pdf: `${this.url}/invoice/${invoiceId}/pdf`,
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: sub.id },
      },
    });
    sub.latest_invoice = inv.id;
    this.emit('invoice.finalized', inv);
    return inv;
  }

  private cardFor(sub: Obj): Obj | null {
    const own =
      sub.default_payment_method ??
      this.get(sub.customer as string).invoice_settings.default_payment_method;
    return own ? this.get(own as string) : null;
  }

  // Charges the card kept for this subscription.
  private collect(inv: Obj, at = now()) {
    const sub = this.get(inv.subscription as string);
    inv.attempt_count += 1;
    if (inv.amount_due === 0 || this.cardFor(sub)?.works) {
      this.settlePaid(inv, at);
      return;
    }
    const wait = sub.pending_update
      ? undefined
      : RETRY_DAYS[inv.attempt_count - 1];
    inv.next_payment_attempt =
      wait === undefined ? null : inv.created + wait * DAY;
    this.emit('invoice.payment_failed', inv);
    if (!sub.pending_update && sub.status !== 'past_due') {
      sub.status = 'past_due';
      this.emit('customer.subscription.updated', sub);
    }
  }

  private settlePaid(inv: Obj, at = now()) {
    inv.status = 'paid';
    inv.amount_paid = inv.amount_due;
    inv.amount_remaining = 0;
    inv.next_payment_attempt = null;
    inv.status_transitions.paid_at = at;
    const sub = this.get(inv.subscription as string);
    if (sub.pending_update && sub.latest_invoice === inv.id) {
      this.applyItems(sub, sub.pending_update.price as string, at);
      sub.pending_update = null;
      this.emit('customer.subscription.updated', sub);
    }
    const owes = this.all('invoice').some(
      (i) => i.subscription === sub.id && i.status === 'open',
    );
    if (sub.status === 'past_due' && !owes) {
      sub.status = 'active';
      this.emit('customer.subscription.updated', sub);
    }
    this.emit('invoice.paid', inv);
  }

  private voidInvoice(inv: Obj) {
    if (inv.status !== 'open')
      throw new ApiError(400, 'Only an open invoice can be voided');
    inv.status = 'void';
    inv.amount_remaining = 0;
    inv.next_payment_attempt = null;
    inv.status_transitions.voided_at = now();
    this.emit('invoice.voided', inv);
    return inv;
  }

  // ---- changing a subscription ----

  private prorated(sub: Obj, priceId: string, at: number) {
    const item = sub.items.data[0];
    const to = this.get(priceId);
    const whole = item.current_period_end - item.current_period_start;
    const left = (item.current_period_end - at) / whole;
    const credit = -Math.round(item.price.unit_amount * left);
    const same = to.recurring.interval === item.price.recurring.interval;
    const charge = same ? Math.round(to.unit_amount * left) : to.unit_amount;
    return [
      { amount: credit, text: 'Unused time' },
      { amount: charge, text: same ? 'Remaining time' : 'New period' },
    ];
  }

  private applyItems(sub: Obj, priceId: string, at: number) {
    const item = sub.items.data[0];
    const to = this.get(priceId);
    if (to.recurring.interval !== item.price.recurring.interval) {
      item.current_period_start = at;
      item.current_period_end = addInterval(
        at,
        to.recurring.interval as string,
      );
    }
    item.price = to;
  }

  private updateSubscription(sub: Obj, f: Obj) {
    if (!RUNNING.includes(sub.status as string))
      throw new ApiError(
        400,
        'A canceled subscription can only update its metadata.',
      );
    if (f.cancel_at_period_end !== undefined) {
      if (sub.schedule)
        throw new ApiError(
          400,
          'The subscription is managed by a subscription schedule.',
        );
      sub.cancel_at_period_end = f.cancel_at_period_end === 'true';
      sub.cancel_at = sub.cancel_at_period_end
        ? sub.items.data[0].current_period_end
        : null;
      sub.canceled_at = sub.cancel_at_period_end ? now() : null;
    }
    if (f.default_payment_method !== undefined)
      sub.default_payment_method = f.default_payment_method || null;
    if (f.items) {
      const price = f.items[0].price as string;
      if (f.items[0].id !== sub.items.data[0].id)
        throw new ApiError(400, 'No such subscription item');
      const at = Number(f.proration_date ?? now());
      const works = this.cardFor(sub)?.works;
      const lines = this.prorated(sub, price, at);
      if (works) this.applyItems(sub, price, at);
      else if (f.payment_behavior === 'pending_if_incomplete')
        sub.pending_update = { price, expires_at: now() + 23 * 3600 };
      this.collect(this.bill(sub, lines));
    }
    this.emit('customer.subscription.updated', sub);
    return sub;
  }

  // ---- HTTP ----

  private save<T extends Obj>(o: T): T {
    this.store.set(o.id as string, {
      livemode: this.livemode,
      created: now(),
      ...o,
    });
    return this.store.get(o.id as string) as T;
  }

  private list(object: string, q: Obj, keep: (o: Obj) => boolean = () => true) {
    const rows = this.all(object).filter(keep).reverse();
    const from = q.starting_after
      ? rows.findIndex((r) => r.id === q.starting_after) + 1
      : 0;
    const limit = Number(q.limit ?? 10);
    return {
      object: 'list',
      url: `/v1/${object}s`,
      data: rows.slice(from, from + limit),
      has_more: rows.length > from + limit,
    };
  }

  private api(method: string, path: string, f: Obj): Obj {
    const [, , kind, a, b, c] = path.split('/');
    const at = `${method} ${[kind, a && !/_/.test(a) ? a : a && ':id', b, c && ':id'].filter(Boolean).join('/')}`;
    switch (`${method} ${kind}`) {
      case 'POST products':
        return this.save({
          id: id('prod'),
          object: 'product',
          active: true,
          ...f,
        });
      case 'POST prices':
        if (!this.store.has(f.product as string))
          throw new ApiError(400, 'No such product');
        return this.save({
          id: id('price'),
          object: 'price',
          active: true,
          ...f,
          unit_amount: Number(f.unit_amount),
        });
      case 'POST tax_rates':
        return this.save({
          id: id('txr'),
          object: 'tax_rate',
          active: true,
          ...f,
          percentage: Number(f.percentage),
        });
      case 'POST billing_portal': {
        if (a === 'configurations')
          return this.save({
            id: id('bpc'),
            object: 'portal_configuration',
            ...f,
          });
        const sid = id('bps');
        this.get(f.customer as string);
        return this.save({
          id: sid,
          object: 'portal_session',
          url: `${this.url}/portal/${sid}`,
          ...f,
        });
      }
    }
    if (kind === 'customers') {
      if (at === 'POST customers') {
        const { tax_id_data: taxIds, ...rest } = f;
        const customer = this.save({
          id: id('cus'),
          object: 'customer',
          invoice_settings: { default_payment_method: null },
          ...rest,
        });
        for (const t of (taxIds as Obj[]) ?? []) this.taxId(customer.id, t);
        return customer;
      }
      const customer = this.get(a);
      if (b === 'tax_ids') {
        if (method === 'GET')
          return this.list('tax_id', f, (t) => t.customer === a);
        if (method === 'POST') return this.taxId(a, f);
        this.get(c);
        this.store.delete(c);
        return { id: c, object: 'tax_id', deleted: true };
      }
      if (method === 'POST') {
        const pm = f.invoice_settings?.default_payment_method;
        if (pm) customer.invoice_settings.default_payment_method = pm;
        delete f.invoice_settings;
        Object.assign(customer, f);
      }
      return this.expand(
        customer,
        f,
        'invoice_settings.default_payment_method',
      );
    }
    if (kind === 'checkout') {
      if (method === 'POST' && !b) {
        this.get(f.customer as string);
        const sid = id('cs');
        return this.save({
          id: sid,
          object: 'checkout.session',
          status: 'open',
          payment_status: 'unpaid',
          url: `${this.url}/checkout/${sid}`,
          ...f,
        });
      }
      const s = this.get(b);
      if (c === 'expire') {
        if (s.status !== 'open')
          throw new ApiError(400, 'Only an open session can be expired');
        s.status = 'expired';
        this.emit('checkout.session.expired', s);
      }
      return s;
    }
    if (kind === 'subscriptions') {
      if (!a)
        return this.list(
          'subscription',
          f,
          (s) =>
            (!f.customer || s.customer === f.customer) &&
            (f.status === 'all' || s.status !== 'canceled'),
        );
      const sub = this.get(a);
      if (method === 'DELETE') {
        if (sub.status === 'canceled')
          throw new ApiError(404, `No such subscription: '${a}'`);
        this.end(sub, now());
        return sub;
      }
      if (method === 'POST') this.updateSubscription(sub, f);
      return this.expand(
        this.expand(sub, f, 'default_payment_method'),
        f,
        'latest_invoice',
      );
    }
    if (kind === 'invoices') {
      if (!a)
        return this.list(
          'invoice',
          f,
          (i) =>
            (!f.customer || i.customer === f.customer) &&
            (!f.subscription || i.subscription === f.subscription) &&
            (!f.status || i.status === f.status),
        );
      if (a === 'create_preview') {
        const sub = this.get(f.subscription as string);
        const d = f.subscription_details;
        return {
          id: 'upcoming_in_preview',
          ...this.draft(
            sub,
            this.prorated(
              sub,
              d.items[0].price as string,
              Number(d.proration_date),
            ),
          ),
        };
      }
      const inv = this.get(a);
      return b === 'void' ? this.voidInvoice(inv) : inv;
    }
    if (kind === 'subscription_schedules') {
      if (!a) {
        const sub = this.get(f.from_subscription as string);
        if (sub.schedule)
          throw new ApiError(400, 'The subscription already has a schedule.');
        const item = sub.items.data[0];
        const s = this.save({
          id: id('sub_sched'),
          object: 'subscription_schedule',
          status: 'active',
          subscription: sub.id,
          current_phase: {
            start_date: item.current_period_start,
            end_date: item.current_period_end,
          },
          phases: [
            {
              start_date: item.current_period_start,
              end_date: item.current_period_end,
              items: [{ price: item.price.id, quantity: 1 }],
              default_tax_rates: sub.default_tax_rates,
            },
          ],
        });
        sub.schedule = s.id;
        this.emit('customer.subscription.updated', sub);
        return s;
      }
      const s = this.get(a);
      if (b === 'release') {
        if (s.status !== 'active')
          throw new ApiError(400, 'The schedule is not active.');
        s.status = 'released';
        const sub = this.get(s.subscription as string);
        sub.schedule = null;
        this.emit('customer.subscription.updated', sub);
      } else if (method === 'POST') {
        if (Number(f.phases[0].start_date) !== s.phases[0].start_date)
          throw new ApiError(
            400,
            'You can not modify the start date of the current phase.',
          );
        s.phases = f.phases;
        s.phases[0].start_date = Number(s.phases[0].start_date);
        s.phases[0].end_date = Number(s.phases[0].end_date);
      }
      return s;
    }
    throw new ApiError(404, `Unrecognized request URL (${at})`);
  }

  private taxId(customer: string, t: Obj) {
    if (t.type === 'ae_trn' && !/^\d{15}$/.test(t.value as string))
      throw new ApiError(400, 'Invalid value for ae_trn.');
    return this.save({ id: id('txi'), object: 'tax_id', customer, ...t });
  }

  private expand(o: Obj, f: Obj, path: string): Obj {
    if (!(f.expand as string[] | undefined)?.includes(path)) return o;
    const copy = structuredClone(o);
    const keys = path.split('.');
    const parent = keys.slice(0, -1).reduce<Obj>((x, k) => x[k] as Obj, copy);
    const last = keys[keys.length - 1];
    if (typeof parent[last] === 'string') parent[last] = this.get(parent[last]);
    return copy;
  }

  private async serve(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const u = new URL(req.url ?? '/', this.url || 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    const form = parseForm(
      chunks.length ? Buffer.concat(chunks).toString() : u.search.slice(1),
    );
    const json = (status: number, body: Obj) => ({
      status,
      headers: { 'content-type': 'application/json' } as Record<string, string>,
      body: JSON.stringify(body),
    });
    if (!u.pathname.startsWith('/v1/'))
      return this.page(method, u.pathname, form);
    this.calls.push(`${method} ${u.pathname}`);
    if (this.down)
      return json(500, { error: { type: 'api_error', message: 'down' } });
    const auth = req.headers.authorization ?? '';
    if (!/^Bearer (sk|rk)_(test|live)_/.test(auth))
      return json(401, {
        error: {
          type: 'invalid_request_error',
          message: 'Invalid API Key provided',
        },
      });
    this.livemode = auth.includes('_live_');
    const key =
      method === 'POST'
        ? (req.headers['idempotency-key'] as string | undefined)
        : undefined;
    if (key && this.replies.has(key)) return json(200, this.replies.get(key)!);
    try {
      const body = structuredClone(this.api(method, u.pathname, form));
      if (key) this.replies.set(key, body);
      return json(200, body);
    } catch (err) {
      if (!(err instanceof ApiError))
        return json(500, {
          error: { type: 'api_error', message: String(err) },
        });
      return json(err.status, {
        error: { type: err.type, message: err.message },
      });
    }
  }

  // Plain stand-ins for Stripe's own pages.
  private page(method: string, path: string, form: Obj) {
    const html = (body: string) => ({
      status: 200,
      headers: { 'content-type': 'text/html' } as Record<string, string>,
      body: `<!doctype html><meta name="viewport" content="width=device-width"><title>Pretend Stripe</title><body style="font-family:sans-serif;padding:24px"><p>Pretend Stripe page. No real money.</p>${body}`,
    });
    const go = (to: string) => ({
      status: 303,
      headers: { location: to } as Record<string, string>,
      body: '',
    });
    const [, kind, a, b] = path.split('/');
    const o = this.store.get(a);
    if (!o) return { ...html('Not found'), status: 404 };
    const button = (label: string, value: string) =>
      `<button name="card" value="${value}" style="font-size:18px;padding:14px;margin:6px 0;display:block">${label}</button>`;
    if (kind === 'checkout') {
      if (method === 'POST') {
        const done =
          o.status === 'open' &&
          this.completeCheckout(a, { works: form.card === 'ok' });
        return done
          ? go(o.success_url as string)
          : html('Your card was declined.');
      }
      if (o.status !== 'open') return html('This page has expired.');
      const price = this.get(o.line_items[0].price as string);
      return html(
        `<h1>${escape(String(price.unit_amount))} ${escape(String(price.currency))} + tax</h1><form method="post">${button('Pay', 'ok')}${button('Pay with a refused card', 'bad')}</form><a href="${escape(o.cancel_url as string)}">Back</a>`,
      );
    }
    if (kind === 'portal') {
      if (method === 'POST') {
        const card = this.addCard(
          o.customer as string,
          form.card === 'ok' ? '4444' : '0341',
          form.card === 'ok',
        );
        this.get(o.customer as string).invoice_settings.default_payment_method =
          card.id;
        return go(o.flow_data.after_completion.redirect.return_url as string);
      }
      return html(
        `<h1>Change card</h1><form method="post">${button('Save a new card', 'ok')}${button('Save a card that will be refused', 'bad')}</form>`,
      );
    }
    if (kind === 'invoice') {
      if (method === 'POST') {
        this.payInvoice(a);
        return html('<h1>Paid. Thank you.</h1>');
      }
      return html(
        `<h1>Invoice ${escape(o.number as string)}</h1><p>${o.total} ${escape(o.currency as string)}, ${escape(o.status as string)}</p>${o.status === 'open' && b !== 'pdf' ? `<form method="post">${button('Pay', 'ok')}</form>` : ''}`,
      );
    }
    return { ...html('Not found'), status: 404 };
  }
}

if (require.main === module) {
  const port = Number(process.env.FAKE_BILLING_PORT ?? 12112);
  const secret = process.env.BILLING_STRIPE_WEBHOOK_SECRET ?? 'whsec_local';
  const to =
    process.env.FAKE_BILLING_WEBHOOK_TO ??
    'http://localhost:3000/billing/webhook';
  const fake = new FakeBillingStripe();
  let queue = Promise.resolve();
  fake.onEvent = (event) => {
    queue = queue.then(async () => {
      const { payload, header } = fake.sign(event, secret);
      const res = await fetch(to, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': header,
        },
        body: payload,
      }).catch((err: Error) => err);
      console.log(event.type, res instanceof Error ? res.message : res.status);
    });
  };
  void fake
    .start(port)
    .then(() =>
      console.log(`pretend Stripe on ${fake.url}, messages go to ${to}`),
    );
}
