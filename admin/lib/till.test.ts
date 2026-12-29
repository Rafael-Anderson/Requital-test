import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, pos } from "./api";
import { roundCash } from "./cash-count";
import { atList, billOf, cashGuesses, findCode, forgetTill, hasUnsent, percentOf, searchProducts, Till, unsent, type Bill } from "./till";
import { sameCode } from "./barcode";
import type { PosPriceList, PosProduct, PosStep, PosTab } from "./pos-types";

const product = (id: number, name: string, extra: Partial<PosProduct> = {}): PosProduct => ({ id, name, image: null, sku: null, barcode: null, categories: [], price: "10", wasPrice: null, stock: null, variants: [], ...extra });
const rose = product(1, "Rose", { barcode: "0123456789012", categories: [5] });
const box = product(2, "Café box", { price: null, variants: [{ id: 21, label: "Large", sku: "BOX-L", barcode: "777", price: "50", wasPrice: null, stock: null }] });

// A server that prices everything at 10 and counts each key once.
function fakeServer() {
  const seen = new Set<string>();
  const tabs: Record<string, PosTab> = {};
  const answer = (key: string, steps: PosStep[]) => {
    const tab = (tabs[key] ??= { key, outletId: 1, status: "open", label: null, version: 0, currency: "AED", customer: null, staff: null, tables: [], atTable: false, guests: null, serviceOff: false, service: null, createdAt: "", updatedAt: "", lines: [], subtotal: "0", discount: null, tax: "0", taxInclusive: true, total: "0", paid: "0", due: "0", payments: [], order: null });
    for (const s of steps) {
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      if (s.type === "add") tab.lines = [...tab.lines, { key: s.line!, productId: s.productId!, variantId: null, custom: false, name: "Rose", variantLabel: null, quantity: s.quantity!, unitPrice: "10", wasPrice: null, lineTotal: "10", note: null, course: null, parent: null, sent: 0, ready: 0, served: 0, later: false }];
      if (s.type === "change") tab.lines = tab.lines.map((l) => (l.key === s.line ? { ...l, quantity: l.quantity + s.by! } : l)).filter((l) => l.quantity > 0);
    }
    tab.version++;
    const total = String(tab.lines.reduce((n, l) => n + l.quantity * 10, 0));
    Object.assign(tab, { subtotal: total, total, due: total });
    return { tab: structuredClone(tab), refused: [] };
  };
  return { answer, tabs };
}

