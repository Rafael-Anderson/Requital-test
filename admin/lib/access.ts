import type { AuthUser, UserRole } from "./types";

// Which role opens which page: the one source for the route guard (RequireAuth),
// the home tiles, every tab bar and the settings menu, so a screen is never
// offered to someone who cannot use it. The backend enforces the same on its own
// (backend/test/helpers/role-routes.ts); this only decides what is shown.
const A: UserRole[] = ["admin"];
const AM: UserRole[] = ["admin", "manager"];
const AMB: UserRole[] = ["admin", "manager", "branch"];
const AMV: UserRole[] = ["admin", "manager", "viewer"];
const AMBO: UserRole[] = ["admin", "manager", "branch", "order_manager"];
const AMBOV: UserRole[] = [...AMBO, "viewer"];
const STAFF: UserRole[] = [...AMBOV, "cashier"];

// The longest matching prefix wins. A page that is not listed is admin only, so
// a new one is closed until someone adds it here.
const PAGES: Record<string, UserRole[]> = {
  "/dashboard": AMBOV,
  "/orders": STAFF,
  "/orders/branch-status": AMBOV,
  "/orders/external-delivery": AMBOV,
  "/orders/marketplace": [...AMBO, "cashier"],
  "/orders/draft-orders": ["admin", "manager", "order_manager", "cashier"],
  "/orders/company": AMBO,
  "/orders/company/invoices": AM,
  "/orders/company/owed": AM,
  "/orders/company/payments": AM,
  "/orders/company/team": AM,
  "/orders/company/settings": A,
  "/orders/abandoned-carts": AM,
  "/orders/runs": AMB,
  "/orders/drivers": AMB,
  "/pos": [...AMBO, "cashier"],
  "/pos/day": AMBO,
  "/pos/kitchen": [...AMBO, "cashier"],
  "/pos/floor": AMB,
  "/pos/codes": AMB,
  "/products": AMBOV,
  "/products/new": AM,
  "/products/templates": AM,
  "/products/discounts": AM,
  "/products/gift-cards": AM,
  "/inventory": AMBOV,
  "/inventory/scan": AM,
  "/inventory/suppliers": AMB,
  "/inventory/purchase-orders": AMB,
  "/inventory/reorder": AMB,
  "/inventory/movements": AMB,
  "/buying": AMB,
  "/buying/payments": AM,
  "/buying/agreements/new": AM,
  "/buying/agreements/template": AM,
  "/buying/settings": A,
  "/money": AM,
  "/money/entries/new": A,
  "/customers": AMV,
  "/customers/reviews": AM,
  "/marketing": AM,
  "/affiliate": AM,
  "/reports": AMV,
  "/activity-log": AMV,
  "/get-ready": A,
  "/theme": A,
  "/bio-links": A,
  "/integrations": A,
  "/settings": A,
  "/settings/fulfilment": AM,
  "/settings/outlets": AM,
  // The texts. Turning Arabic on and off is the owner's (admin only).
  "/settings/storefront/arabic": AM,
  "/settings/selling/point-of-sale": AM,
  "/settings/users": AM,
  "/settings/security": STAFF,
  // The switch for this phone. The emails on the same page are the owner's (admin only).
  "/settings/notifications": [...AMBO, "cashier"],
};
// The settings landing page only: its cards are filtered page by page.
const EXACT: Record<string, UserRole[]> = { "/": STAFF, "/settings": AM, "/more": STAFF };

export const RIDER_HOME = "/deliveries";
// A waiter works on one screen: the tables.
const WAITER_HOME = "/pos";
// The kitchen works on one too: what to make.
const KITCHEN_HOME = "/pos/kitchen";

// How each role works: for everybody at the till.
const GUIDE = "/pos/guide";

type Viewer = Pick<AuthUser, "role" | "canDeliver">;

export function homeFor(user: Viewer): string {
  return user.role === "rider" ? RIDER_HOME : user.role === "waiter" ? WAITER_HOME : user.role === "kitchen" ? KITCHEN_HOME : "/";
}

export function delivers(user: Viewer): boolean {
  return user.role === "rider" || user.canDeliver === true;
}

export function canOpen(user: Viewer | null | undefined, path: string): boolean {
  if (!user) return false;
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (clean === RIDER_HOME || clean.startsWith(`${RIDER_HOME}/`)) return delivers(user);
  if (user.role === "rider") return false;
  if (user.role === "waiter") return clean === WAITER_HOME || clean === GUIDE;
  if (user.role === "kitchen") return clean === KITCHEN_HOME || clean === GUIDE;
  const exact = EXACT[clean];
  if (exact) return exact.includes(user.role);
  for (let prefix = clean; prefix; prefix = prefix.slice(0, prefix.lastIndexOf("/"))) {
    const roles = PAGES[prefix];
    if (roles) return roles.includes(user.role);
  }
  return user.role === "admin";
}

// Moves, notes, cash, payment links and courier bookings on an order.
export const canWorkOrders = (user: Viewer | null | undefined) => !!user && [...AMBO, "cashier"].includes(user.role);
// Changes what an order is worth: items, delivery fee, returns, credit notes.
export const canChangeOrders = (user: Viewer | null | undefined) => !!user && AMBO.includes(user.role);
export const isOnePlace = (user: Viewer | null | undefined) => user?.role === "branch" || user?.role === "cashier" || user?.role === "waiter" || user?.role === "kitchen";
// Riders, waiters and the kitchen have screens of their own, without the panel and what it loads.
export const usesPanel = (user: Viewer | null | undefined) => !!user && !["rider", "waiter", "kitchen"].includes(user.role);

export const isAdminOrManager = (user: Viewer | null | undefined) => user?.role === "admin" || user?.role === "manager";
