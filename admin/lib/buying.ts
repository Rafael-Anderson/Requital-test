import { apiFetch, apiFetchRaw } from "./api";
import { currencyDecimals, formatMoney } from "./money";
import { isApp } from "./native";
import { saveFile } from "./save-file";
import type { PurchaseOrderDetail, PurchaseOrderInput, PurchaseOrderLine } from "./types";

// The fuller buying (flag buying_plus): ask for a price, order, receive, bill, pay.
// Mirrors backend/src/buying. Every figure comes from the server; what this file works out
// is only shown while a form is open.

export interface BuyingUnit {
  id: number;
  name: string;
  factor: number;
}
export interface BuyingItem {
  id: number;
  name: string;
  unit: string;
  product: boolean;
  units: BuyingUnit[];
}
export type BillPolicy = "ordered" | "received";
export interface BuyingNote {
  id: number;
  kind: "warn" | "block";
  text: string;
  supplierId: number | null;
  ingredientId: number | null;
  about: string;
}
export interface SupplierChoice {
  supplierId: number;
  supplierName: string;
  position: number | null;
  cost: number | string | null;
  currency: string | null;
  unitName: string | null;
  unitFactor: number;
  minOrderQty: number | null;
  sellsFrom: number;
  leadTimeDays: number | null;
}
export interface BuyingItemDetail extends Omit<BuyingItem, "product"> {
  billPolicy: BillPolicy | null;
  suppliers: SupplierChoice[];
  notes: BuyingNote[];
}
export interface BuyingSettings {
  approvalLimit: number | null;
  approvalCurrency: string | null;
  overReceivePercent: number | null;
  billPolicy: BillPolicy;
  priceTolerancePercent: number;
}
export interface SupplierPrice {
  id: number;
  supplierId: number;
  ingredientId: number;
  itemName: string;
  stockUnit: string;
  unitName: string | null;
  unitFactor: number;
  minQuantity: number;
  price: string;
  discountPercent: string;
  currency: string;
  leadTimeDays: number | null;
  validFrom: string | null;
  validTo: string | null;
  supplierSku: string | null;
}
export interface SupplierPriceInput {
  ingredientId: number;
  unitId?: number | null;
  minQuantity: number;
  price: number;
  discountPercent?: number;
  currency?: string;
  leadTimeDays?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  supplierSku?: string | null;
}
export interface SupplierPaperDetail {
  taxNumber: string | null;
  countryCode: string | null;
  address: string | null;
  paymentDays: number | null;
  // Only for the people who pay.
  bankName?: string | null;
  accountName?: string | null;
  iban?: string | null;
  swift?: string | null;
}
export interface BuyingSupplier {
  detail: SupplierPaperDetail;
  prices: SupplierPrice[];
  notes: BuyingNote[];
}
export interface SupplierScore {
  orders: number;
  delivery: { due: number; onTime: number };
  short: { finished: number; short: number };
  prices: {
    items: number;
    up: number;
    down: number;
    changes: { name: string; currency: string; from: string; to: string; percent: number | null }[];
  };
  complaints: { total: number; open: number };
}
export interface QuantityLine {
  ingredientId: number;
  unitId?: number;
  quantity: number;
}

