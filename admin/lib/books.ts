import { apiFetch } from "./api";
import type { DateRange } from "@/components/ui/DateRangePicker";

// The books (flag books): what came in, what went out, who owes whom. Mirrors
// backend/src/books. The server works out every figure; this file only asks and names.

export const HOME = "/money";
export const filePath = (id: number) => `/books/expenses/${id}/file`;

export interface Opening {
  bank: string;
  tills: string;
  safe: string;
  card: string;
  tax: string;
  staff: string;
  loans: string;
  capital: string;
}
export interface BookState {
  active: boolean;
  startDate: string | null;
  currency: string;
  today: string;
  waiting: number;
  taxLockedUntil: string | null;
  lockedUntil: string | null;
  hasTill: boolean;
  canUnlock: boolean;
  opening: Opening | null;
}
export interface NamedAmount {
  id?: number | null;
  name?: string;
  amount: number;
}
export interface OpeningInput extends Record<keyof Opening, number> {
  startDate: string;
  alsoOwedToYou?: NamedAmount[];
  alsoYouOwe?: NamedAmount[];
  onTheWay?: NamedAmount[];
}
export interface Preview {
  currency: string;
  startDate: string;
  items: { key: string; side: "have" | "owe"; from: "you" | "records"; amount: string; count: number | null }[];
  have: string;
  owe: string;
  capital: string;
  earlier: string;
  unknownCost: number;
  notes: string[];
  seen: string;
}

interface Sums {
  month: string;
  income: string;
  costs: string;
  profit: string;
}
export interface Overview {
  currency: string;
  startDate: string;
  today: string;
  bank: string;
  cash: string;
  cashParts: { tills: string; safe: string; riders: string };
  onTheWay: string;
  owedToYou: string;
  youOwe: string;
  customersPaidAhead: string;
  stock: string;
  thisMonth: Sums;
  lastMonth: Sums;
  waiting: number;
  look: number;
  checkedOn: string | null;
}
export interface OwedToYou {
  currency: string;
  total: string;
  orders: { id: number; number: number; name: string; amount: string; since: string; reason: string | null }[];
  companies: { id: number | null; name: string | null; amount: string }[];
  earlier: string;
  onTheWay: { kind: "card" | "app"; name: string | null; amount: string }[];
}
export type OweKey = "suppliers" | "unbilled" | "staff" | "card" | "tax" | "loans" | "paidAhead" | "giftCards" | "storeCredit";
export interface YouOwe {
  currency: string;
  today: string;
  total: string;
  groups: { key: OweKey; amount: string }[];
  suppliers: { id: number | null; name: string | null; amount: string; nextDue: string | null }[];
  staff: { id: number | null; name: string | null; amount: string }[];
}
export type AccountType = "asset" | "liability" | "equity" | "income" | "cost";
export interface ResultLine {
  accountId: number;
  code: string;
  name: string;
  role: string | null;
  category: string | null;
  type: AccountType;
  amount: string;
}
export interface Results {
  currency: string;
  from: string;
  to: string;
  income: string;
  costs: string;
  gross: string;
  profit: string;
  lines: ResultLine[];
  branches: { outletId: number | null; name: string | null; income: string; costs: string; profit: string }[];
  unknownCost: number;
}
export type ChoiceSource = "order" | "return" | "companypayment" | "giftcard" | "cashmove";
export interface Look {
  currency: string;
  problems: { id: number; text: string | null; paper: string | null; source: string; sourceId: number; at: string }[];
  toSort: { source: ChoiceSource; sourceId: number; paper: string | null; amount: string; direction: "in" | "out" }[];
  cashMoves: { id: number; direction: string; amount: string; reason: string; at: string }[];
  unknownCosts: { ingredientId: number; name: string; sold: number }[];
  waitingCosts: { id: number; description: string; total: string; currency: string; spentOn: string }[];
  check: { day: string; items: { key: string; text: string; books: string | null; shop: string | null; fix?: "stock"; id?: number }[] } | null;
}

