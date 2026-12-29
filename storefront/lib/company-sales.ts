// What the backend says about quotes, company invoices and a shopper's company
// (backend/src/company-sales/company-public.service.ts). Amounts are numbers in the row's
// own currency and are only shown here: the server prices every choice again.

export interface QuoteBill {
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  total: number;
  deposit: number;
}

export interface QuoteLine {
  id: string;
  kind: "item" | "section" | "note";
  text: string | null;
  name: string | null;
  variantLabel: string | null;
  photo: string | null;
  quantity: number;
  fullPrice: number | null;
  discountPercent: number | null;
  price: number;
  amount: number;
  optional: boolean;
}

export type QuoteState = "sent" | "seen" | "accepted" | "declined" | "expired" | "cancelled";

export interface QuotePage {
  shop: { name: string; legalName: string | null; trn: string | null; address: string | null; email: string | null; phone: string | null };
  state: QuoteState;
  version: number;
  quote: {
    number: string;
    title: string | null;
    validUntil: string;
    intro: string | null;
    terms: string | null;
    photos: string[];
    currency: string;
    taxInclusive: boolean;
    company: { name: string; legalName: string | null; trn: string | null; address: string | null };
    person: string | null;
    poNumber: string | null;
    lines: QuoteLine[];
    delivery: { type: "delivery" | "pickup"; address: string | null; area: string | null; region: string | null; day: string | null; slot: string | null };
    bill: QuoteBill;
  };
  talk: { id: number; fromShop: boolean; name: string | null; text: string; at: string }[];
  accepted: { name: string; version: number; at: string; extras: string[] } | null;
  pay: { currency: string; orderNumber: number; open: number; card: boolean; deposit: number | null } | null;
}

// A drawn signature: strokes of x, y between 0 and 1000.
export type Strokes = [number, number][][];

export interface CompanyInvoicePage {
  shop: { name: string; legalName: string | null; trn: string | null; address: string | null; email: string | null; phone: string | null };
  company: { name: string; legalName: string | null; trn: string | null; address: string | null };
  person: string | null;
  kind: "invoice" | "deposit" | "credit" | "proforma";
  title: string;
  number: string;
  ofNumber: string | null;
  issuedOn: string;
  dueOn: string | null;
  late: boolean;
  poNumber: string | null;
  note: string | null;
  currency: string;
  lines: { name: string; detail: string | null; quantity: number | null; net: number; taxRate: number | null; tax: number; total: number }[];
  net: number;
  tax: number;
  total: number;
  paid: number;
  credited: number;
  open: number;
  bankDetails: string | null;
  card: boolean;
}

export interface MyCompany {
  id: number;
  name: string;
  seesMoney: boolean;
  today: string;
  card: boolean;
  currency: string;
  owed: { currency: string; amount: number }[];
  quotes: { number: string; title: string | null; state: QuoteState; token: string; validUntil: string; total: number; currency: string }[];
  orders: { number: number; status: string; total: number; currency: string; day: string; poNumber: string | null; trackingToken: string }[];
  invoices: { id: number; kind: CompanyInvoicePage["kind"]; number: string; token: string; issuedOn: string; dueOn: string | null; total: number; open: number; currency: string }[];
}

export type PayStart = { alreadyPaid?: boolean; checkoutUrl?: string };

// After a payment page: true while the card company has not answered yet.
export type Checked<T> = T & { waiting: boolean };
