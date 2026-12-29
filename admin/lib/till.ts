// The till's memory. What a person does is shown at once, written down on this device and
// sent as small steps, in order. So nothing is lost when the internet drops, and two tills
// on one bill add up instead of overwriting each other. Prices, discounts, tax and totals
// always come from the server; what is shown before it answers is an estimate.
import { ApiError, pos } from "./api";
import { currencyDecimals } from "./money";
import { practising, setPractice } from "./practice";
import type { PosCatalogue, PosLine, PosPerson, PosPick, PosPriceList, PosProduct, PosStep, PosTab, PosVariant } from "./pos-types";

interface Waiting {
  tab: string;
  step: PosStep;
  // What to show until the server has priced it.
  show?: { name: string; variantLabel: string | null; price: string; full?: string; person?: PosPerson; chosen?: { name: string; price: string; each: number }[] };
}

export interface TillState {
  tabs: Record<string, PosTab>;
  waiting: Waiting[];
  current: string;
  offline: boolean;
  catalogue: PosCatalogue | null;
  // The list on the screen is the one this device kept, not a fresh one.
  oldCatalogue: boolean;
}

export interface Bill {
  key: string;
  status: PosTab["status"];
  label: string | null;
  customer: PosPerson | null;
  staff: string | null;
  createdAt: string | null;
  tables: PosTab["tables"];
  atTable: boolean;
  guests: number | null;
  serviceOff: boolean;
  lines: PosLine[];
  subtotal: number;
  priceList: PosTab["priceList"];
  service: PosTab["service"];
  discount: PosTab["discount"];
  tax: number;
  total: number;
  paid: number;
  due: number;
  payments: PosTab["payments"];
  order: PosTab["order"];
  // Something on it was not sent yet: the total is ours, not the server's.
  pending: boolean;
}

export const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;

export const noAnswer = (err: unknown) => !(err instanceof ApiError) || err.status >= 500 || [401, 408, 429].includes(err.status);
// The same rounding as the server (roundMoney), so a tile never differs by the smallest coin.
const round = (n: number, currency: string) => {
  const factor = 10 ** currencyDecimals(currency);
  return Math.round(n * factor) / factor;
};
// Counted in the smallest coin, so half a coin always goes up. Mirrors percentOf in backend/src/pos/pos-bill.ts.
export const percentOf = (n: number, percent: number, currency: string) => {
  const factor = 10 ** currencyDecimals(currency);
  return Math.round((Math.round(n * factor) * Math.round(percent * 100)) / 10_000) / factor;
};

/** What a list asks: never more than today's price, never on top of a sale. Mirrors backend/src/pos/pos-bill.ts (listPrice). */
export function listPrice(list: Pick<PosPriceList, "percentOff" | "prices">, item: { productId: number; variantId: number | null }, full: number, today: number, currency: string): number {
  const own = list.prices.filter((p) => p.productId === item.productId);
  const fixed = own.find((p) => p.variantId === item.variantId) ?? own.find((p) => p.variantId === null);
  return Math.min(fixed ? fixed.price : percentOf(full, 100 - list.percentOff, currency), today);
}

/** The products as the tiles show them on a list, with the price for everybody beside it. */
export function atList(products: PosProduct[], list: PosPriceList | null, currency: string): PosProduct[] {
  if (!list) return products;
  const own = new Map<number, PosPriceList["prices"]>();
  list.prices.forEach((p) => own.set(p.productId, [...(own.get(p.productId) ?? []), p]));
  const at = <T extends { price: string | null; wasPrice: string | null }>(x: T, productId: number, variantId: number | null): T => {
    if (x.price === null) return x;
    const now = listPrice({ percentOff: list.percentOff, prices: own.get(productId) ?? [] }, { productId, variantId }, Number(x.wasPrice ?? x.price), Number(x.price), currency);
    return now < Number(x.price) ? { ...x, price: String(now), normal: x.price } : x;
  };
  return products.map((p) => ({ ...at(p, p.id, null), variants: p.variants.map((v) => at(v, p.id, v.id)) }));
}

const UNSENT = { sent: 0, ready: 0, served: 0, later: false };

