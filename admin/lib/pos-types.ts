// What the till talks about with the server (backend/src/pos). Mirrored by hand.
export const POS_METHODS = ["cash", "card_terminal", "bank_transfer", "other"] as const;
export type PosMethod = (typeof POS_METHODS)[number];
// Paid with a balance the shop already gave: shown on the report, never counted.
export type PosWay = PosMethod | "gift_card" | "store_credit";
export interface PosWays {
  giftCard: boolean;
  // A code to try, in practice mode only.
  example: string | null;
  storeCredit: string | null;
}
export interface PosGiftCard {
  last4: string;
  balance: string;
  currency: string;
  expiresAt: string | null;
}
export interface PosRefunded {
  amount: string;
  currency: string;
  // What went back to a gift card or store credit by itself.
  also: { method: string; amount: string }[];
}

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card_terminal: "Card machine",
  bank_transfer: "Bank transfer",
  other: "Other",
  gift_card: "Gift card",
  store_credit: "Store credit",
  split: "Split payment",
};

export type PracticeKind = "own" | "restaurant" | "counter";
export interface PracticeState {
  kind: PracticeKind | null;
  since: string | null;
  mayManage: boolean;
}

export interface PosSettings {
  mode: "counter" | "restaurant";
  cashierMaxDiscountPercent: number;
  cashierCustomItems: boolean;
  cashierRefunds: boolean;
  receiptFooter: string | null;
  serviceChargePercent: number;
  waiterPayments: boolean;
  // Orders from outside the till that also show in the kitchen.
  kitchenOrders: "none" | "apps" | "all";
  kitchenLateMinutes: number;
  // What the QR code on a table does.
  guestOrders: "off" | "menu" | "ask" | "direct";
  kioskOn: boolean;
  bookingOn: boolean;
  bookingAuto: boolean;
  bookingMinutes: number;
  bookingMaxGuests: number;
  bookingDays: number;
  bookingNoticeMinutes: number;
  // The smallest coin the shop gives and takes. Null: cash is not rounded.
  cashRounding: number | null;
}

// Something a guest sent from the table: an order to look at, or a call for somebody.
export interface GuestRequest {
  id: number;
  kind: "order" | "bill" | "help";
  table: { id: number; name: string };
  at: string;
  total: string | null;
  items: { name: string; variantLabel: string | null; quantity: number; note: string | null; picks: { name: string; quantity: number }[] }[];
}
export interface SoonBooking {
  id: number;
  tableId: number | null;
  at: string;
  guests: number;
  name: string | null;
  sure: boolean;
}
export interface PosGuests {
  requests: GuestRequest[];
  bookings: { waiting: number; soon: SoonBooking[] };
}
export type BookingStatus = "waiting" | "confirmed" | "refused" | "cancelled" | "seated" | "no_show";
export interface PosBooking {
  id: number;
  startsAt: string;
  endsAt: string;
  guests: number;
  name: string | null;
  phone: string | null;
  note: string | null;
  status: BookingStatus;
  source: string;
  table: { id: number; name: string } | null;
  message: string | null;
}
export interface PosBookingDay {
  day: string;
  today: string;
  timezone: string;
  closed: boolean;
  hours: boolean;
  waiting: { count: number; firstDay: string | null };
  bookings: PosBooking[];
}
export interface PosCodes {
  // What is printed under a code, once per language.
  says: string[];
  tables: { id: number; name: string; url: string | null }[];
  kiosk: string | null;
  booking: string;
}

// A screen in the kitchen or at the bar, as the owner edits it.
export interface PosStation {
  id: number;
  name: string;
  takesRest: boolean;
  collectionIds: number[];
}
export interface KitchenItem {
  id: number;
  stationId: number;
  parent: number | null;
  // Chosen with something another screen makes.
  with: string | null;
  name: string;
  variantLabel: string | null;
  note: string | null;
  course: number | null;
  quantity: number;
  cancelled: number;
  calledAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  changed: boolean;
  open: boolean;
}
export interface KitchenTicket {
  id: number;
  at: string;
  tables: { id: number; name: string }[];
  atTable: boolean;
  label: string | null;
  guests: number | null;
  staff: string | null;
  number: number | null;
  source: string | null;
  slot: string | null;
  orderType: string | null;
  note: string | null;
  items: KitchenItem[];
}
export interface KitchenBoard {
  now: string;
  lateMinutes: number;
  stations: { id: number; name: string }[];
  tickets: KitchenTicket[];
  recent: KitchenTicket[];
}

export const COURSES = [
  { id: null, name: "Right away" },
  { id: 1, name: "Starters" },
  { id: 2, name: "Mains" },
  { id: 3, name: "Desserts" },
] as const;
export const courseName = (id: number | null) => COURSES.find((c) => c.id === id)?.name ?? "";

// The floor plan: every room is 12 cells wide (PLAN_WIDTH in backend/src/pos/pos.dto.ts).
export const PLAN_WIDTH = 12;
export const PLAN_HEIGHT = 40;
export interface PosTable {
  id?: number;
  name: string;
  seats: number;
  shape: "square" | "round";
  x: number;
  y: number;
  w: number;
  h: number;
  // Guests can book it on the website.
  bookable?: boolean;
}
export interface PosFloor {
  id?: number;
  name: string;
  tables: PosTable[];
}
export interface PosPlan {
  outletId: number;
  floors: PosFloor[];
}

