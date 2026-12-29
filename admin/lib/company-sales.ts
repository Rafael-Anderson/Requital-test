import { apiFetch, resolveImageUrl } from "./api";
import { taxAmount } from "./buying";
import { isApp } from "./native";
import { smallerProductPhoto } from "./smaller-photo";
import type { DraftBill } from "./types";
import { waLink } from "./validators";

// Company sales (flag company_sales): quotes, companies, invoices, what is owed, repeating
// orders. Mirrors backend/src/company-sales. Every figure comes from the server.

export const HOME = "/orders/company";

export type CompanyKind = "company" | "person";
export type InvoicePolicy = "ordered" | "delivered";
export type Language = "en" | "ar";
export interface CompanyName {
  id: number;
  kind: CompanyKind;
  name: string;
}
export interface CompanyRow extends CompanyName {
  legalName: string | null;
  trn: string | null;
  email: string | null;
  phone: string | null;
  people: number;
  archived: boolean;
  // Empty for a person who does not see money.
  owes: { currency: string; open: number; late: number }[];
}
export interface CompanyPerson {
  id: number;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  getsInvoices: boolean;
  seesMoney: boolean;
  account: { id: number; name: string; email: string | null } | null;
  // A shop account with the same email that nobody linked yet.
  found: { id: number; name: string; proven: boolean } | null;
}
export interface CompanyAddress {
  id: number;
  label: string;
  address: string;
  regionId: number | null;
  regionName: string | null;
  area: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
}
export interface CompanyFields {
  kind: CompanyKind;
  name: string;
  legalName: string | null;
  trn: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  countryCode: string | null;
  language: Language | null;
  notes: string | null;
  paymentDays: number | null;
  creditLimit: number | null;
  priceListId: number | null;
  salespersonUserId: number | null;
  invoicePolicy: InvoicePolicy | null;
  monthlyInvoice: boolean;
  noReminders: boolean;
}
export interface Company extends CompanyFields {
  id: number;
  archived: boolean;
  creditCurrency: string | null;
  priceListName: string | null;
  salespersonName: string | null;
  people: CompanyPerson[];
  addresses: CompanyAddress[];
  money: {
    currency: string;
    invoiced: number;
    notInvoiced: number;
    unused: number;
    total: number;
    limit: number | null;
    unusedCredit: { currency: string; amount: number }[];
  } | null;
}
export interface CompanyOrder {
  id: number;
  number: number;
  status: string;
  paymentStatus: string;
  total: number;
  currency: string;
  createdAt: string;
  deliveryDate: string | null;
  poNumber: string | null;
  quote: { id: number; number: string } | null;
  leftToInvoice: number | null;
}

export type QuoteState = "draft" | "sent" | "seen" | "accepted" | "declined" | "expired" | "cancelled";
export interface QuoteLine {
  id: string;
  kind: "item" | "section" | "note";
  text: string | null;
  productId: number | null;
  variantId: number | null;
  name: string | null;
  variantLabel: string | null;
  photo: string | null;
  quantity: number;
  price: number;
  autoPrice: boolean;
  discountPercent: number;
  optional: boolean;
  taxable: boolean;
}
export interface QuoteContent {
  v: 1;
  intro: string | null;
  terms: string | null;
  lines: QuoteLine[];
  showDiscounts: boolean;
  discount: { type: "percent" | "fixed"; value: number } | null;
  deposit: { type: "percent" | "amount"; value: number } | null;
  photos: string[];
  orderType: "delivery" | "pickup";
  address: string | null;
  regionId: number | null;
  area: string | null;
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
  note: string | null;
  poNumber: string | null;
  deliveryFee: number | null;
}
export interface Margin {
  cost: number;
  margin: number;
  percent: number | null;
  // Items with no known cost: they are left out of the cost.
  unknown: string[];
}
export interface Priced {
  content: QuoteContent;
  bill: DraftBill | null;
  billError: string | null;
  // NULL for a person who may not see it.
  margin: Margin | null;
}
export interface QuoteRow {
  id: number;
  number: string;
  title: string | null;
  state: QuoteState;
  version: number;
  isChanged: boolean;
  validUntil: string;
  company: { id: number; name: string };
  personName: string | null;
  total: number | null;
  currency: string;
  orderProblem: string | null;
  order: { id: number; number: number } | null;
  updatedAt: string;
}
export type Strokes = number[][][];
export interface QuoteEvent {
  id: number;
  kind: "sent" | "seen" | "question" | "answer" | "accepted" | "declined" | "expired" | "cancelled" | "reminded" | "paid" | (string & {});
  version: number | null;
  by: string | null;
  byStaff: boolean;
  text: string | null;
  signature: { typed?: string; drawn?: Strokes } | null;
  createdAt: string;
}
export interface Quote extends Priced {
  id: number;
  number: string;
  title: string | null;
  state: QuoteState;
  version: number;
  isChanged: boolean;
  validUntil: string;
  outletId: number;
  salespersonUserId: number | null;
  company: { id: number; kind: CompanyKind; name: string; email: string | null; phone: string | null; priceListId: number | null };
  person: { id: number; name: string; email: string | null; phone: string | null } | null;
  extras: string[] | null;
  agreedTotal: number | null;
  orderProblem: string | null;
  link: string | null;
  cardAvailable: boolean;
  order: { id: number; number: number; status: string; paymentStatus: string; total: number } | null;
  papers: { id: number; kind: InvoiceKind; number: string; total: number; open: number }[];
  versions: { version: number; total: number; currency: string; sentTo: string | null; createdAt: string }[];
  events: QuoteEvent[];
  updatedAt: string;
}
export interface QuoteTemplates {
  saved: { id: number; name: string; lines: number; photo: string | null; intro: string | null; updatedAt: string }[];
  starters: { key: string; name: string; about: string }[];
}
export interface NewQuote {
  companyId: number;
  personId?: number | null;
  outletId: number;
  title?: string | null;
  templateId?: number | null;
  starter?: string | null;
  copyOf?: number | null;
}

