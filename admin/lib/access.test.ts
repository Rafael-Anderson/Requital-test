import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { canOpen, homeFor } from "./access";
import type { UserRole } from "./types";

const as = (role: UserRole, canDeliver = false) => ({ role, canDeliver });

describe("canOpen", () => {
  it.each<[UserRole, string, boolean]>([
    ["admin", "/integrations/payments", true],
    ["admin", "/some/new/page", true],
    ["manager", "/some/new/page", false],
    ["manager", "/products/discounts", true],
    ["manager", "/settings/users", true],
    ["manager", "/settings/business", false],
    ["manager", "/integrations/payments", false],
    ["branch", "/settings", false],
    ["branch", "/customers", false],
    ["branch", "/orders/runs/new", true],
    ["order_manager", "/orders/draft-orders/5", true],
    ["order_manager", "/orders/drivers", false],
    ["viewer", "/reports/tax", true],
    ["viewer", "/orders/12", true],
    ["viewer", "/orders/draft-orders", false],
    ["cashier", "/orders/12?tab=x", true],
    ["cashier", "/products", false],
    ["cashier", "/dashboard", false],
    ["cashier", "/reports", false],
    ["cashier", "/settings/security", true],
    ["kitchen", "/pos/kitchen", true],
    ["kitchen", "/pos", false],
    ["kitchen", "/", false],
    ["kitchen", "/orders", false],
    ["cashier", "/pos/kitchen", true],
    ["waiter", "/pos/kitchen", false],
    ["waiter", "/pos", true],
    ["waiter", "/pos/floor", false],
    ["waiter", "/pos/day", false],
    ["waiter", "/orders", false],
    ["waiter", "/customers", false],
    ["manager", "/pos/floor", true],
    ["branch", "/pos/codes", true],
    ["cashier", "/pos/codes", false],
    ["cashier", "/pos/guide", true],
    ["waiter", "/pos/guide", true],
    ["kitchen", "/pos/guide", true],
    ["cashier", "/pos/bookings", true],
    ["waiter", "/pos/bookings", false],
    ["cashier", "/pos/floor", false],
    ["cashier", "/deliveries", false],
  ])("%s on %s: %s", (role, path, open) => expect(canOpen(as(role), path)).toBe(open));

  it("opens My deliveries for anyone who can also deliver", () => {
    expect(canOpen(as("cashier", true), "/deliveries")).toBe(true);
  });

  // Walks every page folder, so a page added later is covered too.
  it("a rider can open no merchant page at all", () => {
    const pages: string[] = [];
    const walk = (dir: string, url: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name), `${url}/${e.name}`);
        else if (e.name === "page.tsx") pages.push(url || "/");
      }
    };
    walk(join(__dirname, "../app"), "");
    expect(pages.length).toBeGreaterThan(50);
    const open = pages.filter((p) => canOpen(as("rider"), p));
    expect(open.filter((p) => !p.startsWith("/deliveries"))).toEqual([]);
    expect(open).toContain("/deliveries");
    expect(homeFor(as("rider"))).toBe("/deliveries");
  });

  it("nobody signed in opens nothing", () => expect(canOpen(null, "/")).toBe(false));
});