// A question a product asks when it is ordered: "Choose a main".
export interface PosChoice {
  id: number;
  name: string;
  price: string;
}
export interface PosChoiceGroup {
  id: number;
  name: string;
  min: number;
  max: number;
  choices: PosChoice[];
}
// The same question as the owner edits it.
export interface PosQuestion {
  id: number;
  name: string;
  minPick: number;
  maxPick: number;
  choices: { id: number; productId: number | null; variantId: number | null; name: string | null; extraPrice: string; label: string; available: boolean }[];
  productIds: number[];
}
export interface PosQuestionInput {
  name: string;
  minPick: number;
  maxPick: number;
  choices: { id?: number; productId?: number; variantId?: number; name?: string; extraPrice: number }[];
  productIds: number[];
}
export interface PosPick {
  id: number;
  quantity: number;
}

export interface PosStart {
  // Not null: practice mode, and what is in it.
  practice?: string | null;
  mode: "counter" | "restaurant";
  serviceChargePercent: number;
  cashRounding?: number | null;
  currency: string;
  taxInclusive: boolean;
  shopName: string;
  outlets: { id: number; name: string }[];
  // Screens in the kitchen. None: nothing is sent.
  stations: { id: number; name: string }[];
  // Guests order from their table; tables can be booked on the website.
  guests: boolean;
  bookings: boolean;
  can: {
    bookings: boolean;
    orders: boolean;
    kitchen: boolean;
    pay: boolean;
    discount: boolean;
    discountMaxPercent: number | null;
    customers: boolean;
    sales: boolean;
    till: boolean;
    customItems: boolean;
    refund: boolean;
    service: boolean;
    settings: boolean;
    floor: boolean;
    tills: boolean;
    dayReport: boolean;
  };
}

export interface PosVariant {
  id: number;
  label: string;
  sku: string | null;
  barcode: string | null;
  price: string;
  wasPrice: string | null;
  // Only when a price list makes it cheaper: what everybody pays.
  normal?: string | null;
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
  normal?: string | null;
  // Only for a product that is counted and may not go below zero.
  stock: number | null;
  variants: PosVariant[];
  // Questions asked when it is ordered.
  choices?: number[];
}
export interface PosCatalogue {
  outletId: number;
  products: PosProduct[];
  categories: { id: number; name: string }[];
  choices?: PosChoiceGroup[];
  priceLists?: PosPriceList[];
  tooMany: boolean;
}
// Special prices, such as VIP.
export interface PosPriceList {
  id: number;
  name: string;
  percentOff: number;
  prices: { productId: number; variantId: number | null; price: number }[];
  mayChoose?: boolean;
}
export interface PosPriceListFull extends PosPriceList {
  cashierMayChoose: boolean;
  customers: PosPerson[];
}
export interface PosPriceListInput {
  name: string;
  percentOff: number;
  cashierMayChoose: boolean;
  prices: { productId: number; variantId?: number; price: number }[];
  customerIds: number[];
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
  // For everybody: today, and without a sale.
  today?: string;
  full?: string;
  lineTotal: string;
  note: string | null;
  course: number | null;
  // The line it was chosen for: part of a set menu.
  parent: string | null;
  // How many the kitchen knows, how many wait to be brought, how many were brought.
  sent: number;
  ready: number;
  served: number;
  // Its course was not called yet.
  later: boolean;
}
export interface PosPayment {
  key: string;
  method: string;
  amount: string;
  tendered: string | null;
  change: string | null;
  // What rounding to the smallest coin added to the cash of `amount`.
  rounding?: string | null;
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
  tables: { id: number; name: string }[];
  atTable: boolean;
  guests: number | null;
  serviceOff: boolean;
  priceList?: { id: number; name: string; saved: string } | null;
  service: { percent: number; amount: string } | null;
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
  type: "add" | "change" | "note" | "label" | "customer" | "discount" | "course" | "guests" | "service" | "prices";
  priceListId?: number | null;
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
  picks?: PosPick[];
  course?: number | null;
  guests?: number | null;
  on?: boolean;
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
  lines: { id: number; name: string; variantLabel: string | null; quantity: number; returned: number; unitPrice: string; note: string | null; chosen?: boolean }[];
  table?: string | null;
  guests?: number | null;
  subtotal: string;
  discount: { amount: string; code: string | null } | null;
  priceList?: { name: string; saved: string } | null;
  tax: string;
  taxes: { rate: number; taxable: string; tax: string }[];
  total: string;
  payments: PosPayment[];
  refunds: { method: string; amount: string; rounding?: string | null; by: string | null; at: string }[];
  canRefund: boolean;
  canCredit: boolean;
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
  // Already inside the cash taken and given back.
  rounding: string;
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
  rounding: string;
}
export interface PosDay {
  date: string;
  timezone: string;
  sums: PosDaySum[];
  shifts: { id: number; till: string; currency: string; openedAt: string; openedBy: string | null; closedAt: string | null; closedBy: string | null; expected: string; counted: string | null; difference: string | null }[];
}