export type InvoiceKind = "invoice" | "deposit" | "proforma" | "credit";
export type Age = "notDue" | "d30" | "d60" | "d90" | "older";
export interface InvoiceRow {
  id: number;
  kind: InvoiceKind;
  number: string;
  issuedOn: string;
  dueOn: string | null;
  currency: string;
  net: number;
  tax: number;
  total: number;
  paid: number;
  credited: number;
  open: number;
  age: Age | null;
  poNumber: string | null;
  sentAt: string | null;
  sentTo: string | null;
  company: { id: number; name: string };
}
export interface InvoiceLine {
  id: number;
  kind: string;
  orderId: number | null;
  orderNumber: number | null;
  description: string;
  detail: string | null;
  quantity: number;
  unitPrice: number | null;
  discount: number;
  net: number;
  taxRate: number | null;
  tax: number;
  total: number;
  creditedQuantity: number;
  creditedTotal: number;
}
export interface Invoice extends Omit<InvoiceRow, "company"> {
  company: { id: number; name: string; email: string | null };
  emails: string[];
  parties: { company: { name: string; legalName: string | null; trn: string | null; address: string | null }; person: { name: string } | null; shop: { trn: string | null } };
  note: string | null;
  creditOf: { id: number; number: string } | null;
  lines: InvoiceLine[];
  payments: { id: number; number: string; paidOn: string; method: string; amount: number }[];
  credits: { id: number; number: string; total: number; issuedOn: string; note: string | null }[];
  reminders: { days: number; sentTo: string; createdAt: string }[];
  canCredit: boolean;
}
export interface WaitingLine {
  itemId: number | null;
  name: string;
  detail: string | null;
  quantity: number;
  left: number;
  amount: number;
}
export interface WaitingOrder {
  id: number;
  number: number;
  status: string;
  day: string;
  outletName: string;
  quoteNumber: string | null;
  poNumber: string | null;
  currency: string;
  total: number;
  left: number;
  deposit: number;
  // NULL: it can go on an invoice now.
  waitsFor: "delivery" | "month" | null;
  lines: WaitingLine[];
}
export interface WaitingCompany {
  company: { id: number; name: string };
  policy: InvoicePolicy;
  monthly: boolean;
  orders: WaitingOrder[];
}
export interface InvoiceInput {
  kind: "invoice" | "proforma";
  companyId: number;
  orders: { orderId: number; lines?: { itemId?: number | null; quantity: number }[] }[];
  poNumber?: string | null;
  note?: string | null;
  clientKey: string;
}
export interface InvoicePreview {
  currency: string;
  issuedOn: string;
  dueOn: string;
  net: number;
  tax: number;
  total: number;
  lines: { kind: string; description: string; detail: string | null; quantity: number; net: number; tax: number; taxRate: number | null; total: number }[];
}

