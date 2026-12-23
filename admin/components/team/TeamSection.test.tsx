import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import type { Outlet, TeamMember } from "@/lib/types";

const api = vi.hoisted(() => ({
  createBranchUser: vi.fn(),
  deleteStaffUser: vi.fn(),
  getRegions: vi.fn(),
  getShopBasics: vi.fn(),
  inviteStaffUser: vi.fn(),
  listDeliveryZones: vi.fn(),
  listDrivers: vi.fn(),
  resetStaffPassword: vi.fn(),
  resetUserTwoFactor: vi.fn(),
  signOutStaffUser: vi.fn(),
  switchStaffUser: vi.fn(),
  transferOwnership: vi.fn(),
  updateStaffUser: vi.fn(),
}));
vi.mock("@/lib/api", () => api);
let me = { id: 1, role: "admin" };
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: me }) }));
vi.mock("@/lib/dialogs", () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

import TeamSection from "./TeamSection";

const member = (over: Partial<TeamMember>): TeamMember =>
  ({
    id: 2, name: "Sara", email: null, phone: "+971501234567", role: "cashier", isOwner: false, canDeliver: false, outletId: 4,
    outlet: { id: 4, name: "Marina" }, switchedOff: false, invitePending: false, lastActiveAt: null, twoFactorOn: false, canManage: true,
    rider: null, ...over,
  }) as TeamMember;
const outlets = [{ id: 4, name: "Marina" }] as Outlet[];
const owner = member({ id: 1, name: "Huda", role: "admin", isOwner: true, email: "h@example.com", outlet: null, outletId: null, canManage: false });

function show(users: TeamMember[]) {
  const onRefresh = vi.fn();
  render(
    <ToastProvider>
      <TeamSection users={users} outlets={outlets} loadError={false} onRefresh={onRefresh} />
    </ToastProvider>,
  );
  return onRefresh;
}
async function openMenu(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole("button", { name: `Actions for ${name}` })[0]);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  me = { id: 1, role: "admin" };
  api.getShopBasics.mockResolvedValue({ riderAccounts: true });
  api.getRegions.mockResolvedValue({ regions: [{ id: 9, nameEn: "Dubai" }] });
  api.listDeliveryZones.mockResolvedValue([]);
  api.listDrivers.mockResolvedValue([]);
});

describe("TeamSection", () => {
  it("shows the Owner, who is off, who has not joined and when they were last active", () => {
    show([owner, member({ switchedOff: true }), member({ id: 3, name: "Ali", invitePending: true })]);
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Owner")).toBeInTheDocument();
    expect(table.getByText("Switched off")).toBeInTheDocument();
    expect(table.getByText("Invited")).toBeInTheDocument();
    expect(table.getAllByText("Never").length).toBe(3);
  });

  it("switches an account off after asking, and signs a person out everywhere", async () => {
    const refresh = show([member({})]);
    let user = await openMenu("Sara");
    await user.click(screen.getByRole("menuitem", { name: "Switch off" }));
    await waitFor(() => expect(api.switchStaffUser).toHaveBeenCalledWith(2, false));
    expect(refresh).toHaveBeenCalled();
    user = await openMenu("Sara");
    await user.click(screen.getByRole("menuitem", { name: "Sign out everywhere" }));
    await waitFor(() => expect(api.signOutStaffUser).toHaveBeenCalledWith(2));
  });

  it("offers an admin's password reset by email only", async () => {
    show([member({ role: "admin", email: "a@example.com" })]);
    await openMenu("Sara");
    expect(screen.getByRole("menuitem", { name: "Email a password reset" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Password reset link" })).toBeNull();
  });

  it("only the Owner can hand over, and only to an admin", async () => {
    show([owner, member({ role: "admin", email: "a@example.com" }), member({ id: 3, name: "Ali" })]);
    const user = await openMenu("Sara");
    await user.click(screen.getByRole("menuitem", { name: "Make Owner" }));
    await user.type(screen.getByLabelText("Your password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(api.transferOwnership).toHaveBeenCalledWith(2, "secret-pass"));
    await openMenu("Ali");
    expect(screen.queryByRole("menuitem", { name: "Make Owner" })).toBeNull();
  });

  it("adds a rider with a phone only and shows the invite link", async () => {
    api.createBranchUser.mockResolvedValue({ id: 7, phone: "+971500000001", inviteLink: "https://admin.example/accept-invite?token=t" });
    show([owner]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Add a person/ }));
    await user.type(screen.getByLabelText("Name"), "Ahmed");
    await user.click(screen.getByRole("combobox", { name: "What they do" }));
    await user.click(await screen.findByRole("option", { name: "Rider" }));
    await user.type(screen.getByLabelText("Phone"), "0500000001");
    await user.click(screen.getByRole("button", { name: "Create invite link" }));
    await waitFor(() =>
      expect(api.createBranchUser).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Ahmed", role: "rider", phone: "0500000001", outletIds: [4], regionIds: [], zoneIds: [], delivery: "link" }),
      ),
    );
    expect(await screen.findByTestId("handover-link")).toHaveTextContent("accept-invite");
  });

  it("does not offer a manager the admin roles, nor Rider when the shop has no riders", async () => {
    me = { id: 5, role: "manager" };
    api.getShopBasics.mockResolvedValue({ riderAccounts: false });
    show([member({})]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Add a person/ }));
    await user.click(screen.getByRole("combobox", { name: "What they do" }));
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toContain("Cashier");
    for (const no of ["Admin", "Store manager", "Rider"]) expect(names).not.toContain(no);
  });
});
