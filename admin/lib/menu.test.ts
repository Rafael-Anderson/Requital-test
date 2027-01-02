import { describe, expect, it } from "vitest";
import { menuFor, searchMenu } from "./menu";
import { canOpen } from "./access";
import type { AuthUser } from "./types";

const as = (role: string) => ({ id: 1, role, outletId: role === "branch" ? 1 : null }) as unknown as AuthUser;
const links = (user: AuthUser, buying: boolean) => menuFor(user, false, buying).flat().map((r) => r.href);

describe("Buying in the menu", () => {
  it("is not there, by list or by search, for a shop without it", () => {
    expect(links(as("admin"), false).some((h) => h.startsWith("/buying"))).toBe(false);
    expect(searchMenu("buying", as("admin")).some((h) => h.href.startsWith("/buying"))).toBe(false);
    expect(searchMenu("suppliers", as("admin")).map((h) => h.href)).toContain("/inventory/suppliers");
    expect(menuFor(as("admin")).flat().find((r) => r.href === "/inventory")?.description).toBe("Stock, suppliers and purchase orders");
  });
  it("replaces the old supplier pages for a shop that has it", () => {
    expect(links(as("admin"), true)).toContain("/buying");
    const found = searchMenu("suppliers", as("admin"), false, true).map((h) => h.href);
    expect(found).toContain("/buying/suppliers");
    expect(found).not.toContain("/inventory/suppliers");
  });
  it("shows each role only the pages it may open", () => {
    expect(["/buying", "/buying/bills", "/buying/orders/12"].every((p) => canOpen(as("branch"), p))).toBe(true);
    expect(["/buying/payments", "/buying/settings", "/buying/agreements/new"].some((p) => canOpen(as("branch"), p))).toBe(false);
    expect(canOpen(as("manager"), "/buying/settings")).toBe(false);
    for (const role of ["cashier", "waiter", "kitchen", "rider", "order_manager"]) expect(canOpen(as(role), "/buying")).toBe(false);
  });
});

describe("Company sales in the menu", () => {
  const hrefs = (role: string, on: boolean) => menuFor(as(role), false, false, on).flat().map((r) => r.href);
  it("is not there, by list or by search, for a shop without it", () => {
    expect(hrefs("admin", false).some((h) => h.startsWith("/orders/company"))).toBe(false);
    expect(searchMenu("quotes", as("admin")).some((h) => h.href.startsWith("/orders/company"))).toBe(false);
    expect(hrefs("admin", true)).toContain("/orders/company");
    expect(searchMenu("quotes", as("admin"), false, false, true).map((h) => h.href)).toContain("/orders/company/quotes");
  });
  it("keeps the money pages for admins and managers", () => {
    const money = ["/orders/company/invoices", "/orders/company/owed", "/orders/company/payments", "/orders/company/team"];
    expect(money.every((p) => canOpen(as("manager"), p))).toBe(true);
    for (const role of ["branch", "order_manager"]) {
      expect(canOpen(as(role), "/orders/company/quotes/12")).toBe(true);
      expect(money.some((p) => canOpen(as(role), p))).toBe(false);
    }
    for (const role of ["cashier", "waiter", "kitchen", "rider", "viewer"]) expect(canOpen(as(role), "/orders/company")).toBe(false);
  });
});

describe("Money in the menu", () => {
  const hrefs = (role: string, on: boolean) => menuFor(as(role), false, false, false, on).flat().map((r) => r.href);
  it("is not there, by list or by search, for a shop without the books", () => {
    expect(hrefs("admin", false)).not.toContain("/money");
    expect(searchMenu("profit", as("admin")).some((h) => h.href.startsWith("/money"))).toBe(false);
    expect(hrefs("admin", true)).toContain("/money");
    expect(searchMenu("profit", as("admin"), false, false, false, true).map((h) => h.href)).toContain("/money/profit");
  });
  it("is for admins and managers only, and only an admin writes an entry", () => {
    expect(canOpen(as("manager"), "/money/costs/new")).toBe(true);
    expect(canOpen(as("manager"), "/money/entries/new")).toBe(false);
    for (const role of ["branch", "order_manager", "cashier", "waiter", "kitchen", "rider", "viewer"]) expect(canOpen(as(role), "/money")).toBe(false);
  });
});
