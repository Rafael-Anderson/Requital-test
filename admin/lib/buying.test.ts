import { describe, expect, it } from "vitest";
import { lineAmount, nextStep, pickListPrice, suggestionText, sumMoney, taxAmount, unitText, type Purchase, type Step, type SupplierPrice } from "./buying";
import { newLine, readLines, rowFigures, totals } from "./buying-lines";
import { billTotals, newBillLine, paperCheck, readBillLines } from "./bill-lines";
import { initialReceiveDrafts, receivable, toReceiveInput } from "./receive-lines";
import type { PurchaseOrderLine } from "./types";

const price = (over: Partial<SupplierPrice>): SupplierPrice => ({
  id: 1, supplierId: 1, ingredientId: 7, itemName: "Red rose", stockUnit: "stem", unitName: "Box", unitFactor: 25, minQuantity: 1, price: "50.00", discountPercent: "0",
  currency: "AED", leadTimeDays: 2, validFrom: null, validTo: null, supplierSku: null, ...over,
});
const rose = { id: 7, name: "Red rose", unit: "stem", product: false, units: [{ id: 3, name: "Box", factor: 25 }] } as never;
const items = new Map([[7, rose], [8, { id: 8, name: "Vase", unit: "piece", product: true, units: [] } as never]]);

describe("the supplier's price for a quantity", () => {
  const list = [price({ id: 1 }), price({ id: 2, minQuantity: 10, price: "45.00" }), price({ id: 3, minQuantity: 10, price: "30.00", validTo: "2027-01-31" }), price({ id: 4, currency: "USD", price: "10" })];
  const pick = (boxes: number, day = "2027-03-01") => pickListPrice(list, { ingredientId: 7, stockQuantity: boxes * 25, unitFactor: 25, day, currency: "AED" })?.id;
  it("takes the price break that was reached, and only prices that count that day", () => {
    expect(pick(9)).toBe(1);
    expect(pick(10)).toBe(2);
    expect(pick(10, "2027-01-31")).toBe(3);
  });
  it("has no price for another item or currency", () => {
    expect(pickListPrice(list, { ingredientId: 8, stockQuantity: 999, unitFactor: 1, day: "2027-03-01" })).toBeNull();
    expect(pickListPrice(list, { ingredientId: 7, stockQuantity: 999, unitFactor: 25, day: "2027-03-01", currency: "KWD" })).toBeNull();
  });
  it("prices single stems from a box price", () => {
    expect(rowFigures(newLine({ ingredientId: "7", quantity: "50" }), rose, [price({})], "AED", "2027-03-01")).toMatchObject({ price: 2, amount: 100 });
  });
});

describe("money while typing", () => {
  it("rounds half up in the currency's own decimals", () => {
    expect(taxAmount(0.1, 5, "AED")).toBe(0.01);
    expect(taxAmount(1.01, 5, "KWD")).toBe(0.051);
    expect(lineAmount(3, 1.005, 0, "KWD")).toBe(3.015);
    expect(sumMoney([0.1, 0.2], "AED")).toBe(0.3);
  });
  it("shows no tax when one line does not say it", () => {
    const f = (tax: string) => rowFigures(newLine({ ingredientId: "7", unitId: "3", quantity: "2", price: "50", tax }), rose, [], "AED", "2027-03-01");
    expect(totals([f("5"), f("5")], "AED")).toEqual({ goods: 200, tax: 10, total: 210 });
    expect(totals([f("5"), f("")], "AED")).toEqual({ goods: 200, tax: null, total: 200 });
  });
});

describe("the lines of an order", () => {
  const read = (rows: Parameters<typeof newLine>[0][], price: "needed" | "optional" | "none" = "optional") => readLines(rows.map((r) => newLine(r)), items, { price });
  it("skips empty rows and keeps the unit", () => {
    expect(read([{ ingredientId: "7", unitId: "3", quantity: "4", price: "1,050.5", tax: "5" }, {}])).toEqual({ lines: [{ ingredientId: 7, unitId: 3, quantity: 4, unitPrice: 1050.5, taxRate: 5 }] });
  });
  it.each([
    [[], "Add at least one item."],
    [[{ quantity: "2" }], "Line 1: choose an item."],
    [[{ ingredientId: "7", quantity: "1.5" }], "Red rose: the quantity must be a whole number, 1 or more."],
    [[{ ingredientId: "7", quantity: "1" }, { ingredientId: "7", quantity: "1" }], "Red rose is on the list twice."],
    [[{ ingredientId: "7", quantity: "1", price: "-1" }], "Red rose: the price must be a number."],
    [[{ ingredientId: "7", quantity: "1", discount: "101" }], "Red rose: the discount must be between 0 and 100."],
  ])("says what is wrong %#", (rows, error) => expect(read(rows)).toEqual({ error }));
  it("needs the price of an agreement and never sends one with a price request", () => {
    expect(read([{ ingredientId: "7", quantity: "1" }], "needed")).toEqual({ error: "Red rose: enter the agreed price." });
    expect(read([{ ingredientId: "7", quantity: "1", price: "5" }], "none")).toEqual({ lines: [{ ingredientId: 7, quantity: 1 }] });
  });
});

