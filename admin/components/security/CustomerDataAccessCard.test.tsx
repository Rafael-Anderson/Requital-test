import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CustomerDataAccessCard, { CustomerDataAccessList, describeAccess, describeActor } from "./CustomerDataAccessCard";
import type { CustomerDataAccessEntry, PaginatedCustomerDataAccess } from "@/lib/types";

afterEach(cleanup);

const entry = (over: Partial<CustomerDataAccessEntry> = {}): CustomerDataAccessEntry => ({
  id: 1,
  actorType: "staff",
  userId: 7,
  actorName: "Huda",
  impersonatedByPlatformAdminId: null,
  externalUserId: null,
  resourceType: "order",
  resourceId: 42,
  detail: null,
  ip: "203.0.113.9",
  accessedAt: "2026-11-30T10:00:00Z",
  ...over,
});
const page = (data: CustomerDataAccessEntry[], total = data.length): PaginatedCustomerDataAccess => ({ data, page: 1, pageSize: 20, total });

describe("CustomerDataAccessCard", () => {
  it("names what was opened and by whom, without any customer data", () => {
    expect(describeAccess(entry())).toBe("Order detail (id 42)");
    expect(describeAccess(entry({ resourceType: "customer", resourceId: 5 }))).toBe("Customer profile (id 5)");
    expect(describeAccess(entry({ resourceType: "export", resourceId: null, detail: "customers" }))).toBe("Export: customers");
    expect(describeAccess(entry({ resourceType: "shopify_app_orders", resourceId: null }))).toBe("Shopify app order list");
    expect(describeActor(entry())).toBe("Huda");
    expect(describeActor(entry({ impersonatedByPlatformAdminId: 3 }))).toBe("Huda (Requital staff, impersonating)");
    expect(describeActor(entry({ actorType: "shopify_app", userId: null, actorName: null, externalUserId: "99" }))).toBe("Shopify admin user 99");
  });

  it("lists the accesses with their IP, and asks for the next page", async () => {
    const load = vi.fn().mockResolvedValue(page([entry(), entry({ id: 2, resourceType: "export", resourceId: null, detail: "orders", ip: null })], 45));
    render(<CustomerDataAccessCard load={load} />);
    expect(await screen.findByText("Order detail (id 42)")).toBeInTheDocument();
    expect(screen.getByText("Export: orders")).toBeInTheDocument();
    expect(screen.getByText("203.0.113.9")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(1, 20);
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(load).toHaveBeenCalledWith(2, 20));
  });

  it("shows an empty state, and a retry when loading fails", async () => {
    render(<CustomerDataAccessList load={vi.fn().mockResolvedValue(page([]))} />);
    expect(await screen.findByText("No access recorded yet.")).toBeInTheDocument();
    cleanup();
    const load = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(page([entry()]));
    render(<CustomerDataAccessList load={load} />);
    await userEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Order detail (id 42)")).toBeInTheDocument();
  });
});