export type Ages = Record<Age, number>;
export interface OwedRow extends Ages {
  id: number;
  name: string;
  all: number;
  unused: number;
}
export interface Owed {
  today: string;
  companies: number;
  currencies: { currency: string; total: Ages & { all: number; unused: number }; companies: OwedRow[] }[];
}
export interface PaymentRow {
  id: number;
  number: string;
  direction: "in" | "out";
  paidOn: string;
  method: string;
  reference: string | null;
  amount: number;
  currency: string;
  note: string | null;
  voided: boolean;
  voidReason: string | null;
  company: { id: number; name: string };
  used: number;
  papers: string | null;
}
export interface PaymentInput {
  direction: "in" | "out";
  paidOn: string;
  method: string;
  reference?: string | null;
  amount: number;
  currency: string;
  note?: string | null;
  parts?: { invoiceId: number; amount: number }[];
  clientKey: string;
}
export interface Statement {
  company: { id: number; name: string };
  from: string;
  to: string;
  today: string;
  currency: string;
  before: number;
  lines: { kind: string; id: number; number: string; day: string; dueOn: string | null; extra: string | null; amount: number; balance: number }[];
  after: number;
  ages: Ages;
}

export interface StandingFields {
  companyId: number;
  personId?: number | null;
  outletId: number;
  name: string;
  every: "week" | "month";
  everyCount: number;
  weekdays: number[];
  startsOn: string;
  endsOn?: string | null;
  leadDays: number;
  salespersonUserId?: number | null;
  content: QuoteContent;
}
export interface StandingOrder extends Omit<StandingFields, "companyId"> {
  id: number;
  company: { id: number; name: string };
  paused: boolean;
  next: string | null;
}
export interface StandingRun {
  id: number;
  standingOrderId: number;
  name: string;
  company: { id: number; name: string };
  runOn: string;
  state: "waiting" | "working" | "ordered" | "skipped" | (string & {});
  problem: string | null;
  order: { id: number; number: number } | null;
}
export interface StandingList {
  today: string;
  orders: StandingOrder[];
  runs: StandingRun[];
}
export interface RunView extends Priced {
  id: number;
  name: string;
  companyId: number;
  outletId: number;
  runOn: string;
  state: string;
}

export interface CompanySettings {
  quoteDays: number;
  invoicePolicy: InvoicePolicy;
  paymentDays: number;
  creditLimitAction: "warn" | "block";
  branchSeesMargin: boolean;
  quoteReminderDays: number | null;
  quoteTerms: string | null;
  bankDetails: string | null;
}
export interface ReminderStep {
  id: number;
  days: number;
  subject: string;
  body: string;
  isOn: boolean;
}
export interface SalesReport {
  month: string;
  people: {
    userId: number;
    name: string;
    commissionPercent: number | null;
    amounts: { currency: string; orders: number; sold: number; paidOrders: number; paid: number; target: number | null; commission: number | null }[];
  }[];
}
export interface CompanyOverview {
  today: string;
  money: { currencies: { currency: string; owed: number; late: number; unused: number }[] } | null;
  quotes: { id: number; number: string; title: string | null; state: QuoteState; validUntil: string; companyName: string; total: number; currency: string }[];
  questions: { id: number; number: string; companyName: string; text: string }[];
  problems: { id: number; number: string; companyName: string; problem: string | null }[];
  waitingRuns: number;
}
export interface Paged<T> {
  page: number;
  pageSize: number;
  total: number;
  data: T[];
}
export interface Allow {
  allowOverLimit?: boolean;
  allowOverCredit?: boolean;
}

// ---- calls ----

const send = (method: string, body: unknown = {}): RequestInit => ({ method, body: JSON.stringify(body) });
const query = (params: Record<string, string | number | null | undefined>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") qs.set(k, String(v));
  const text = qs.toString();
  return text ? `?${text}` : "";
};
const get = <T,>(path: string) => apiFetch<T>(`/company-sales/${path}`);
const put = <T,>(path: string, method: string, body?: unknown) => apiFetch<T>(`/company-sales/${path}`, send(method, body));