describe("the till's memory", () => {
  let server: ReturnType<typeof fakeServer>;
  let till: Till;
  const make = (tell?: Parameters<Till["start"]>[0]) => {
    const t = new Till(1, 9, "AED");
    t.start(tell);
    return t;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    server = fakeServer();
    vi.spyOn(pos, "catalogue").mockResolvedValue({ outletId: 1, products: [rose], categories: [], tooMany: false });
    vi.spyOn(pos, "tabs").mockImplementation(async () => Object.values(server.tabs).map((t) => structuredClone(t)));
  });
  afterEach(() => {
    till?.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows an item at once and takes the server's total when it answers", async () => {
    vi.spyOn(pos, "steps").mockImplementation(async (key, _o, steps) => server.answer(key, steps));
    till = make();
    till.add(rose, null);
    expect(till.bill()).toMatchObject({ total: 10, pending: true });
    till.add(rose, null);
    expect(till.bill().lines).toHaveLength(1);
    expect(till.bill().lines[0].quantity).toBe(2);
    await vi.advanceTimersByTimeAsync(10);
    expect(till.bill()).toMatchObject({ total: 20, pending: false });
  });

  it("keeps everything while there is no internet and sends it once it is back", async () => {
    const send = vi.spyOn(pos, "steps").mockRejectedValue(new TypeError("Failed to fetch"));
    till = make();
    till.add(rose, null);
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(50);
    expect(till.state.offline).toBe(true);
    expect(till.bill().lines[0].quantity).toBe(2);
    till.stop();
    // The page is opened again on the same device.
    till = new Till(1, 9, "AED");
    expect(till.bill().lines[0].quantity).toBe(2);
    send.mockImplementation(async (key, _o, steps) => server.answer(key, steps));
    till.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(till.state).toMatchObject({ offline: false, waiting: [] });
    expect(till.bill()).toMatchObject({ total: 20, pending: false });
  });

  it("counts a step once when the answer was lost on the way back", async () => {
    let lose = true;
    vi.spyOn(pos, "steps").mockImplementation(async (key, _o, steps) => {
      const a = server.answer(key, steps);
      if (lose) {
        lose = false;
        throw new TypeError("Failed to fetch");
      }
      return a;
    });
    till = make();
    till.add(rose, null, { quantity: 3 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(till.bill()).toMatchObject({ total: 30, pending: false });
  });

  it("drops a step the server refuses and says why", async () => {
    vi.spyOn(pos, "steps").mockRejectedValue(new ApiError("Bill not found", 404));
    const said = vi.fn();
    till = make({ refused: said });
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toHaveBeenCalledWith("Bill not found");
    expect(till.state.waiting).toEqual([]);
  });

  it("starts a new sale when another till finished this one", async () => {
    vi.spyOn(pos, "steps").mockImplementation(async (key, _o, steps) => server.answer(key, steps));
    const told = vi.fn();
    till = make({ closedElsewhere: told });
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(10);
    const key = till.state.current;
    const paid = { ...server.tabs[key], status: "paid" as const };
    delete server.tabs[key];
    vi.spyOn(pos, "tab").mockResolvedValue(paid);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(told).toHaveBeenCalledOnce();
    expect(till.state.current).not.toBe(key);
    expect(till.bill().lines).toEqual([]);
  });

  it("keeps a table when its bill is still empty, and clears an empty counter bill", async () => {
    vi.spyOn(pos, "steps").mockImplementation(async (key, _o, steps) => server.answer(key, steps));
    const cancel = vi.spyOn(pos, "cancel").mockResolvedValue(undefined as never);
    till = make();
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(10);
    const base = { ...structuredClone(Object.values(server.tabs)[0]), lines: [] };
    till.took({ ...base, key: "table", atTable: true }, { ...base, key: "counter" });
    till.open("table");
    till.fresh();
    till.open("counter");
    till.fresh();
    expect(cancel.mock.calls.map((c) => c[0])).toEqual(["counter"]);
  });

  it("leaves nothing behind after signing out", async () => {
    vi.spyOn(pos, "steps").mockRejectedValue(new TypeError("no"));
    till = make();
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(10);
    till.stop();
    forgetTill();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("writes nothing down again when it closes after signing out", async () => {
    vi.spyOn(pos, "steps").mockImplementation(async (key, _o, steps) => server.answer(key, steps));
    till = make();
    till.add(rose, null);
    await vi.advanceTimersByTimeAsync(10);
    forgetTill();
    till.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(Object.keys(localStorage)).toEqual([]);
  });
});

describe("till helpers", () => {
  it("finds a product or a variant by its code, with or without a leading zero", () => {
    expect(findCode([rose, box], "123456789012", sameCode)).toEqual({ product: rose, variant: null });
    expect(findCode([rose, box], "777", sameCode)?.variant?.id).toBe(21);
    expect(findCode([rose, box], "box-l", sameCode)?.variant?.id).toBe(21);
    expect(findCode([rose, box], "9", sameCode)).toBeNull();
  });
  it("searches names, sizes and codes, and ignores the category while searching", () => {
    expect(searchProducts([rose, box], "cafe large", 5)).toEqual([box]);
    expect(searchProducts([rose, box], "", 5)).toEqual([rose]);
  });
  it("guesses the notes a customer hands over", () => {
    expect(cashGuesses(43, "AED")).toEqual([45, 50, 60, 100]);
    expect(cashGuesses(1.25, "KWD")).toEqual([1.5, 2, 5, 10]);
  });
  it("estimates a percentage discount until the server has answered", () => {
    const bill = billOf("k", undefined, [
      { tab: "k", step: { key: "a", type: "add", line: "l", productId: 1, quantity: 2 }, show: { name: "Rose", variantLabel: null, price: "10" } },
      { tab: "k", step: { key: "b", type: "discount", discountKind: "percent", discountValue: 10, text: "x" } },
    ], "AED");
    expect(bill).toMatchObject({ subtotal: 20, total: 18, pending: true });
  });
  it("shows what was chosen with an item, and moves it with the item", () => {
    const show = { name: "Set menu", variantLabel: null, price: "100", chosen: [{ name: "Soup", price: "0", each: 1 }, { name: "Fries", price: "14", each: 2 }] };
    const bill = billOf("k", undefined, [
      { tab: "k", step: { key: "a", type: "add", line: "l", productId: 1, quantity: 1, course: 2 }, show },
      { tab: "k", step: { key: "b", type: "change", line: "l", by: 1 } },
      { tab: "k", step: { key: "c", type: "course", line: "l", course: 3 } },
    ], "AED");
    expect(bill.lines.map((l) => [l.name, l.quantity, l.course, l.parent])).toEqual([["Set menu", 2, 3, null], ["Soup", 2, 3, "l"], ["Fries", 4, 3, "l"]]);
    expect(bill.total).toBe(256);
    const gone = billOf("k", undefined, [{ tab: "k", step: { key: "a", type: "add", line: "l", productId: 1, quantity: 1 }, show }, { tab: "k", step: { key: "b", type: "change", line: "l", by: -1 } }], "AED");
    expect(gone.lines).toEqual([]);
  });
  it("estimates the service charge only at a table, after the discount", () => {
    const tab = { ...fakeServer().answer("k", [{ key: "a", type: "add", line: "l", productId: 1, quantity: 10 }]).tab, atTable: true };
    const more: Parameters<typeof billOf>[2] = [{ tab: "k", step: { key: "d", type: "discount", discountKind: "percent", discountValue: 50, text: "x" } }];
    expect(billOf("k", tab, more, "AED", 10)).toMatchObject({ service: { percent: 10, amount: "5" }, total: 55 });
    expect(billOf("k", tab, [...more, { tab: "k", step: { key: "s", type: "service", on: false } }], "AED", 10)).toMatchObject({ service: null, total: 50 });
    expect(billOf("k", { ...tab, atTable: false }, more, "AED", 10)).toMatchObject({ service: null, total: 50 });
  });
});

describe("what the kitchen knows", () => {
  const line = (over: Partial<Bill["lines"][number]>) => ({ key: "a", quantity: 1, sent: 0, parent: null, ...over }) as Bill["lines"][number];
  it("counts items that were not sent, and sees a chosen dish that was not", () => {
    expect(unsent({ lines: [line({ quantity: 3, sent: 1 }), line({ sent: 1 }), line({ parent: "a", sent: 1 })] })).toBe(2);
    expect(hasUnsent({ lines: [line({ sent: 1 }), line({ parent: "a" })] })).toBe(true);
    expect(hasUnsent({ lines: [line({ sent: 2 })] })).toBe(false);
  });
});

// The same cases as backend/src/pos/pos-bill.spec.ts: the two copies must agree.
describe("special prices", () => {
  const vip: PosPriceList = { id: 1, name: "VIP", percentOff: 10, prices: [{ productId: 5, variantId: null, price: 80 }, { productId: 5, variantId: 51, price: 70 }, { productId: 6, variantId: null, price: 500 }] };
  const size = (id: number) => ({ id, label: "Size", sku: null, barcode: null, price: "100", wasPrice: null, stock: null });
  it("shows them on the tiles, never above what everybody pays", () => {
    const shown = atList([product(1, "Rose", { price: "99.95" }), product(2, "Sale", { price: "80", wasPrice: "100" }), product(3, "Small sale", { price: "95", wasPrice: "100" }), product(5, "Vase", { price: null, variants: [size(51), size(52)] }), product(6, "Rare", { price: "100" })], vip, "AED");
    expect(shown.map((p) => [p.price, p.normal ?? null])).toEqual([["89.96", "99.95"], ["80", null], ["90", "95"], [null, null], ["100", null]]);
    expect(shown[3].variants.map((v) => v.price)).toEqual(["70", "80"]);
  });
  it("works them out until the server has answered, and back again", () => {
    const steps: Parameters<typeof billOf>[2] = [
      { tab: "k", step: { key: "a", type: "add", line: "l", productId: 1, quantity: 2 }, show: { name: "Rose", variantLabel: null, price: "100" } },
      { tab: "k", step: { key: "c", type: "add", line: "m", customName: "Ribbon", customPrice: 10, quantity: 1 }, show: { name: "Ribbon", variantLabel: null, price: "10" } },
      { tab: "k", step: { key: "b", type: "prices", priceListId: 1 } },
    ];
    expect(billOf("k", undefined, steps, "AED", 0, [vip])).toMatchObject({ total: 190, priceList: { name: "VIP", saved: "20" } });
    expect(billOf("k", undefined, [...steps, { tab: "k", step: { key: "d", type: "prices", priceListId: null } }], "AED", 0, [vip])).toMatchObject({ total: 210, priceList: null });
  });
});

it("takes a percentage to the coin, like the server", () => {
  expect(percentOf(10.05, 10, "AED")).toBe(1.01);
  expect(percentOf(1.45, 10, "AED")).toBe(0.15);
  expect(percentOf(1.005, 50, "KWD")).toBe(0.503);
});

describe("rounding cash", () => {
  it.each([
    [4.95, 0.25, "AED", 5],
    [5.12, 0.25, "AED", 5],
    [5.13, 0.25, "AED", 5.25],
    [4.5, 1, "AED", 5],
    [1.252, 0.005, "KWD", 1.25],
    [1.253, 0.005, "KWD", 1.255],
    [4.95, null, "AED", 4.95],
    [1.252, 0.25, "KWD", 1.252],
  ])("%s with a coin of %s %s", (amount, coin, currency, take) => expect(roundCash(amount, coin, currency)).toBe(take));
});