export type RequestStatus = "draft" | "sent" | "ordered" | "cancelled";
export interface PriceRequestRow {
  id: number;
  number: string;
  status: RequestStatus;
  outletId: number;
  answerBy: string | null;
  createdAt: string;
  items: number;
  asked: number;
  answered: number;
  suppliers: string | null;
}
export interface PriceAnswer {
  supplierId: number;
  supplierName: string;
  email: string | null;
  usualCurrency: string | null;
  status: "asked" | "answered" | "declined" | "chosen" | "closed";
  sentHow: "email" | "print" | null;
  sentAt: string | null;
  answeredAt: string | null;
  currency: string | null;
  leadTimeDays: number | null;
  freight: string | null;
  note: string | null;
  prices: { lineId: number; price: string; discountPercent: string; total: string }[];
  complete: boolean;
  total: string | null;
}
export interface PriceRequest {
  id: number;
  number: string;
  status: RequestStatus;
  outletId: number;
  answerBy: string | null;
  late: boolean;
  note: string | null;
  createdAt: string;
  lines: {
    id: number;
    ingredientId: number | null;
    description: string;
    unitName: string | null;
    unitFactor: number;
    stockUnit: string | null;
    quantity: number;
  }[];
  answers: PriceAnswer[];
  best: { lineId: number; supplierId: number | null }[];
  orders: { id: number; poNumber: string; supplierId: number; status: string }[];
}
export interface PriceRequestInput {
  outletId?: number;
  answerBy?: string | null;
  note?: string | null;
  supplierIds: number[];
  lines: QuantityLine[];
}
export interface AnswerInput {
  declined: boolean;
  currency?: string;
  leadTimeDays?: number | null;
  freight?: number | null;
  note?: string | null;
  prices: { lineId: number; price: number; discountPercent?: number }[];
}
export interface SendPaper {
  how: "email" | "print";
  email?: string;
  message?: string;
}