export const sales = {
  overview: () => get<CompanyOverview>("overview"),
  settings: () => get<CompanySettings>("settings"),
  saveSettings: (d: Partial<CompanySettings>) => put<CompanySettings>("settings", "PATCH", d),
  steps: () => get<ReminderStep[]>("reminder-steps"),
  saveStep: (d: Omit<ReminderStep, "id">, id?: number) => put<ReminderStep[]>(`reminder-steps${id ? `/${id}` : ""}`, id ? "PUT" : "POST", d),
  removeStep: (id: number) => put<ReminderStep[]>(`reminder-steps/${id}`, "DELETE"),
  staff: () => get<{ id: number; name: string }[]>("staff"),

  companies: (p: { search?: string; state?: "active" | "archived"; page?: number }) => get<Paged<CompanyRow>>(`companies${query(p)}`),
  names: (search: string) => get<CompanyName[]>(`company-names${query({ search })}`),
  company: (id: number) => get<Company>(`companies/${id}`),
  saveCompany: (d: Partial<CompanyFields> & { kind: CompanyKind; name: string }, id?: number) => put<Company>(`companies${id ? `/${id}` : ""}`, id ? "PUT" : "POST", d),
  archive: (id: number, archived: boolean) => put<Company>(`companies/${id}/archive`, "POST", { archived }),
  savePerson: (id: number, d: Partial<Omit<CompanyPerson, "id" | "account" | "found">> & { name: string; customerId?: number | null }, personId?: number) =>
    put<Company>(`companies/${id}/people${personId ? `/${personId}` : ""}`, personId ? "PUT" : "POST", d),
  removePerson: (id: number, personId: number) => put<Company>(`companies/${id}/people/${personId}`, "DELETE"),
  saveAddress: (id: number, d: Omit<CompanyAddress, "id" | "regionName">, addressId?: number) =>
    put<Company>(`companies/${id}/addresses${addressId ? `/${addressId}` : ""}`, addressId ? "PUT" : "POST", d),
  removeAddress: (id: number, addressId: number) => put<Company>(`companies/${id}/addresses/${addressId}`, "DELETE"),
  orders: (id: number) => get<{ today: string; data: CompanyOrder[] }>(`companies/${id}/orders`),

  owed: () => get<Owed>("owed"),
  statement: (id: number, p: { from: string; to: string; currency?: string }) => get<Statement>(`companies/${id}/statement${query(p)}`),
  sendStatement: (id: number, d: { from: string; to: string; currency?: string; email: string; message?: string }) => put<{ ok?: boolean }>(`companies/${id}/statement/send`, "POST", d),
  payments: (p: { companyId?: number; page?: number }) => get<Paged<PaymentRow>>(`payments${query(p)}`),
  pay: (companyId: number, d: PaymentInput) => put<PaymentRow>(`companies/${companyId}/payments`, "POST", d),
  useCredit: (companyId: number, currency: string) => put<unknown>(`companies/${companyId}/use-credit`, "POST", { currency }),
  takeBack: (id: number, reason: string) => put<PaymentRow>(`payments/${id}/take-back`, "POST", { reason }),

  waiting: (companyId?: number) => get<WaitingCompany[]>(`waiting${query({ companyId })}`),
  invoices: (p: { companyId?: number; kind?: string; state?: string; search?: string; page?: number }) => get<Paged<InvoiceRow>>(`invoices${query(p)}`),
  invoice: (id: number) => get<Invoice>(`invoices/${id}`),
  previewInvoice: (d: InvoiceInput) => put<InvoicePreview>("invoices/preview", "POST", d),
  issue: (d: InvoiceInput) => put<Invoice>("invoices", "POST", d),
  deposit: (d: { orderId: number; type: "percent" | "amount"; value: number; note?: string | null; clientKey: string }) => put<Invoice>("deposits", "POST", d),
  sendInvoice: (id: number, d: { email: string; message?: string }) => put<Invoice>(`invoices/${id}/send`, "POST", d),
  credit: (id: number, d: { lines?: { lineId: number; quantity?: number; amount?: number }[]; reason: string; billAgain: boolean; clientKey: string }) =>
    put<Invoice>(`invoices/${id}/credit`, "POST", d),

  quotes: (p: { state?: string; companyId?: number; outletId?: number | null; search?: string; page?: number }) =>
    get<Paged<QuoteRow> & { counts: Partial<Record<QuoteState, number>> }>(`quotes${query(p)}`),
  quote: (id: number) => get<Quote>(`quotes/${id}`),
  newQuote: (d: NewQuote) => put<Quote>("quotes", "POST", d),
  saveQuote: (id: number, d: { updatedAt: string; title?: string | null; personId?: number | null; validUntil: string; salespersonUserId?: number | null; outletId: number; content: QuoteContent }) =>
    put<Quote>(`quotes/${id}`, "PUT", d),
  preview: (d: { companyId: number; outletId: number; content: QuoteContent }) => put<Priced>("quotes/preview", "POST", d),
  sendQuote: (id: number, d: { email?: string | null; message?: string | null }) => put<Quote>(`quotes/${id}/send`, "POST", d),
  cancelQuote: (id: number) => put<Quote>(`quotes/${id}/cancel`, "POST"),
  answer: (id: number, text: string) => put<Quote>(`quotes/${id}/answer`, "POST", { text }),
  acceptFor: (id: number, d: { extras: string[]; name: string; note?: string | null } & Allow) => put<Quote>(`quotes/${id}/accept`, "POST", d),
  delivery: (id: number, d: Partial<Pick<QuoteContent, "address" | "regionId" | "area" | "deliveryDate" | "deliveryTimeSlot" | "receiverName" | "receiverPhone">>) =>
    put<Quote>(`quotes/${id}/delivery`, "PUT", d),
  makeOrder: (id: number, d: Allow) => put<Quote>(`quotes/${id}/order`, "POST", d),
  photo: async (file: File) => {
    const body = new FormData();
    body.append("file", isApp() ? await smallerProductPhoto(file) : file);
    return apiFetch<{ url: string }>("/company-sales/quotes/photos", { method: "POST", body });
  },
  templates: () => get<QuoteTemplates>("quote-templates"),
  saveTemplate: (quoteId: number, name: string) => put<QuoteTemplates>("quote-templates", "POST", { quoteId, name }),
  removeTemplate: (id: number) => put<QuoteTemplates>(`quote-templates/${id}`, "DELETE"),

  repeating: (p: { companyId?: number; outletId?: number | null } = {}) => get<StandingList>(`standing-orders${query(p)}`),
  repeatingOrder: (id: number) => get<StandingOrder>(`standing-orders/${id}`),
  saveRepeating: (d: StandingFields, id?: number) => put<StandingOrder>(`standing-orders${id ? `/${id}` : ""}`, id ? "PUT" : "POST", d),
  pause: (id: number, paused: boolean) => put<unknown>(`standing-orders/${id}/pause`, "POST", { paused }),
  run: (id: number) => get<RunView>(`standing-runs/${id}`),
  confirmRun: (id: number, d: Allow & { content?: QuoteContent }) => put<StandingList>(`standing-runs/${id}/confirm`, "POST", d),
  skipRun: (id: number) => put<StandingList>(`standing-runs/${id}/skip`, "POST"),

  report: (month: string) => get<SalesReport>(`sales-report${query({ month })}`),
  commission: (userId: number, commissionPercent: number | null) => put<unknown>(`salespeople/${userId}`, "PUT", { commissionPercent }),
  target: (userId: number, month: string, amount: number | null) => put<unknown>(`salespeople/${userId}/target`, "PUT", { month, amount }),
};