export type PaidWith = "bank" | "cash" | "card" | "staff" | "owner";
export type TaxKind = "standard" | "zero" | "exempt" | "reverse" | "none";
interface CostFields {
  id: number;
  category: string;
  description: string;
  netAmount: string;
  taxAmount: string;
  total: string;
  currency: string;
  taxKind: TaxKind;
  taxRate: number;
  paidWith: PaidWith;
  outletId: number | null;
  outletName: string | null;
  labelId: number | null;
  labelName: string | null;
}
export interface Expense extends CostFields {
  number: string;
  waiting: boolean;
  spentOn: string;
  staffUserId: number | null;
  staffName: string | null;
  paidTo: string | null;
  paidToTrn: string | null;
  receiptNumber: string | null;
  paidBackOn: string | null;
  paidBackWith: string | null;
  hasFile: boolean;
  fileType: string | null;
  repeatingId: number | null;
  voided: boolean;
  voidReason: string | null;
}
export interface CostInput {
  clientKey: string;
  category: string;
  description: string;
  total: number;
  taxKind: TaxKind;
  taxRate?: number;
  taxAmount?: number;
  currency?: string;
  paidWith: PaidWith;
  outletId?: number | null;
  labelId?: number | null;
}
export interface ExpenseInput extends CostInput {
  spentOn: string;
  paidTo?: string | null;
  paidToTrn?: string | null;
  receiptNumber?: string | null;
  staffUserId?: number | null;
}
export interface Repeating extends CostFields {
  everyMonths: number;
  firstOn: string;
  nextOn: string | null;
  endsOn: string | null;
  stopped: boolean;
}
export interface Spread extends CostFields {
  paidOn: string;
  firstMonth: string;
  months: number;
  monthsDone: number;
  used: string;
  left: string;
  perMonth: string;
  voided: boolean;
}
export interface Asset {
  id: number;
  name: string;
  boughtOn: string;
  currency: string;
  cost: string;
  taxAmount: string;
  leftover: string;
  months: number;
  lost: string;
  worth: string;
  perMonth: string;
  outletId: number | null;
  outletName: string | null;
  soldOn: string | null;
  soldFor: string | null;
  voided: boolean;
}
export interface Loan {
  id: number;
  lender: string;
  takenOn: string;
  amount: string;
  currency: string;
  paidInto: string;
  left: string;
  voided: boolean;
  payments: { id: number; paidOn: string; paidWith: string; principal: string; interest: string; voided: boolean }[];
}
export type MoveKind = "move" | "payout" | "owner_in" | "owner_out" | "tax";
export interface Move {
  id: number;
  kind: MoveKind;
  movedOn: string;
  amount: string;
  fee: string;
  feeTax: string;
  currency: string;
  from: string | null;
  to: string | null;
  note: string | null;
  voided: boolean;
}
export interface MoveInput {
  clientKey: string;
  kind: MoveKind;
  movedOn: string;
  amount: number;
  fee?: number;
  feeTax?: number;
  from?: string;
  to?: string;
  outletId?: number | null;
  note?: string | null;
}
export interface Label {
  id: number;
  name: string;
  budget: string | null;
  startsOn: string | null;
  endsOn: string | null;
  archived: boolean;
  income: string;
  spent: string;
  result: string;
}
export interface LabelInput {
  name: string;
  budget?: number | null;
  startsOn?: string | null;
  endsOn?: string | null;
}
export interface Account {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  role: string | null;
  category: string | null;
  archived: boolean;
  // Debit less credit: below zero is a credit.
  moved: string;
  balance: string;
}
export interface Entry {
  id: number;
  number: string;
  journal: string;
  day: string;
  belongsTo: string | null;
  text: string;
  source: string;
  sourceId: number | null;
  by: string | null;
  reverses: string | null;
  reversedBy: string | null;
  createdAt: string;
  lines: {
    accountId: number;
    code: string;
    account: string;
    debit: string;
    credit: string;
    outlet: string | null;
    label: string | null;
    who: string | null;
    detail: string | null;
    taxKind: string | null;
    taxRate: number | null;
  }[];
}
interface Paged<T> {
  currency: string;
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface ListQuery {
  page?: number;
  from?: string;
  to?: string;
  outletId?: number | null;
  labelId?: number | string | null;
  accountId?: number | string | null;
  source?: string | null;
  sourceId?: number | string | null;
  search?: string;
  only?: "waiting" | "staff" | "";
}

const send = (method: string, body: unknown = {}): RequestInit => ({ method, body: JSON.stringify(body) });
const post = <T,>(path: string, body?: unknown) => apiFetch<T>(`/books/${path}`, send("POST", body));
const get = <T,>(path: string, q: ListQuery | Record<string, string | number> = {}) => {
  const p = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v === undefined || v === null || v === "" ? [] : [[k, String(v)]])));
  return apiFetch<T>(`/books/${path}${p.size ? `?${p}` : ""}`);
};