export type StepState = "done" | "now" | "later" | "skipped" | "problem";
export type StepKey = "ask" | "order" | "receive" | "bill" | "pay";
export interface Step {
  key: StepKey;
  state: StepState;
  text: string;
}
export type BillState = "draft" | "void" | "pay" | "wait" | "look" | "paid" | "credit";
export interface BillProblem {
  code: string;
  result: "wait" | "look";
  line: string;
  text: string;
}
export interface BillRow {
  id: number;
  number: string;
  supplierNumber: string | null;
  supplierId: number;
  supplierName: string | null;
  outletId: number | null;
  kind: "bill" | "credit";
  status: "draft" | "confirmed" | "void";
  billDate: string;
  dueDate: string | null;
  currency: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  settled: string;
  left: string;
  state: BillState;
  needsLook: boolean;
  problems: BillProblem[];
}
export type TaxKind = "standard" | "zero" | "exempt" | "reverse" | "none";
export interface BillLine {
  id: number;
  poId: number | null;
  poNumber: string | null;
  poLineId: number | null;
  ingredientId: number | null;
  category: string | null;
  description: string;
  quantity: string;
  unitName: string | null;
  stockUnit: string | null;
  stockQuantity: number | null;
  unitPrice: string;
  lineTotal: string;
  taxKind: TaxKind;
  taxRate: string;
  taxAmount: string;
  // In stock units.
  check?: { ordered: number; received: number; billed: number; orderPrice: string };
}
export interface BillDetail extends BillRow {
  note: string | null;
  createdBy: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  looked: { by: string | null; at: string; note: string | null } | null;
  voidReason: string | null;
  lines: BillLine[];
  files: { id: number; name: string; isPdf: boolean; createdAt: string }[];
  payments: { id: number; number: string; method: string; direction: "out" | "in"; paidOn: string; reference: string | null; amount: string }[];
  mayPay: boolean;
}
export interface OpenLine {
  poId: number;
  poNumber: string;
  outletId: number;
  poLineId: number;
  ingredientId: number | null;
  description: string;
  supplierSku: string | null;
  currency: string;
  unitName: string | null;
  unitFactor: number;
  stockUnit: string | null;
  ordered: number;
  received: number;
  billed: number;
  toBill: number;
  quantity: string;
  unitPrice: string;
  taxRate: string | null;
}
export interface BillInput {
  supplierId: number;
  outletId?: number | null;
  kind: "bill" | "credit";
  supplierNumber?: string | null;
  billDate: string;
  dueDate?: string | null;
  currency: string;
  note?: string | null;
  taxTotal?: number;
  lines: {
    poLineId?: number;
    ingredientId?: number;
    category?: string;
    description: string;
    quantity: number;
    unitPrice: number;
    taxKind: TaxKind;
    taxRate: number;
  }[];
  fileIds?: number[];
  sameNumberIsFine?: boolean;
}
export interface ReadBill {
  file: { id: number; name: string; isPdf: boolean };
  read: boolean;
  message: string | null;
  supplier: { id: number; name: string } | null;
  supplierNameOnPaper: string | null;
  supplierNumber: string | null;
  billDate: string | null;
  currency: string | null;
  total: number | null;
  tax: number | null;
  sameNumber: { id: number; number: string } | null;
  lines: { description: string; quantity: number | null; unitPrice: number | null; order: OpenLine | null }[];
}
export type PayMethod = "bank" | "cash" | "card" | "credit";
export interface SupplierPayment {
  id: number;
  number: string;
  supplierId: number;
  supplierName: string;
  direction: "out" | "in";
  method: PayMethod;
  creditNumber: string | null;
  paidOn: string;
  amount: string;
  currency: string;
  reference: string | null;
  note: string | null;
  by: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  parts: { billId: number; billNumber: string; supplierNumber: string | null; amount: string }[];
}
export interface PaymentInput {
  clientKey: string;
  paidOn: string;
  method: PayMethod;
  creditBillId?: number;
  reference?: string;
  note?: string;
  parts: { billId: number; amount: number }[];
  anyway?: boolean;
}
export interface PurchaseLine extends PurchaseOrderLine {
  unitName: string | null;
  unitFactor: number | null;
  unitQuantity: number | null;
  unitPrice: string | null;
  discountPercent: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  agreementLineId?: number | null;
  quantityBilled: number;
  sharedCost: string | null;
  fullUnitCost: string | null;
}
export interface PurchaseReceiptLine {
  id: number;
  poLineId: number;
  quantity: number;
  unitCost: string;
  lineTotal: string;
  overQuantity?: number | null;
  reversesLineId?: number | null;
}
export interface PurchaseCost {
  id: number;
  kind: "freight" | "customs" | "other";
  label: string | null;
  amount: string;
  currency: string;
  splitBy: "value" | "quantity";
  createdAt: string;
  voidedAt: string | null;
}
export interface Purchase extends Omit<PurchaseOrderDetail, "lines" | "receipts"> {
  taxTotal: string | null;
  emailedAt: string | null;
  closedShortAt: string | null;
  closedShortNote: string | null;
  lines: PurchaseLine[];
  receipts: (Omit<PurchaseOrderDetail["receipts"][number], "lines"> & { reversesReceiptId?: number | null; lines: PurchaseReceiptLine[] })[];
  costs: PurchaseCost[];
  bills: BillRow[];
  complaints: { id: number; text: string; status: string; createdAt: string; hasPhoto: boolean }[];
  request: { id: number; number: string } | null;
  approvalState: {
    needed: boolean;
    state: "needed" | "approved" | "refused" | null;
    askedBy: string | null;
    by: string | null;
    at: string | null;
    note: string | null;
    mayDecide: boolean;
  };
  overReceivePercent: number | null;
  // What somebody wrote about the supplier or an item. `notes` is the order's own note.
  warnings: BuyingNote[];
  steps: Step[];
}
export interface Agreement {
  id: number;
  number: string;
  title: string | null;
  supplierId: number;
  supplierName: string;
  currency: string;
  startsOn: string;
  endsOn: string;
  note: string | null;
  state: "running" | "later" | "over" | "ended";
  lines: {
    id: number;
    ingredientId: number | null;
    description: string;
    unitName: string | null;
    unitFactor: number;
    stockUnit: string | null;
    quantity: number;
    price: string;
    agreed: number;
    used: number;
    left: number;
  }[];
}
export interface OrderTemplate {
  id: number;
  name: string;
  note: string | null;
  supplierId: number;
  supplierName: string;
  lines: { id: number; ingredientId: number; name: string; unitName: string | null; unitFactor: number; stockUnit: string; quantity: number }[];
}
export interface Suggestion {
  ingredientId: number;
  name: string;
  unit: string;
  sold: number;
  days: number;
  cover: number;
  stock: number;
  onOrder: number;
  quantity: number;
  suppliers: (SupplierChoice & { units: number })[];
}
export interface Suggestions {
  outletId: number;
  from: string;
  to: string;
  days: number;
  cover: number;
  items: Suggestion[];
}
export interface Complaint {
  id: number;
  supplierId: number;
  supplierName: string;
  poId: number | null;
  poNumber: string | null;
  text: string;
  status: "open" | "solved";
  result: string | null;
  createdAt: string;
  solvedAt: string | null;
  hasPhoto: boolean;
  byName: string | null;
}
export interface BuyingOverview {
  today: string;
  toApprove: number;
  drafts: number;
  late: number;
  coming: number;
  requests: { open: number; answered: number };
  receivedNotBilled: number;
  billDrafts: number;
  needsLook: number;
  needsLookMore: boolean;
  owed: { currency: string; open: string; credit: string; bills: number; overdue: string; overdueCount: number; week: string; weekCount: number }[];
}