export const pdfPath = {
  quote: (id: number) => `/company-sales/quotes/${id}/pdf`,
  invoice: (id: number) => `/company-sales/invoices/${id}/pdf`,
  statement: (id: number, p: { from: string; to: string; currency?: string }) => `/company-sales/companies/${id}/statement/pdf${query(p)}`,
};

// ---- words ----

export const QUOTE_LABELS: Record<QuoteState, string> = { draft: "Not sent", sent: "Sent", seen: "Opened", accepted: "Accepted", declined: "Declined", expired: "Too late", cancelled: "Cancelled" };
export const INVOICE_LABELS: Record<InvoiceKind, string> = { invoice: "Invoice", deposit: "Deposit invoice", proforma: "Pro forma", credit: "Credit note" };
export const AGES: { key: Age; label: string; long: string }[] = [
  { key: "notDue", label: "Not due", long: "Not due yet" },
  { key: "d30", label: "0 to 30", long: "Up to 30 days late" },
  { key: "d60", label: "31 to 60", long: "31 to 60 days late" },
  { key: "d90", label: "61 to 90", long: "61 to 90 days late" },
  { key: "older", label: "Over 90", long: "More than 90 days late" },
];
export const PAY_METHODS: Record<string, string> = { bank: "Bank transfer", cash: "Cash", card: "Card", cheque: "Cheque", online: "Card on the website", other: "Other" };
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const and = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
export function repeatText(s: Pick<StandingFields, "every" | "everyCount" | "weekdays" | "startsOn">): string {
  if (s.every === "week") {
    const days = and([...s.weekdays].sort((a, b) => a - b).map((d) => WEEKDAYS[d - 1]));
    return s.everyCount === 1 ? `Every ${days}` : `Every ${s.everyCount} weeks on ${days}`;
  }
  const day = Number(s.startsOn.slice(8, 10));
  return s.everyCount === 1 ? `Every month on day ${day}` : `Every ${s.everyCount} months on day ${day}`;
}

