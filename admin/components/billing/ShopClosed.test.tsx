import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShopClosed from "./ShopClosed";

const mocks = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(message: string, public status: number, public code?: string) {
      super(message);
    }
  }
  return { ApiError, inApp: false, overview: vi.fn(), downloadExport: vi.fn(), logout: vi.fn() };
});
vi.mock("@/lib/api", () => ({ ApiError: mocks.ApiError, billing: { overview: mocks.overview }, downloadExport: mocks.downloadExport }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ logout: mocks.logout }) }));
vi.mock("@/lib/useIsApp", () => ({ useIsApp: () => mocks.inApp }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("./PlanBilling", () => ({ default: () => <button>Pay now</button> }));

beforeEach(() => {
  mocks.inApp = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("lets an offline shop pay, take its data and sign out", async () => {
  mocks.overview.mockResolvedValue({});
  mocks.downloadExport.mockResolvedValue(undefined);
  render(<ShopClosed />);
  expect(await screen.findByRole("button", { name: "Pay now" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Orders" }));
  await waitFor(() => expect(mocks.downloadExport).toHaveBeenCalledWith("orders"));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(mocks.logout).toHaveBeenCalled();
});

it("sells nothing in the phone app", () => {
  mocks.inApp = true;
  render(<ShopClosed />);
  expect(screen.getByText("Your shop is not active")).toBeTruthy();
  expect(mocks.overview).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toMatch(/pay|plan|price|subscri/i);
});