// ---- calls ----

const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const query = (params: Record<string, string | number | null | undefined>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") qs.set(k, String(v));
  const text = qs.toString();
  return text ? `?${text}` : "";
};
const form = (parts: Record<string, string | number | File | null | undefined>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(parts)) if (v !== null && v !== undefined) f.append(k, v instanceof File ? v : String(v));
  return f;
};

export const buying = {
  overview: (outletId?: number | null) => apiFetch<BuyingOverview>(`/buying/overview${query({ outletId })}`),
  settings: () => apiFetch<BuyingSettings>("/buying/settings"),
  saveSettings: (d: Partial<Omit<BuyingSettings, "approvalCurrency">>) => apiFetch<BuyingSettings>("/buying/settings", send("PATCH", d)),

  items: () => apiFetch<BuyingItem[]>("/buying/items"),
  item: (id: number) => apiFetch<BuyingItemDetail>(`/buying/items/${id}`),
  addUnit: (id: number, d: { name: string; factor: number }) => apiFetch<BuyingItemDetail>(`/buying/items/${id}/units`, send("POST", d)),
  removeUnit: (id: number, unitId: number) => apiFetch<BuyingItemDetail>(`/buying/items/${id}/units/${unitId}`, send("DELETE")),
  itemPolicy: (id: number, billPolicy: BillPolicy | null) => apiFetch<BuyingItemDetail>(`/buying/items/${id}/bill-policy`, send("PUT", { billPolicy })),
  itemSuppliers: (id: number, supplierIds: number[]) => apiFetch<BuyingItemDetail>(`/buying/items/${id}/suppliers`, send("PUT", { supplierIds })),

  supplier: (id: number) => apiFetch<BuyingSupplier>(`/buying/suppliers/${id}`),
  saveSupplier: (id: number, d: Partial<SupplierPaperDetail>) => apiFetch<BuyingSupplier>(`/buying/suppliers/${id}`, send("PATCH", d)),
  score: (id: number) => apiFetch<SupplierScore>(`/buying/suppliers/${id}/score`),
  savePrice: (id: number, d: SupplierPriceInput, priceId?: number) =>
    apiFetch<SupplierPrice[]>(`/buying/suppliers/${id}/prices${priceId ? `/${priceId}` : ""}`, send(priceId ? "PUT" : "POST", d)),
  removePrice: (id: number, priceId: number) => apiFetch<SupplierPrice[]>(`/buying/suppliers/${id}/prices/${priceId}`, send("DELETE")),
  exportPrices: async (id: number) => saveFile(await (await apiFetchRaw(`/buying/suppliers/${id}/prices.csv`)).blob(), "supplier-prices.csv"),
  importPrices: (id: number, file: File, save: boolean) =>
    apiFetch<{ rows: number; problems: { row: number; text: string }[]; saved: boolean }>(`/buying/suppliers/${id}/prices/import${save ? "?save=1" : ""}`, {
      method: "POST",
      body: form({ file }),
    }),

  notes: (supplierId: number | null, items: number[] = []) => apiFetch<BuyingNote[]>(`/buying/notes${query({ supplierId, items: items.join(",") })}`),
  addNote: (d: { supplierId?: number; ingredientId?: number; kind: "warn" | "block"; text: string }) => apiFetch<BuyingNote[]>("/buying/notes", send("POST", d)),
  removeNote: (id: number) => apiFetch<{ ok: boolean }>(`/buying/notes/${id}`, send("DELETE")),

  requests: (p: { outletId?: number | null; supplierId?: number } = {}) => apiFetch<{ requests: PriceRequestRow[] }>(`/buying/requests${query(p)}`),
  request: (id: number) => apiFetch<PriceRequest>(`/buying/requests/${id}`),
  saveRequest: (d: PriceRequestInput, id?: number) => apiFetch<PriceRequest>(`/buying/requests${id ? `/${id}` : ""}`, send(id ? "PUT" : "POST", d)),
  cancelRequest: (id: number) => apiFetch<PriceRequest>(`/buying/requests/${id}/cancel`, send("POST")),
  sendRequest: (id: number, supplierId: number, d: SendPaper) => apiFetch<PriceRequest>(`/buying/requests/${id}/suppliers/${supplierId}/send`, send("POST", d)),
  answer: (id: number, supplierId: number, d: AnswerInput) => apiFetch<PriceRequest>(`/buying/requests/${id}/suppliers/${supplierId}/answer`, send("PUT", d)),
  choose: (id: number, d: { choices: { lineId: number; supplierId: number }[]; closeOthers: boolean; keepPrices?: boolean }) =>
    apiFetch<PriceRequest>(`/buying/requests/${id}/choose`, send("POST", d)),

  createOrder: (d: Omit<PurchaseOrderInput, "lines"> & { lines: OrderLineInput[] }) => apiFetch<PurchaseOrderDetail>("/purchase-orders", send("POST", d)),
  replaceLines: (id: number, lines: OrderLineInput[]) => apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}/lines`, send("PUT", { lines })),
  order: (id: number) => apiFetch<Purchase>(`/buying/orders/${id}`),
  askApproval: (id: number, note?: string) => apiFetch<Purchase>(`/buying/orders/${id}/ask-approval`, send("POST", { note })),
  decide: (id: number, yes: boolean, note?: string) => apiFetch<Purchase>(`/buying/orders/${id}/${yes ? "approve" : "refuse"}`, send("POST", { note })),
  sendOrder: (id: number, d: SendPaper) => apiFetch<Purchase>(`/buying/orders/${id}/send`, send("POST", d)),
  closeShort: (id: number, reason: string) => apiFetch<Purchase>(`/buying/orders/${id}/close-short`, send("POST", { reason })),
  reverse: (id: number, receiptId: number, d: { reason: string; clientKey: string; lines?: { lineId: number; quantity: number }[] }) =>
    apiFetch<Purchase>(`/buying/orders/${id}/receipts/${receiptId}/reverse`, send("POST", d)),
  addCost: (id: number, d: { kind: string; label?: string; amount: number; splitBy: "value" | "quantity" }) =>
    apiFetch<Purchase>(`/buying/orders/${id}/costs`, send("POST", d)),
  removeCost: (id: number, costId: number) => apiFetch<Purchase>(`/buying/orders/${id}/costs/${costId}`, send("DELETE")),

  agreements: (supplierId?: number) => apiFetch<Agreement[]>(`/buying/agreements${query({ supplierId })}`),
  createAgreement: (d: { supplierId: number; title?: string | null; currency?: string; startsOn: string; endsOn: string; note?: string | null; lines: (QuantityLine & { price: number })[] }) =>
    apiFetch<Agreement>("/buying/agreements", send("POST", d)),
  endAgreement: (id: number) => apiFetch<Agreement>(`/buying/agreements/${id}/end`, send("POST")),
  orderAgreement: (id: number, d: { outletId?: number; lines: { lineId: number; quantity: number }[] }) =>
    apiFetch<{ id: number }>(`/buying/agreements/${id}/order`, send("POST", d)),
  templates: () => apiFetch<OrderTemplate[]>("/buying/templates"),
  saveTemplate: (d: { supplierId: number; name: string; note?: string | null; lines: QuantityLine[] }, id?: number) =>
    apiFetch<OrderTemplate>(`/buying/templates${id ? `/${id}` : ""}`, send(id ? "PUT" : "POST", d)),
  removeTemplate: (id: number) => apiFetch<unknown>(`/buying/templates/${id}`, send("DELETE")),
  orderTemplate: (id: number, outletId?: number) => apiFetch<{ id: number }>(`/buying/templates/${id}/order`, send("POST", { outletId })),

  suggest: (p: { outletId?: number | null; from: string; to: string; cover: number }) => apiFetch<Suggestions>(`/buying/suggestions${query(p)}`),
  orderSuggested: (d: { outletId?: number; lines: { ingredientId: number; supplierId: number; quantity: number }[] }) =>
    apiFetch<{ orders: number[] }>("/buying/suggestions/orders", send("POST", d)),

  complaints: (supplierId?: number) => apiFetch<{ complaints: Complaint[] }>(`/buying/complaints${query({ supplierId })}`),
  complain: (d: { supplierId: number; poId?: number; text: string; photo?: File | null }) =>
    apiFetch<{ complaints: Complaint[] }>("/buying/complaints", { method: "POST", body: form(d) }),
  solve: (id: number, reason: string) => apiFetch<{ complaints: Complaint[] }>(`/buying/complaints/${id}/solve`, send("POST", { reason })),

  bills: (p: { show?: string; supplierId?: number; outletId?: number | null; q?: string; page?: number }) => apiFetch<{ bills: BillRow[]; more: boolean }>(`/buying/bills${query(p)}`),
  bill: (id: number) => apiFetch<BillDetail>(`/buying/bills/${id}`),
  toBill: (supplierId: number, poId?: number | null) => apiFetch<OpenLine[]>(`/buying/bills/to-bill${query({ supplierId, poId })}`),
  readBill: (file: File, supplierId?: number | null) => apiFetch<ReadBill>(`/buying/bills/read${query({ supplierId })}`, { method: "POST", body: form({ file }) }),
  saveBill: (d: BillInput, id?: number) => apiFetch<BillDetail>(`/buying/bills${id ? `/${id}` : ""}`, send(id ? "PUT" : "POST", d)),
  confirmBill: (id: number, sameNumberIsFine?: boolean) => apiFetch<BillDetail>(`/buying/bills/${id}/confirm`, send("POST", { sameNumberIsFine })),
  voidBill: (id: number, reason: string) => apiFetch<BillDetail>(`/buying/bills/${id}/void`, send("POST", { reason })),
  looked: (id: number, note?: string) => apiFetch<BillDetail>(`/buying/bills/${id}/looked`, send("POST", { note })),

  payments: (p: { supplierId?: number; page?: number } = {}) => apiFetch<{ payments: SupplierPayment[]; more: boolean }>(`/buying/payments${query(p)}`),
  pay: (d: PaymentInput) => apiFetch<{ payments: SupplierPayment[] }>("/buying/payments", send("POST", d)),
  voidPayment: (id: number, reason: string) => apiFetch<unknown>(`/buying/payments/${id}/void`, send("POST", { reason })),
  bankList: async (bills: number[]) => saveFile(await (await apiFetchRaw(`/buying/payments/bank-list.csv${query({ bills: bills.join(",") })}`)).blob(), "supplier-payments.csv"),
};

export interface OrderLineInput {
  ingredientId: number;
  unitId?: number;
  quantity: number;
  unitPrice?: number;
  discountPercent?: number;
  taxRate?: number;
  agreementLineId?: number;
}

export const paperUrl = {
  order: (id: number) => `/buying/orders/${id}/pdf`,
  request: (id: number, supplierId: number) => `/buying/requests/${id}/suppliers/${supplierId}/pdf`,
  bill: (fileId: number) => `/buying/bill-files/${fileId}`,
  complaint: (id: number) => `/buying/complaints/${id}/photo`,
};

// These files need the sign-in, so they are fetched and shown from memory.
export async function privateFile(path: string): Promise<string> {
  return URL.createObjectURL(await (await apiFetchRaw(path)).blob());
}

// A new tab in a browser (opened before the wait, or it counts as a pop-up), the share
// sheet in the phone app.
export async function openPaper(path: string, filename: string) {
  if (isApp()) return saveFile(await (await apiFetchRaw(path)).blob(), filename);
  const tab = window.open("", "_blank");
  try {
    const url = await privateFile(path);
    if (tab) tab.location.href = url;
    else await saveFile(await (await fetch(url)).blob(), filename);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

// ---- words ----

export const EXPENSE_LABELS: Record<string, string> = {
  rent: "Rent",
  wages: "Wages",
  utilities: "Electricity and water",
  phone: "Phone and internet",
  fuel: "Fuel",
  marketing: "Marketing",
  software: "Software",
  licence: "Licences and permits",
  insurance: "Insurance",
  repairs: "Repairs",
  packaging: "Packaging",
  delivery: "Delivery",
  freight: "Freight",
  customs: "Customs",
  other: "Something else",
};
export const COST_LABELS: Record<PurchaseCost["kind"], string> = { freight: "Freight", customs: "Customs", other: "Other cost" };
export const METHOD_LABELS: Record<PayMethod, string> = { bank: "Bank transfer", cash: "Cash", card: "Card", credit: "Credit note" };
export const REQUEST_LABELS: Record<RequestStatus, string> = { draft: "Not sent", sent: "Waiting for prices", ordered: "Ordered", cancelled: "Cancelled" };

// The usual rate of each country, for the tax list on a bill. A rate on the order wins.
const STANDARD_RATE: Record<string, number> = { AE: 5, SA: 15, BH: 10, OM: 5 };
export const standardRate = (country: string | null | undefined) => STANDARD_RATE[country ?? ""] ?? null;

export function taxText(kind: TaxKind, rate: number | string): string {
  if (kind === "standard") return `${Number(rate)}%`;
  if (kind === "zero") return "Zero-rated";
  if (kind === "exempt") return "Exempt";
  if (kind === "reverse") return `Reverse charge ${Number(rate)}%`;
  return "No tax";
}

// A price for one unit can have four decimals; two of them are shown only when they matter.
export function rateText(amount: number | string, currency: string): string {
  const n = Number(amount);
  const two = currencyDecimals(currency);
  const text = n.toLocaleString("en-US", { minimumFractionDigits: two, maximumFractionDigits: 4 });
  return `${text} ${currency}`;
}

export const countText = (n: number | string) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 4 });

// "3 × Box (90 stem)", or "12 stem".
export function quantityText(quantity: number | string, unitName: string | null, factor: number | null, stockUnit?: string | null): string {
  const n = Number(quantity);
  if (!unitName || !factor || factor === 1) return `${countText(n)}${stockUnit ? ` ${stockUnit}` : ""}`;
  return `${countText(n)} × ${unitName} (${countText(n * factor)}${stockUnit ? ` ${stockUnit}` : ""})`;
}

// "Box of 25 stem", without saying the number twice for a "Box of 25".
export const unitText = (name: string, factor: number, stockUnit = "") => (new RegExp(`\\b${factor}\\b`).test(name) ? name : `${name} of ${countText(factor)}${stockUnit ? ` ${stockUnit}` : ""}`);

export const plural = (n: number, one: string, many = `${one}s`) => `${countText(n)} ${n === 1 ? one : many}`;

export function dayText(day: string | null | undefined): string {
  if (!day) return "";
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ /g, "\u00a0");
}

export const localDay = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
export function plusDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `k-${Date.now()}-${Math.round(Math.random() * 1e9)}`).slice(0, 64);

// How the suggested number was made, in one line a person can check on paper.
export function suggestionText(s: Suggestion): string {
  const need = Math.ceil((s.sold * s.cover) / s.days - 1e-9);
  return `Sold ${countText(s.sold)} in ${plural(s.days, "day")}, so ${countText(need)} for ${plural(s.cover, "day")}. Less ${countText(Math.max(0, s.stock))} in stock${s.onOrder ? ` and ${countText(s.onOrder)} on order` : ""}.`;
}

// ---- figures while a form is open; the server works out and stores its own ----

export function pickListPrice(prices: SupplierPrice[], p: { ingredientId: number; stockQuantity: number; unitFactor: number; day: string; currency?: string | null }) {
  const ok = prices.filter(
    (r) =>
      r.ingredientId === p.ingredientId &&
      (!p.currency || r.currency === p.currency) &&
      (!r.validFrom || r.validFrom <= p.day) &&
      (!r.validTo || r.validTo >= p.day) &&
      r.minQuantity * r.unitFactor <= p.stockQuantity,
  );
  const same = (r: SupplierPrice) => (r.unitFactor === p.unitFactor ? 0 : 1);
  const each = (r: SupplierPrice) => (Number(r.price) * (1 - Number(r.discountPercent) / 100)) / r.unitFactor;
  return ok.sort((a, b) => same(a) - same(b) || b.minQuantity * b.unitFactor - a.minQuantity * a.unitFactor || each(a) - each(b) || b.id - a.id)[0] ?? null;
}

const toMinor = (n: number, currency: string) => Math.round(n * 10 ** currencyDecimals(currency) + Math.sign(n) * 1e-7);
export const lineAmount = (quantity: number, price: number, discount: number, currency: string) =>
  toMinor(quantity * price * (1 - discount / 100), currency) / 10 ** currencyDecimals(currency);
export const taxAmount = (amount: number, rate: number, currency: string) => toMinor((amount * rate) / 100, currency) / 10 ** currencyDecimals(currency);
export const sumMoney = (amounts: number[], currency: string) => amounts.reduce((s, a) => s + toMinor(a, currency), 0) / 10 ** currencyDecimals(currency);

// ---- what comes next on a purchase ----

export type NextAction =
  | "send"
  | "askApproval"
  | "decide"
  | "waitApproval"
  | "changeLines"
  | "receive"
  | "addBill"
  | "openBill"
  | "pay"
  | null;

export interface Next {
  action: NextAction;
  text: string;
  billId?: number;
}

// The first open step decides the main button. Everything else stays on the page as a
// quieter one.
const billNumber = (b: { number: string; supplierNumber: string | null }) => b.supplierNumber ?? b.number;
export function nextStep(p: Pick<Purchase, "status" | "steps" | "bills" | "approvalState">, manages: boolean): Next {
  if (p.status === "cancelled") return { action: null, text: "This order was cancelled." };
  const step = p.steps.find((s) => s.state === "problem") ?? p.steps.find((s) => s.state === "now");
  const bill = (states: BillState[]) => p.bills.find((b) => b.kind === "bill" && states.includes(b.state));
  switch (step?.key) {
    case "order":
      if (p.approvalState.state === "refused") return { action: "changeLines", text: `Not approved${p.approvalState.by ? ` by ${p.approvalState.by}` : ""}. Change the order, then ask again.` };
      if (p.approvalState.state === "needed")
        return p.approvalState.mayDecide
          ? { action: "decide", text: `${p.approvalState.askedBy ?? "Someone"} asks you to approve this order.` }
          : { action: "waitApproval", text: "Waiting for another admin or manager to approve it." };
      if (p.approvalState.needed && p.approvalState.state !== "approved") return { action: "askApproval", text: "This order is above your shop's limit, so somebody has to approve it first." };
      return { action: "send", text: "Send the order to the supplier." };
    case "receive":
      return { action: "receive", text: p.status === "partially_received" ? "Receive the rest when it arrives." : "Receive the goods when they arrive." };
    case "bill": {
      const look = bill(["look"]);
      if (look) return { action: "openBill", billId: look.id, text: `Bill ${billNumber(look)} does not match the order. Look at it before you pay.` };
      const draft = bill(["draft"]);
      if (draft) return { action: "openBill", billId: draft.id, text: `Bill ${billNumber(draft)} is not confirmed yet.` };
      return { action: "addBill", text: "Add the supplier's bill." };
    }
    case "pay": {
      const open = bill(["pay", "wait"]);
      if (!open) return { action: null, text: "" };
      return manages
        ? { action: "pay", billId: open.id, text: `Bill ${billNumber(open)}: ${formatMoney(open.left, open.currency)} left to pay${open.dueDate ? `, due ${dayText(open.dueDate)}` : ""}.` }
        : { action: null, text: "An admin or a manager records the payment." };
    }
    default:
      return { action: null, text: "Everything is done." };
  }
}

export const costText = (c: Pick<PurchaseCost, "kind" | "label">) => c.label || COST_LABELS[c.kind];
export const currencyDecimalsOf = (currency: string) => currencyDecimals(currency);
export const BILL_SHOW = { open: "To pay", look: "Needs a look", draft: "Not confirmed", done: "Done" };