// ---- the document while it is being written ----

let made = 0;
export const lineId = () => `n${Date.now().toString(36)}${(++made).toString(36)}`;
export const emptyLine = (kind: QuoteLine["kind"], more: Partial<QuoteLine> = {}): QuoteLine => ({
  id: lineId(),
  kind,
  text: null,
  productId: null,
  variantId: null,
  name: null,
  variantLabel: null,
  photo: null,
  quantity: 1,
  price: 0,
  autoPrice: false,
  discountPercent: 0,
  optional: false,
  taxable: true,
  ...more,
});
export const emptyContent = (): QuoteContent => ({
  v: 1,
  intro: null,
  terms: null,
  lines: [],
  showDiscounts: true,
  discount: null,
  deposit: null,
  photos: [],
  orderType: "delivery",
  address: null,
  regionId: null,
  area: null,
  deliveryDate: null,
  deliveryTimeSlot: null,
  receiverName: null,
  receiverPhone: null,
  note: null,
  poNumber: null,
  deliveryFee: null,
});

// Lines that say something. A row somebody just added and left empty is not sent.
export const isBlank = (l: QuoteLine) => (l.kind === "item" ? !l.productId && !l.name?.trim() && !l.price : !l.text?.trim());
export function tidy(c: QuoteContent): QuoteContent {
  const t = (s: string | null) => s?.trim() || null;
  return {
    ...c,
    intro: t(c.intro),
    terms: t(c.terms),
    address: t(c.address),
    area: t(c.area),
    deliveryTimeSlot: t(c.deliveryTimeSlot),
    receiverName: t(c.receiverName),
    receiverPhone: t(c.receiverPhone),
    note: t(c.note),
    poNumber: t(c.poNumber),
    deliveryDate: c.deliveryDate || null,
    lines: c.lines.filter((l) => !isBlank(l)).map((l) => ({ ...l, text: t(l.text), name: t(l.name) })),
  };
}

// What is wrong with it, in words that name the line. NULL when it can be saved.
export function contentProblem(c: QuoteContent): string | null {
  for (const l of c.lines) {
    if (l.kind !== "item" || isBlank(l)) continue;
    const name = l.name?.trim() || (l.productId ? "this product" : "");
    if (!name) return "Give every item a name.";
    if (!Number.isInteger(l.quantity) || l.quantity < 1) return `Enter a whole number for the quantity of ${name}.`;
    if (!(l.price >= 0)) return `Enter a price for ${name}.`;
    if (!(l.discountPercent >= 0 && l.discountPercent <= 100)) return `The discount of ${name} must be between 0 and 100.`;
  }
  if (c.discount && !(c.discount.value >= 0)) return "Enter the discount as a number.";
  if (c.deposit && !(c.deposit.value > 0)) return "Enter how much deposit you ask for, or choose no deposit.";
  if (c.deposit?.type === "percent" && c.deposit.value > 100) return "A deposit is at most 100 percent.";
  if (Boolean(c.receiverName?.trim()) !== Boolean(c.receiverPhone?.trim())) return "Enter the name and the phone number of the receiver, or neither.";
  return null;
}
export const withoutPrice = (c: QuoteContent) => c.lines.filter((l) => l.kind === "item" && !l.price && !l.autoPrice).map((l) => l.name ?? "An item");

export const photoUrl = (url: string | null) => resolveImageUrl(url);

// A chat with the text ready. The person presses send there.
export const whatsappLink = (phone: string | null, text: string) => `${phone ? waLink(phone) : "https://wa.me/"}?text=${encodeURIComponent(text)}`;

// Shown while a quote is written. What is asked for in the end is the server's figure.
export function depositOf(deposit: QuoteContent["deposit"], total: number, currency: string): number | null {
  if (!deposit || !(deposit.value > 0)) return null;
  return deposit.type === "percent" ? taxAmount(total, deposit.value, currency) : Math.min(total, deposit.value);
}