export const books = {
  state: () => get<BookState>("state"),
  suggest: (startDate: string) => get<{ tills: string }>("start/suggest", { startDate }),
  preview: (d: OpeningInput) => post<Preview>("start/preview", d),
  start: (d: OpeningInput & { seen: string }) => post<BookState>("start", d),
  saveOpening: (d: OpeningInput) => apiFetch<BookState>("/books/opening", send("PUT", d)),

  overview: () => get<Overview>("overview"),
  owedToYou: () => get<OwedToYou>("owed-to-you"),
  youOwe: () => get<YouOwe>("you-owe"),
  results: (q: ListQuery) => get<Results>("results", q),

  look: () => get<Look>("look"),
  tryAgain: (id: number) => post(`look/${id}/again`),
  choose: (d: { source: ChoiceSource; sourceId: number; accountId: number; note?: string }) => post("look/answer", d),
  setCost: (d: { clientKey: string; ingredientId: number; cost: number }) => post("look/cost", d),
  fixStock: (ingredientId: number) => post(`look/stock/${ingredientId}`),

  expenses: (q: ListQuery) => get<Paged<Expense> & { sums: { currency: string; total: string; tax: string }[] }>("expenses", q),
  expense: (id: number) => get<Expense>(`expenses/${id}`),
  addExpense: (d: ExpenseInput) => post<Expense>("expenses", d),
  confirmExpense: (id: number, d: ExpenseInput) => post<Expense>(`expenses/${id}/confirm`, d),
  paidBack: (id: number, d: { paidOn: string; paidWith: "bank" | "cash" }) => post<Expense>(`expenses/${id}/paid-back`, d),
  voidExpense: (id: number, reason: string) => post(`expenses/${id}/take-back`, { reason }),
  saveFile: (id: number, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return apiFetch<Expense>(filePath(id), { method: "POST", body });
  },

  repeating: () => get<{ items: Repeating[] }>("repeating"),
  addRepeating: (d: CostInput & { everyMonths: number; firstOn: string; endsOn?: string | null }) => post("repeating", d),
  stopRepeating: (id: number) => post(`repeating/${id}/stop`),
  spreads: () => get<{ items: Spread[] }>("spread"),
  addSpread: (d: CostInput & { paidOn: string; firstMonth: string; months: number }) => post("spread", d),
  voidSpread: (id: number) => post(`spread/${id}/take-back`),
  assets: () => get<{ items: Asset[] }>("assets"),
  addAsset: (d: Omit<CostInput, "category" | "description" | "labelId"> & { name: string; boughtOn: string; months: number; leftover?: number; lostBefore?: number }) => post("assets", d),
  sellAsset: (id: number, d: { soldOn: string; soldFor: number; taxAmount?: number; paidInto: "bank" | "cash" }) => post(`assets/${id}/sell`, d),
  voidAsset: (id: number) => post(`assets/${id}/take-back`),
  loans: () => get<{ items: Loan[] }>("loans"),
  addLoan: (d: { clientKey: string; lender: string; takenOn: string; amount: number; paidInto: "bank" | "cash" }) => post("loans", d),
  payLoan: (id: number, d: { clientKey: string; paidOn: string; paidWith: "bank" | "cash"; principal: number; interest: number }) => post(`loans/${id}/payments`, d),
  voidLoan: (id: number) => post(`loans/${id}/take-back`),
  voidLoanPayment: (id: number) => post(`loan-payments/${id}/take-back`),

  moves: (q: ListQuery) => get<Paged<Move> & { from: { cardCompanies: string[]; apps: string[] } }>("moves", q),
  addMove: (d: MoveInput) => post("moves", d),
  voidMove: (id: number, reason: string) => post(`moves/${id}/take-back`, { reason }),

  labels: () => get<{ currency: string; items: Label[] }>("labels"),
  addLabel: (d: LabelInput) => post<{ id: number }>("labels", d),
  saveLabel: (id: number, d: LabelInput) => apiFetch(`/books/labels/${id}`, send("PUT", d)),
  archiveLabel: (id: number) => apiFetch(`/books/labels/${id}`, { method: "DELETE" }),
  labelOf: (source: "order" | "supplierbill", sourceId: number) => get<{ labelId: number | null }>("labels/link", { source, sourceId }),
  linkLabel: (d: { source: "order" | "supplierbill"; sourceId: number; labelId: number | null }) => post("labels/link", d),

  accounts: (q: ListQuery = {}) => get<{ currency: string; items: Account[]; debit: string; credit: string }>("accounts", q),
  addAccount: (d: { code: string; name: string; type: AccountType }) => post("accounts", d),
  saveAccount: (id: number, d: { code: string; name: string; archived?: boolean }) => apiFetch(`/books/accounts/${id}`, send("PUT", d)),
  entries: (q: ListQuery) => get<Paged<Entry>>("entries", q),
  addEntry: (d: { clientKey: string; day: string; text: string; lines: { accountId: number; debit?: number; credit?: number; outletId?: number | null; labelId?: number | null }[] }) => post<{ id: number }>("entries", d),
  reverse: (id: number, d: { clientKey: string; day: string; reason: string }) => post(`entries/${id}/reverse`, d),
  rates: () => get<{ currency: string; items: { currency: string; day: string; rate: string }[] }>("rates"),
  saveRate: (d: { currency: string; day: string; rate: number }) => post("rates", d),
  lock: (d: { what: "tax" | "all"; until: string | null }) => post<{ open: number }>("lock", d),
};