describe("a supplier bill", () => {
  const line = { what: "e:rent", description: "Rent", quantity: "1", price: "1000", tax: "standard:5" };
  it("reads order lines, items and expenses", () => {
    const r = readBillLines([newBillLine(line), newBillLine({ ...line, what: "o:12" }), newBillLine({ ...line, what: "i:7", tax: "zero" }), newBillLine()]);
    expect("lines" in r && r.lines).toEqual([
      { category: "rent", description: "Rent", quantity: 1, unitPrice: 1000, taxKind: "standard", taxRate: 5 },
      { poLineId: 12, description: "Rent", quantity: 1, unitPrice: 1000, taxKind: "standard", taxRate: 5 },
      { ingredientId: 7, description: "Rent", quantity: 1, unitPrice: 1000, taxKind: "zero", taxRate: 0 },
    ]);
  });
  it("never guesses the tax", () => expect(readBillLines([newBillLine({ ...line, tax: "" })])).toEqual({ error: "Rent: choose the tax, as it is on the paper." }));
  it("leaves reverse charge out of what is paid, and takes the tax from the paper", () => {
    const rows = [newBillLine(line), newBillLine({ ...line, price: "200", tax: "reverse:5" })];
    expect(billTotals(rows, "AED", "")).toEqual({ goods: 1200, tax: 50, worked: 50, total: 1250 });
    expect(billTotals(rows, "AED", "49.99")).toMatchObject({ tax: 49.99, total: 1249.99 });
  });
  it("compares the total with the paper", () => {
    expect(paperCheck(105, "105.00", "AED")).toEqual({ same: true, off: 0 });
    expect(paperCheck(105, "105.01", "AED")).toEqual({ same: false, off: 0.01 });
    expect(paperCheck(105, "", "AED")).toBeNull();
  });
});

describe("receiving", () => {
  const line = { id: 1, ingredientId: 7, description: "Red rose", quantityOrdered: 100, quantityReceived: 60, unitCost: "2.00" } as PurchaseOrderLine;
  it("accepts more than ordered only when the shop allows it", () => {
    expect(receivable(line)).toBe(40);
    expect(receivable(line, 10)).toBe(50);
    expect(initialReceiveDrafts([line], 10)[0].quantity).toBe("40");
    const draft = [{ lineId: 1, quantity: "45", unitCost: "2.00" }];
    expect(toReceiveInput(draft, [line])).toEqual({ error: "Red rose: only 40 still outstanding." });
    expect(toReceiveInput(draft, [line], 10)).toEqual({ input: { lines: [{ lineId: 1, quantity: 45 }] } });
  });
});

describe("what comes next", () => {
  const steps = (now: string, state: Step["state"] = "now") => ["ask", "order", "receive", "bill", "pay"].map((key) => ({ key, state: key === now ? state : "done" })) as Step[];
  const purchase = (over: object) => ({ status: "sent", steps: steps("order"), bills: [], approvalState: { state: "none", needed: false }, ...over }) as unknown as Purchase;
  const bill = { id: 5, kind: "bill", number: "BILL-0001", supplierNumber: "RF-9", left: "105.00", currency: "AED", dueDate: "2027-01-31" };
  it.each([
    [{}, "send"],
    [{ approvalState: { state: "none", needed: true } }, "askApproval"],
    [{ approvalState: { state: "needed", needed: true, mayDecide: true } }, "decide"],
    [{ approvalState: { state: "needed", needed: true, mayDecide: false } }, "waitApproval"],
    [{ approvalState: { state: "refused", needed: true } }, "changeLines"],
    [{ steps: steps("receive") }, "receive"],
    [{ steps: steps("bill") }, "addBill"],
    [{ steps: steps("bill", "problem"), bills: [{ ...bill, state: "look" }] }, "openBill"],
    [{ steps: steps("pay"), bills: [{ ...bill, state: "pay" }] }, "pay"],
    [{ steps: steps("none") }, null],
    [{ status: "cancelled" }, null],
  ])("offers the one next action %#", (over, action) => expect(nextStep(purchase(over), true).action).toBe(action));
  it("leaves paying to an admin or a manager", () => expect(nextStep(purchase({ steps: steps("pay"), bills: [{ ...bill, state: "pay" }] }), false).action).toBeNull());
});

describe("words", () => {
  it("does not say the size of a unit twice", () => {
    expect(unitText("Box", 25, "stem")).toBe("Box of 25 stem");
    expect(unitText("Box of 25", 25)).toBe("Box of 25");
  });
  it("shows how a suggested quantity was made", () =>
    expect(suggestionText({ ingredientId: 7, name: "", unit: "stem", sold: 90, days: 30, cover: 7, stock: 5, onOrder: 10, quantity: 6, suppliers: [] })).toBe("Sold 90 in 30 days, so 21 for 7 days. Less 5 in stock and 10 on order."));
});