/** The bill as this till sees it: what the server said, plus what was not sent yet. */
export function billOf(key: string, tab: PosTab | undefined, waiting: Waiting[], currency: string, servicePercent = 0, lists: PosPriceList[] = []): Bill {
  const mine = waiting.filter((w) => w.tab === key);
  let lines = tab?.lines.map((l) => ({ ...l })) ?? [];
  let customer = tab?.customer ?? null;
  let label = tab?.label ?? null;
  let discount = tab?.discount ?? null;
  let guests = tab?.guests ?? null;
  let serviceOff = tab?.serviceOff ?? false;
  let listId = tab?.priceList?.id ?? null;
  for (const { step, show } of mine) {
    if (step.type === "add" && !lines.some((l) => l.key === step.line)) {
      lines.push({
        key: step.line!,
        productId: step.productId ?? 0,
        variantId: step.variantId ?? null,
        custom: !!step.customName,
        name: show?.name ?? step.customName ?? "",
        variantLabel: show?.variantLabel ?? null,
        quantity: step.quantity ?? 1,
        unitPrice: show?.price ?? "0",
        wasPrice: null,
        today: show?.price ?? "0",
        full: show?.full ?? show?.price ?? "0",
        lineTotal: "0",
        note: step.text ?? null,
        course: step.course ?? null,
        parent: null,
        ...UNSENT,
      });
      show?.chosen?.forEach((c, i) =>
        lines.push({ key: `${step.line}:${i}`, productId: 0, variantId: null, custom: false, name: c.name, variantLabel: null, quantity: c.each * (step.quantity ?? 1), unitPrice: c.price, wasPrice: null, lineTotal: "0", note: null, course: step.course ?? null, parent: step.line!, ...UNSENT }),
      );
    } else if (step.type === "change") {
      const was = lines.find((l) => l.key === step.line)?.quantity ?? 0;
      const now = was + (step.by ?? 0);
      // What was chosen for it goes up and down with it.
      lines = lines.map((l) => (l.key === step.line ? { ...l, quantity: now } : l.parent === step.line && was ? { ...l, quantity: (l.quantity / was) * now } : l)).filter((l) => l.quantity > 0);
    } else if (step.type === "course") lines = lines.map((l) => (l.key === step.line || l.parent === step.line ? { ...l, course: step.course ?? null } : l));
    else if (step.type === "guests") guests = step.guests ?? null;
    else if (step.type === "service") serviceOff = !step.on;
    else if (step.type === "prices") listId = step.priceListId ?? null;
    else if (step.type === "note") lines = lines.map((l) => (l.key === step.line ? { ...l, note: step.text || null } : l));
    else if (step.type === "label") label = step.text || null;
    else if (step.type === "customer") customer = show?.person ?? null;
    else if (step.type === "discount") discount = step.discountKind ? { kind: step.discountKind, amount: "0", value: step.discountValue === undefined ? null : String(step.discountValue), code: step.discountCode ?? null, reason: step.text ?? null, problem: null } : null;
  }
  const base = {
    key,
    status: tab?.status ?? ("open" as const),
    label,
    customer,
    staff: tab?.staff ?? null,
    tables: tab?.tables ?? [],
    atTable: tab?.atTable ?? false,
    guests,
    serviceOff,
    createdAt: tab?.createdAt ?? null,
    payments: tab?.payments ?? [],
    order: tab?.order ?? null,
  };
  if (!mine.length)
    return { ...base, lines, discount, subtotal: Number(tab?.subtotal ?? 0), priceList: tab?.priceList ?? null, service: tab?.service ?? null, tax: Number(tab?.tax ?? 0), total: Number(tab?.total ?? 0), paid: Number(tab?.paid ?? 0), due: Number(tab?.due ?? 0), pending: false };
  const list = lists.find((l) => l.id === listId) ?? null;
  let saved = 0;
  lines = lines.map((l) => {
    if (l.custom || l.parent || l.today === undefined) return l;
    const today = Number(l.today);
    const full = Number(l.full ?? l.today);
    const price = list ? listPrice(list, l, full, today, currency) : today;
    saved += (today - price) * l.quantity;
    return { ...l, unitPrice: String(price), wasPrice: full > price ? String(full) : null };
  });
  const priceList = list ? { id: list.id, name: list.name, saved: String(round(saved, currency)) } : null;
  lines = lines.map((l) => ({ ...l, lineTotal: String(round(l.quantity * Number(l.unitPrice), currency)) }));
  const subtotal = round(lines.reduce((n, l) => n + Number(l.lineTotal), 0), currency);
  const off = !discount ? 0 : discount.kind === "percent" ? percentOf(subtotal, Number(discount.value), currency) : discount.kind === "fixed" ? Math.min(subtotal, Number(discount.value)) : Math.min(subtotal, Number(discount.amount));
  if (discount) discount = { ...discount, amount: String(off) };
  // Tax on top moves with the goods until the server has worked it out.
  const before = Number(tab?.subtotal ?? 0) - Number(tab?.discount?.amount ?? 0);
  const tax = tab && before > 0 ? round((Number(tab.tax) * (subtotal - off)) / before, currency) : 0;
  const percent = tab?.service?.percent ?? servicePercent;
  const extra = base.atTable && !serviceOff && percent > 0 ? percentOf(subtotal - off, percent, currency) : 0;
  const service = extra > 0 ? { percent, amount: String(extra) } : null;
  const total = round(subtotal - off + extra + (tab && !tab.taxInclusive ? tax : 0), currency);
  const paid = Number(tab?.paid ?? 0);
  return { ...base, lines, discount, subtotal, priceList, service, tax, total, paid, due: Math.max(0, round(total - paid, currency)), pending: true };
}