// ---- words ----

export const PAID_LABELS: Record<PaidWith, string> = {
  bank: "From the bank",
  cash: "Cash from the shop",
  card: "Company card",
  staff: "A team member, with their own money",
  owner: "The owner, with their own money",
};
export const TAX_LABELS: Record<TaxKind, string> = {
  standard: "VAT is in the price",
  zero: "VAT is 0%",
  exempt: "No VAT (exempt)",
  reverse: "From abroad, VAT not charged",
  none: "No VAT on the receipt",
};
export const MOVE_LABELS: Record<MoveKind, string> = {
  move: "Moved between your own places",
  payout: "A payout arrived",
  owner_in: "The owner put money in",
  owner_out: "The owner took money out",
  tax: "VAT paid or given back",
};
const PLACES: Record<string, string> = {
  bank: "Bank",
  safe: "Cash in the shop",
  card: "Company card",
  stripe: "Stripe",
  nomod: "Nomod",
  tabby: "Tabby",
  tamara: "Tamara",
  paypal: "PayPal",
  "card machine": "Card machine",
  shopify: "Shopify Payments",
  noon: "noon",
  udora: "Udora",
};
export const placeText = (p: string | null) => (p ? (PLACES[p.toLowerCase()] ?? p.charAt(0).toUpperCase() + p.slice(1)) : "");
export const OWE: Record<OweKey, { label: string; why: string }> = {
  suppliers: { label: "Suppliers", why: "Bills you have not paid yet." },
  unbilled: { label: "Received, no bill yet", why: "Goods that are here. The bill is still to come." },
  staff: { label: "Your team", why: "Costs they paid with their own money." },
  card: { label: "Company card", why: "What you bought with the card and have not paid off." },
  tax: { label: "VAT", why: "VAT on what you sold, less VAT on what you bought." },
  loans: { label: "Loans", why: "What is left to pay back." },
  paidAhead: { label: "Orders paid, not delivered", why: "This becomes income when the order is delivered." },
  giftCards: { label: "Gift cards not used", why: "You owe the holder goods for this." },
  storeCredit: { label: "Store credit not used", why: "Customers can still shop with it." },
};
export const TYPE_LABELS: Record<AccountType, { label: string; why: string }> = {
  asset: { label: "What you have", why: "Assets: money, stock and what others owe you." },
  liability: { label: "What you owe", why: "Liabilities: suppliers, VAT, loans and customers who paid ahead." },
  equity: { label: "What is the owner's", why: "Equity: what the owner put in and earlier profit." },
  income: { label: "Income", why: "What you sold, less discounts and returns." },
  cost: { label: "Costs", why: "What running the shop cost." },
};
export const JOURNALS: Record<string, string> = { sales: "Sales", purchases: "Purchases", bank: "Bank", cash: "Cash", cards: "Cards and online", general: "General" };
export const OPENING: Record<string, { label: string; why: string }> = {
  bank: { label: "Money in the bank", why: "The balance on your bank statement at the start of that day." },
  tills: { label: "Cash in the tills", why: "What was counted before the first sale of that day." },
  safe: { label: "Other cash in the shop", why: "In a safe or a drawer." },
  card: { label: "Still to pay on the company card", why: "Leave it at 0 if you have no company card." },
  tax: { label: "VAT you still have to pay", why: "For the time before that day. Type a minus if you get money back." },
  staff: { label: "Money you owe your team", why: "Costs they paid for you and did not get back." },
  loans: { label: "Loans", why: "What was left to pay back on that day." },
  capital: { label: "Money the owner put in", why: "Since the shop began. If you do not know it, leave 0." },
  onTheWay: { label: "Card payments and delivery apps", why: "Sold, and the money had not arrived yet." },
  riderCash: { label: "Cash with riders", why: "" },
  owedToYou: { label: "Customers owe you", why: "" },
  stock: { label: "Stock", why: "" },
  suppliers: { label: "You owe suppliers", why: "" },
  unbilled: { label: "Received, no bill yet", why: "" },
  prepaidSales: { label: "Orders paid, not delivered", why: "" },
  giftCards: { label: "Gift cards not used", why: "" },
  storeCredit: { label: "Store credit not used", why: "" },
};

