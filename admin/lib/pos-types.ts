// What the till talks about with the server (backend/src/pos). Mirrored by hand.
export const POS_METHODS = ["cash", "card_terminal", "bank_transfer", "other"] as const;
export type PosMethod = (typeof POS_METHODS)[number];

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card_terminal: "Card machine",
  bank_transfer: "Bank transfer",
  other: "Other",
  split: "Split payment",
};

export interface PosSettings {
  mode: "counter" | "restaurant";
  cashierMaxDiscountPercent: number;
  cashierCustomItems: boolean;
  cashierRefunds: boolean;
  receiptFooter: string | null;
}

export interface PosStart {
  mode: "counter" | "restaurant";
  currency: string;
  taxInclusive: boolean;
  shopName: string;
  outlets: { id: number; name: string }[];
  can: { discountMaxPercent: number | null; customItems: boolean; refund: boolean; settings: boolean; tills: boolean; dayReport: boolean };
}

export interface PosVariant {
  id: number;
  label: string;
  sku: string | null;
  barcode: string | null;
  price: string;
  wasPrice: string | null;
  stock: number | null;
}
export interface PosProduct {
  id: number;
  name: string;
  image: string | null;
  sku: string | null;
  barcode: string | null;
  categories: number[];
  price: string | null;
  wasPrice: string | null;
  // Only for a product that is counted and may not go below zero.
  stock: number | null;
  variants: PosVariant[];
}
export interface PosCatalogue {
  outletId: number;
  products: PosProduct[];
  categories: { id: number; name: string }[];
  tooMany: boolean;
}

export interface PosPerson {
  id: number;
  name: string;
  phone: string;
}
export interface PosLine {
  key: string;
  productId: number;
  variantId: number | null;
  custom: boolean;
  name: string;
  variantLabel: string | null;
  quantity: number;
  unitPrice: string;
  wasPrice: string | null;
  lineTotal: string;
  note: string | null;
}
export interface PosPayment {
  key: string;
  method: string;
  amount: string;
  tendered: string | null;
  change: string | null;
  reference: string | null;
  by: string | null;
  at: string;
}
export interface PosTab {
  key: string;
  outletId: number;
  status: "open" | "closing" | "paid" | "cancelled";
  label: string | null;
  version: number;
  currency: string;
  customer: PosPerson | null;
  staff: string | null;
  createdAt: string;
  updatedAt: string;
  lines: PosLine[];
  subtotal: string;
  discount: { kind: "percent" | "fixed" | "code"; amount: string; value: string | null; code: string | null; reason: string | null; problem: string | null } | null;
  tax: string;
  taxInclusive: boolean;
  total: string;
  paid: string;
  due: string;
  payments: PosPayment[];
  order: { id: number; number: number } | null;
}

// One thing somebody did on the till. The server applies each key once.
export interface PosStep {
  key: string;
  type: "add" | "change" | "note" | "label" | "customer" | "discount";
  line?: string;
  productId?: number;
  variantId?: number;
  quantity?: number;
  by?: number;
  customName?: string;
  customPrice?: number;
  text?: string;
  customerId?: number;
  customerName?: string;
  customerPhone?: string;
  discountKind?: "percent" | "fixed" | "code";
  discountValue?: number;
  discountCode?: string;
}

export interface PosSaleRow {
  key: string;
  orderId: number;
  number: number;
  total: string;
  refunded: string;
  currency: string;
  customerName: string;
  method: string | null;
  staff: string | null;
  at: string;
}
export interface PosSale {
  key: string;
  orderId: number;
  number: number;
  at: string;
  timezone: string;
  staff: string | null;
  customer: PosPerson | null;
  shop: { name: string; trn: string | null; outlet: string; phone: string | null; footer: string | null };
  currency: string;
  taxInclusive: boolean;
  lines: { id: number; name: string; variantLabel: string | null; quantity: number; returned: number; unitPrice: string; note: string | null }[];
  subtotal: string;
  discount: { amount: string; code: string | null } | null;
  tax: string;
  taxes: { rate: number; taxable: string; tax: string }[];
  total: string;
  payments: PosPayment[];
  refunds: { method: string; amount: string; by: string | null; at: string }[];
  canRefund: boolean;
}

export interface PosTill {
  id: number;
  name: string;
  active: boolean;
  lastCash: string | null;
  shift: { id: number; openedAt: string; by: string | null } | null;
}
export interface PosMethodLine {
  method: PosMethod;
  taken: string;
  refunded: string;
  expected: string;
  counted: string | null;
  difference: string | null;
}
interface PosTotals {
  sales: { count: number; total: string };
  discounts: string;
  tax: string;
  refunds: { count: number; total: string };
  staff: { name: string | null; taken: string }[];
}
export interface PosShiftReport extends PosTotals {
  id: number;
  outletId: number;
  till: string;
  shop: string;
  outlet: string;
  timezone: string;
  currency: string;
  openedAt: string;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  note: string | null;
  openingCash: string;
  moves: { direction: "in" | "out"; amount: string; reason: string; by: string | null; at: string }[];
  // A cashier sees no sums until the drawer is counted.
  hidden: boolean;
  methods: PosMethodLine[];
}
export interface PosDaySum extends PosTotals {
  currency: string;
  methods: PosMethodLine[];
  openingCash: string;
  cashIn: string;
  cashOut: string;
}
export interface PosDay {
  date: string;
  timezone: string;
  sums: PosDaySum[];
  shifts: { id: number; till: string; currency: string; openedAt: string; openedBy: string | null; closedAt: string | null; closedBy: string | null; expected: string; counted: string | null; difference: string | null }[];
}