/** What the kitchen does not know about yet. */
export const unsent = (bill: Pick<Bill, "lines">) => bill.lines.reduce((n, l) => n + (l.parent ? 0 : Math.max(0, l.quantity - (l.sent ?? 0))), 0);
/** Something still has to go to the kitchen, a chosen part of a menu included. */
export const hasUnsent = (bill: Pick<Bill, "lines">) => bill.lines.some((l) => l.quantity > (l.sent ?? 0));

const PRACTICE_KEYS = "requital-till-practice-";
/** Where the till keeps things on this device. Practice has its own places. */
export const placeOf = (name: string) => (practising() ? PRACTICE_KEYS : "requital-till-") + name;
const store = {
  read<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  write(key: string, value: unknown) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  keys(prefix: string) {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
    } catch {
      return [];
    }
  },
};

/**
 * Signing out: no names, phones or bills stay on this device. "practice": only what was
 * kept in practice mode, a real bill that still has to be sent stays.
 */
let forgotten = 0;
export function forgetTill(what: "all" | "practice" = "all") {
  // A till that is still open must not write its bills down again after this.
  forgotten++;
  if (what === "all") setPractice(false);
  store.keys(what === "all" ? "requital-till" : PRACTICE_KEYS).forEach((k) => store.write(k, null));
}

const BATCH = 100;
const POLL_MS = 8_000;
const KEEP_MS = 400;
const CATALOGUE_MS = 5 * 60_000;
const WAITS = [1_000, 2_000, 4_000, 8_000];

export class Till {
  state: TillState;
  private readonly listeners = new Set<() => void>();
  private readonly place: string;
  // Each browser tab writes its own list, so two of them never overwrite each other.
  private readonly queueKey: string;
  private readonly keptKey: string;
  private readonly listKey: string;
  private sending = false;
  private tries = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private retry: ReturnType<typeof setTimeout> | null = null;
  private readonly since = forgotten;
  private keeping: ReturnType<typeof setTimeout> | null = null;
  private live = false;
  private idle: (() => void)[] = [];
  private tell: { refused: (message: string) => void; closedElsewhere: (tab: PosTab) => void } = { refused: () => {}, closedElsewhere: () => {} };