// ---- small helpers ----

export const monthText = (m: string) => new Date(`${m.slice(0, 7)}-15T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
export const lastOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};
export const monthsBack = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const at = y * 12 + (m - 1) - n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
};
export type PeriodKey = "month" | "last" | "quarter" | "year" | "own";
// Days of the shop, like the server counts them.
export function periodOf(key: Exclude<PeriodKey, "own">, today: string): DateRange {
  const month = today.slice(0, 7);
  if (key === "month") return { from: `${month}-01`, to: today };
  if (key === "last") return { from: `${monthsBack(month, 1)}-01`, to: lastOf(monthsBack(month, 1)) };
  if (key === "quarter") return { from: `${monthsBack(month, 2)}-01`, to: today };
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}
// Lines pasted from a spreadsheet: a name, then an amount.
export function pastedAmounts(text: string): { rows: { name: string; amount: number }[]; bad: string[] } {
  const rows: { name: string; amount: number }[] = [];
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.trim().match(/^(.*?)[\s,;]+(-?[\d][\d,]*(?:\.\d+)?)\s*[A-Za-z]*$/);
    const amount = m ? Number(m[2].replace(/,/g, "")) : NaN;
    const name = m?.[1].replace(/^"|"$|[,;\t]+$/g, "").trim();
    if (name && Number.isFinite(amount)) rows.push({ name, amount });
    else bad.push(line.trim());
  }
  return { rows, bad };
}
