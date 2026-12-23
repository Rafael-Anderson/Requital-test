import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NotificationsPage from "./page";
import { ToastProvider } from "@/components/ui/Toast";

const state = vi.hoisted(() => ({ role: "admin", push: "off" }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { role: state.role } }) }));
vi.mock("@/lib/api", () => ({ getShop: vi.fn(), updateShop: vi.fn(), staffPush: { key: vi.fn(async () => ({ key: "k" })), pushTest: vi.fn(async () => ({ sent: true })) } }));
vi.mock("@/lib/push", () => ({ readPush: vi.fn(async () => state.push), turnPushOn: vi.fn(async () => "on"), turnPushOff: vi.fn(async () => "off") }));
import { getShop, staffPush, updateShop } from "@/lib/api";
import { turnPushOff, turnPushOn } from "@/lib/push";

const emails = { notifyEmail: true, notifyAbandonedCart: false, abandonedCartWindowMinutes: 60, notifyLowStockDigest: false, notifyDailySalesSummary: false, notifyWeeklyDigest: false };
const show = () => render(<ToastProvider><NotificationsPage /></ToastProvider>);

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.role = "admin";
  state.push = "off";
  vi.mocked(getShop).mockResolvedValue(emails as never);
  vi.mocked(updateShop).mockResolvedValue({} as never);
});

describe("Notifications settings", () => {
  it("is off until the person turns it on, through the staff endpoint", async () => {
    show();
    const sw = await screen.findByRole("switch", { name: "New orders on this device" });
    expect(sw).not.toBeChecked();
    expect(turnPushOn).not.toHaveBeenCalled();
    await userEvent.click(sw);
    expect(turnPushOn).toHaveBeenCalledWith("k", staffPush);
    await userEvent.click(await screen.findByRole("button", { name: "Send a test" }));
    expect(staffPush.pushTest).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("switch", { name: "New orders on this device" }));
    expect(turnPushOff).toHaveBeenCalledWith(staffPush);
  });

  it("saves the shop's emails with the same keys as before", async () => {
    show();
    await userEvent.click(await screen.findByLabelText("A daily low-stock summary"));
    await userEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(updateShop).toHaveBeenCalledWith({ ...emails, notifyLowStockDigest: true }));
  });

  it("shows a cashier only their own switch, and never asks for the shop's settings", async () => {
    state.role = "cashier";
    show();
    expect(await screen.findByRole("switch", { name: "New orders on this device" })).toBeInTheDocument();
    expect(getShop).not.toHaveBeenCalled();
    expect(screen.queryByText("Emails to customers")).not.toBeInTheDocument();
  });

  it("explains what to do when it is blocked, with no switch", async () => {
    state.push = "blocked";
    show();
    expect(await screen.findByText(/Notifications are blocked/)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});