  constructor(
    readonly outletId: number,
    readonly userId: number,
    readonly currency: string,
    readonly servicePercent = 0,
  ) {
    this.place = `${userId}:${outletId}`;
    this.keptKey = practising() ? placeOf(`bills:${this.place}`) : `requital-till:${this.place}`;
    this.listKey = placeOf(`list:${this.place}`);
    const queue = placeOf(`queue:${this.place}:`);
    this.queueKey = queue + newKey().slice(0, 8);
    // What another tab, or this one before it was closed, did not get to send. Sending a
    // step twice is harmless: the server knows its key.
    const old = store.keys(queue);
    const left = old.flatMap((k) => store.read<Waiting[]>(k) ?? []);
    const seen = new Set<string>();
    const waiting = left.filter((w) => w?.step?.key && !seen.has(w.step.key) && seen.add(w.step.key));
    const kept = store.read<{ tabs: PosTab[]; current: string }>(this.keptKey);
    const catalogue = store.read<PosCatalogue>(this.listKey);
    this.state = {
      tabs: Object.fromEntries((kept?.tabs ?? []).map((t) => [t.key, t])),
      waiting,
      current: kept?.current || newKey(),
      offline: typeof navigator !== "undefined" && navigator.onLine === false,
      catalogue,
      oldCatalogue: !!catalogue,
    };
    if (!waiting.length || store.write(this.queueKey, waiting)) old.forEach((k) => store.write(k, null));
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  read = () => this.state;

  private set(next: Partial<TillState>) {
    const was = this.state;
    this.state = { ...was, ...next };
    this.save(was);
    this.listeners.forEach((l) => l());
  }
  // What was typed is written down before anything else happens. The bills themselves can
  // wait a moment: the server has them, and writing thirty of them on every tap is slow.
  private save(was: TillState) {
    const { tabs, waiting, current } = this.state;
    if (waiting !== was.waiting) store.write(this.queueKey, waiting.length ? waiting : null);
    if (current !== was.current) this.keep();
    else if (tabs !== was.tabs) this.keeping ??= setTimeout(this.keep, KEEP_MS);
  }
  private keep = () => {
    if (this.keeping) clearTimeout(this.keeping);
    this.keeping = null;
    if (this.since !== forgotten) return;
    store.write(this.keptKey, { tabs: Object.values(this.state.tabs), current: this.state.current });
  };

  start(tell?: Partial<Till["tell"]>) {
    this.tell = { ...this.tell, ...tell };
    this.live = true;
    window.addEventListener("online", this.wake);
    window.addEventListener("offline", this.cut);
    document.addEventListener("visibilitychange", this.wake);
    void this.loadCatalogue();
    void this.refresh();
    void this.send();
    const tick = (every: number, work: () => unknown) => {
      const id = setInterval(() => document.visibilityState === "visible" && void work(), every);
      this.timers.push(id);
    };
    tick(POLL_MS, () => this.refresh());
    tick(CATALOGUE_MS, () => this.loadCatalogue());
  }
  stop() {
    this.live = false;
    window.removeEventListener("online", this.wake);
    window.removeEventListener("offline", this.cut);
    document.removeEventListener("visibilitychange", this.wake);
    this.timers.forEach(clearInterval);
    this.timers = [];
    if (this.retry) clearTimeout(this.retry);
    if (this.keeping) this.keep();
  }
  private wake = () => {
    if (document.visibilityState !== "visible") {
      if (this.keeping) this.keep();
      return;
    }
    this.tries = 0;
    void this.send();
    void this.refresh();
  };
  private cut = () => this.set({ offline: true });

  async loadCatalogue(): Promise<boolean> {
    try {
      const catalogue = await pos.catalogue(this.outletId);
      store.write(this.listKey, catalogue);
      this.set({ catalogue, oldCatalogue: false, offline: false });
      return true;
    } catch (err) {
      if (!(err instanceof ApiError)) this.set({ offline: true });
      return false;
    }
  }

  // Bills other tills opened, changed or closed.
  async refresh() {
    let list: PosTab[];
    try {
      list = await pos.tabs(this.outletId);
    } catch (err) {
      if (!(err instanceof ApiError)) this.set({ offline: true });
      return;
    }
    const tabs: Record<string, PosTab> = {};
    for (const t of list) {
      const known = this.state.tabs[t.key];
      tabs[t.key] = known && known.version > t.version ? known : t;
    }
    const { current } = this.state;
    const mine = this.state.tabs[current];
    if (mine && !tabs[current]) {
      if (mine.status === "open" || mine.status === "closing") {
        try {
          const now = await pos.tab(current);
          if (now.status === "open" || now.status === "closing") tabs[current] = now;
          else if (this.state.current === current) {
            this.set({ tabs, offline: false, current: newKey(), waiting: this.state.waiting.filter((w) => w.tab !== current) });
            this.tell.closedElsewhere(now);
            return;
          }
        } catch {
          tabs[current] = mine;
        }
      } else tabs[current] = mine;
    }
    // A bill this till changed while the answer was on its way keeps what it knows.
    for (const w of this.state.waiting) {
      const known = this.state.tabs[w.tab];
      if (known && !tabs[w.tab]) tabs[w.tab] = known;
    }
    this.set({ tabs, offline: false });
    if (this.state.waiting.length) void this.send();
  }

  // ------------------------------------------------------------- what people do

  private push(step: Omit<PosStep, "key">, show?: Waiting["show"], tab = this.state.current) {
    this.set({ waiting: [...this.state.waiting, { tab, step: { ...step, key: newKey() }, show }] });
    void this.send();
  }

  bill(key = this.state.current): Bill {
    return billOf(key, this.state.tabs[key], this.state.waiting, this.currency, this.servicePercent, this.state.catalogue?.priceLists);
  }

  add(product: PosProduct, variant: PosVariant | null, { quantity = 1, note = "", course = null, picks = [] }: { quantity?: number; note?: string; course?: number | null; picks?: PosPick[] } = {}) {
    const { lines } = this.bill();
    const same =
      !note &&
      !picks.length &&
      [...lines].reverse().find((l) => l.productId === product.id && l.variantId === (variant?.id ?? null) && !l.custom && !l.note && (l.course ?? null) === course && !l.parent && !lines.some((c) => c.parent === l.key));
    if (same) {
      this.push({ type: "change", line: same.key, by: quantity });
      return same.key;
    }
    const line = newKey();
    const known = this.state.catalogue?.choices?.flatMap((g) => g.choices) ?? [];
    const chosen = picks.flatMap((p) => {
      const c = known.find((k) => k.id === p.id);
      return c ? [{ name: c.name, price: c.price, each: p.quantity }] : [];
    });
    // The tile may show the price of a list: what it costs everybody is in the catalogue.
    const plain = this.state.catalogue?.products.find((p) => p.id === product.id) ?? product;
    const item = variant ? (plain.variants.find((v) => v.id === variant.id) ?? variant) : plain;
    this.push(
      { type: "add", line, productId: product.id, ...(variant && { variantId: variant.id }), quantity, ...(note && { text: note }), ...(course && { course }), ...(picks.length && { picks }) },
      { name: product.name, variantLabel: variant?.label ?? null, price: item.price ?? "0", full: item.wasPrice ?? item.price ?? "0", ...(chosen.length && { chosen }) },
    );
    return line;
  }
  course(line: string, course: number | null) {
    this.push({ type: "course", line, course });
  }
  guests(guests: number) {
    this.push({ type: "guests", guests });
  }
  service(on: boolean) {
    this.push({ type: "service", on });
  }
  /** NULL: the normal prices. */
  prices(priceListId: number | null) {
    this.push({ type: "prices", priceListId });
  }
  addCustom(name: string, price: number) {
    const line = newKey();
    this.push({ type: "add", line, customName: name, customPrice: price, quantity: 1 }, { name, variantLabel: null, price: String(price) });
    return line;
  }
  change(line: string, by: number) {
    this.push({ type: "change", line, by });
  }
  note(line: string, text: string) {
    this.push({ type: "note", line, text });
  }
  label(text: string, tab?: string) {
    this.push({ type: "label", text }, undefined, tab);
  }
  customer(person: PosPerson | null) {
    if (!person) return this.push({ type: "customer" });
    this.push(person.id ? { type: "customer", customerId: person.id } : { type: "customer", customerName: person.name, customerPhone: person.phone }, { name: "", variantLabel: null, price: "0", person });
  }
  discount(d: { kind: "percent" | "fixed"; value: number; reason: string } | { kind: "code"; code: string } | null) {
    this.push(!d ? { type: "discount" } : d.kind === "code" ? { type: "discount", discountKind: "code", discountCode: d.code } : { type: "discount", discountKind: d.kind, discountValue: d.value, text: d.reason });
  }

  open(key: string) {
    this.set({ current: key });
  }
  /** Leaves the bill where it is and starts an empty one. */
  fresh() {
    const { current, tabs } = this.state;
    const bill = this.bill();
    const known = tabs[current];
    this.set({ current: newKey() });
    // An empty bill is no bill: it would only fill the list.
    // (At a table it says that somebody sits there.)
    if (known?.status === "open" && !known.atTable && !bill.lines.length && !bill.payments.length) void this.cancel(current).catch(() => {});
  }
  took(...tabs: PosTab[]) {
    this.set({ tabs: { ...this.state.tabs, ...Object.fromEntries(tabs.map((t) => [t.key, t])) }, offline: false });
  }
  /** Seats people. If somebody else just did, this is their bill. */
  async openTable(tableId: number, guests: number) {
    const tab = await pos.openTable(tableId, newKey(), guests);
    this.took(tab);
    this.open(tab.key);
  }
  /** Sends what is new on this bill to the kitchen. The server decides which screen. */
  async toKitchen(key = this.state.current) {
    await this.settled();
    this.took(await pos.send(key));
  }
  async callCourse(course: number, key = this.state.current) {
    await this.settled();
    this.took(await pos.callCourse(key, course));
  }
  forget(key: string) {
    const tabs = { ...this.state.tabs };
    delete tabs[key];
    this.set({ tabs, waiting: this.state.waiting.filter((w) => w.tab !== key), ...(this.state.current === key && { current: newKey() }) });
  }
  async cancel(key: string, reason?: string) {
    if (this.state.waiting.some((w) => w.tab === key)) {
      // Never reached the server: nothing to cancel there.
      if (!this.state.tabs[key] && !this.sending) return this.forget(key);
      await this.settled();
    }
    if (this.state.tabs[key]) await pos.cancel(key, reason);
    this.forget(key);
  }

  /** When everything typed so far has reached the server; fails when it cannot. */
  settled(): Promise<void> {
    if (!this.state.waiting.length) return Promise.resolve();
    this.tries = 0;
    void this.send();
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error("No answer")), 20_000);
      this.idle.push(() => {
        clearTimeout(timer);
        done();
      });
    });
  }

  private async send() {
    if (this.sending || !this.live) return;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.sending = true;
    try {
      while (this.live && this.state.waiting.length) {
        const key = this.state.waiting[0].tab;
        const batch = this.state.waiting.filter((w) => w.tab === key).slice(0, BATCH);
        const sent = new Set(batch.map((w) => w.step.key));
        const rest = () => this.state.waiting.filter((w) => !sent.has(w.step.key));
        try {
          const { tab, refused } = await pos.steps(key, this.outletId, batch.map((w) => w.step));
          this.tries = 0;
          this.set({ waiting: rest(), tabs: { ...this.state.tabs, [key]: tab }, offline: false });
          [...new Set(refused.map((r) => r.message))].forEach((m) => this.tell.refused(m));
        } catch (err) {
          if (noAnswer(err)) {
            if (!(err instanceof ApiError)) this.set({ offline: true });
            this.retry = setTimeout(() => void this.send(), WAITS[Math.min(this.tries++, WAITS.length - 1)]);
            return;
          }
          this.set({ waiting: rest() });
          this.tell.refused((err as ApiError).message);
        }
      }
      if (!this.state.waiting.length) {
        const waitingFor = this.idle;
        this.idle = [];
        waitingFor.forEach((f) => f());
      }
    } finally {
      this.sending = false;
    }
  }
}

