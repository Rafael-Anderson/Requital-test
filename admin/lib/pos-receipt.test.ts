import { describe, expect, it } from "vitest";
import { receiptHtml } from "./pos-receipt";
import type { PosSale } from "./pos-types";

const sale: PosSale = {
  key: "k", orderId: 1, number: 41, at: "2026-12-28T13:04:00.000Z", timezone: "Asia/Dubai", staff: "Sara",
  customer: { id: 1, name: "<b>Omar</b>", phone: "0501234567" },
  shop: { name: "Bloom & Co", trn: null, outlet: "Jumeirah", phone: null, footer: "See you <soon>" },
  currency: "AED", taxInclusive: true,
  lines: [{ id: 1, name: "Roses", variantLabel: "Red", quantity: 2, returned: 0, unitPrice: "50", note: "no thorns" }],
  subtotal: "100", discount: { amount: "10", code: "EID" }, tax: "4.29", taxes: [{ rate: 5, taxable: "85.71", tax: "4.29" }], total: "90",
  payments: [{ key: "p", method: "cash", amount: "90", tendered: "100", change: "10", reference: null, by: "Sara", at: "2026-12-28T13:04:00.000Z" }],
  refunds: [], canRefund: true,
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
