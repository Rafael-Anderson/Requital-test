import { describe, expect, it } from "vitest";
import { addNotes } from "./cash-count";
import { receiptHtml, shiftHtml } from "./pos-receipt";
import type { PosSale, PosShiftReport } from "./pos-types";

const sale: PosSale = {
  key: "k", orderId: 1, number: 41, at: "2026-12-28T13:04:00.000Z", timezone: "Asia/Dubai", staff: "Sara",
  customer: { id: 1, name: "<b>Omar</b>", phone: "0501234567" },
  shop: { name: "Bloom & Co", trn: null, outlet: "Jumeirah", phone: null, footer: "See you <soon>" },
  currency: "AED", taxInclusive: true,
  lines: [{ id: 1, name: "Roses", variantLabel: "Red", quantity: 2, returned: 0, unitPrice: "50", note: "no thorns" }],
  subtotal: "100", discount: { amount: "10", code: "EID" }, tax: "4.29", taxes: [{ rate: 5, taxable: "85.71", tax: "4.29" }], total: "90",
  payments: [{ key: "p", method: "cash", amount: "90", tendered: "100", change: "10", reference: null, by: "Sara", at: "2026-12-28T13:04:00.000Z" }],
  refunds: [], canRefund: true, canCredit: false,
};

describe("the paper receipt", () => {
  it("shows the bill, the change and the tax inside the price, at the shop's own time", () => {
    const text = receiptHtml(sale).replace(/<style>[^<]*<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const part of ["Receipt 41", "17:04", "2 x Roses Red no thorns", "Discount, code EID -10.00", "Includes tax 5% on 85.71 4.29", "Cash given 100.00", "Change 10.00"]) expect(text).toContain(part);
    expect(text).not.toContain("TRN");
    expect(text).not.toContain("0501234567");
  });
  it("prints names as text, never as page code", () => {
    const html = receiptHtml(sale);
    expect(html).toContain("&lt;b&gt;Omar&lt;/b&gt;");
    expect(html).toContain("Bloom &amp; Co");
    expect(html).toContain("&lt;soon&gt;");
  });
  it("keeps three decimals in Kuwait and lists a refund", () => {
    const html = receiptHtml({ ...sale, currency: "KWD", taxInclusive: false, shop: { ...sale.shop, trn: "100200" }, refunds: [{ method: "card", amount: "5.25", by: null, at: sale.at }] });
    expect(html).toContain("4.290");
    expect(html).toContain("-5.250");
    expect(html).toContain("TRN 100200");
  });
});

describe("the paper report of a till", () => {
  const report: PosShiftReport = {
    id: 1, till: "Garden <1>", outletId: 1, outlet: "Jumeirah", shop: "Bloom & Co", timezone: "Asia/Dubai", currency: "AED",
    openedAt: "2026-12-28T05:00:00.000Z", openedBy: "Sara", closedAt: "2026-12-28T18:00:00.000Z", closedBy: "Omar", openingCash: "200", rounding: "0", note: null, hidden: false,
    moves: [{ direction: "out", amount: "50", reason: "To the safe", by: "Sara", at: "2026-12-28T12:00:00.000Z" }],
    methods: [{ method: "cash", taken: "300", refunded: "20", expected: "430", counted: "425", difference: "-5" }],
    sales: { count: 3, total: "300" }, discounts: "0", tax: "14.29", refunds: { count: 1, total: "20" }, staff: [],
  };
  it("shows expected, counted and the difference in the shop's own time", () => {
    const html = shiftHtml(report);
    const text = html.replace(/<style>[^<]*<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const part of ["Opened with 200.00", "Out: To the safe -50.00", "Given back -20.00", "Expected 430.00", "Counted 425.00", "Difference -5.00", "09:00", "22:00"]) expect(text).toContain(part);
    expect(html).toContain("Garden &lt;1&gt;");
  });
  it("says how much rounding added, only when there was any", () => {
    expect(shiftHtml(report)).not.toContain("rounding");
    expect(shiftHtml({ ...report, rounding: "0.35" })).toContain("<td>Cash rounding, included above</td><td>0.35</td>");
    const html = receiptHtml({ ...sale, payments: [{ ...sale.payments[0], amount: "4.95", rounding: "0.05", tendered: "20", change: "15" }] });
    expect(html).toContain("<td>Cash rounding</td><td>0.05</td>");
    expect(html).toContain("<td>Cash to pay</td><td>5.00</td>");
  });
  it("adds coins without losing a fils", () => {
    expect(addNotes({ "0.1": "1", "0.2": "1", "0.005": "3", "100": "", "50": "2" })).toBe(100.315);
  });
});