// ------------------------------------------------------------------ small helpers

/** The product or variant a barcode or SKU belongs to. */
export function findCode(list: PosProduct[], code: string, same: (a: string, b: string) => boolean): { product: PosProduct; variant: PosVariant | null } | null {
  const c = code.trim();
  if (!c) return null;
  const is = (x: string | null) => !!x && (same(x, c) || x.toLowerCase() === c.toLowerCase());
  for (const product of list) {
    const variant = product.variants.find((v) => is(v.barcode)) ?? null;
    if (variant || is(product.barcode)) return { product, variant };
  }
  for (const product of list) {
    const variant = product.variants.find((v) => is(v.sku)) ?? null;
    if (variant || is(product.sku)) return { product, variant };
  }
  return null;
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function searchProducts(list: PosProduct[], query: string, category: number | null): PosProduct[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length)
    return list.filter((p) => {
      const text = plain([p.name, p.sku, p.barcode, ...p.variants.flatMap((v) => [v.label, v.sku, v.barcode])].filter(Boolean).join(" "));
      return words.every((w) => text.includes(w));
    });
  return category === null ? list : list.filter((p) => p.categories.includes(category));
}

/** Notes a customer is likely to hand over for this amount: exact first is not one of them. */
export function cashGuesses(due: number, currency: string): number[] {
  const steps = currencyDecimals(currency) === 3 ? [0.5, 1, 5, 10, 20, 50] : [5, 10, 20, 50, 100, 200, 500];
  const out: number[] = [];
  for (const s of steps) {
    const n = round(Math.ceil(due / s - 1e-9) * s, currency);
    if (n > due && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 4);
}
