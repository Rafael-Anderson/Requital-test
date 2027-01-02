import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  listAuditLog: vi.fn(),
  listAuditLogActors: vi.fn(),
  getShopBasics: vi.fn().mockResolvedValue({ timezone: "America/New_York" }),
}));
const books = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/api", () => api);
vi.mock("@/lib/useBooks", () => ({ useBooksOn: () => books.on }));
vi.mock("@/lib/useShopCurrency", () => ({ useShopCurrency: () => "AED" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/activity-log",
}));

import ActivityLogPage from "./page";

describe("activity log actor filter", () => {
  beforeEach(() => {
    api.listAuditLog.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 25 });
    api.listAuditLogActors.mockResolvedValue([
      { id: 4, name: "Layla" },
      { id: null, name: "system (payment gateway)" },
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("names the books only for a shop that has them", async () => {
    const { unmount } = render(<ActivityLogPage />);
    expect(await screen.findByRole("option", { name: "Team" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Money and books" })).toBeNull();
    unmount();
    books.on = true;
    render(<ActivityLogPage />);
    expect(await screen.findByRole("option", { name: "Money and books" })).toBeTruthy();
    books.on = false;
  });

  it("lists actors with no user row and filters them by label", async () => {
    render(<ActivityLogPage />);
    const option = await screen.findByRole("option", { name: "system (payment gateway)" });
    const select = option.parentElement as HTMLSelectElement;
    await userEvent.selectOptions(select, option);
    await waitFor(() =>
      expect(api.listAuditLog).toHaveBeenLastCalledWith(
        expect.objectContaining({ actorLabel: "system (payment gateway)", actorUserId: undefined }),
      ),
    );
  });

  it("still filters a staff member by id", async () => {
    render(<ActivityLogPage />);
    const option = await screen.findByRole("option", { name: "Layla" });
    await userEvent.selectOptions(option.parentElement as HTMLSelectElement, option);
    await waitFor(() =>
      expect(api.listAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ actorUserId: 4, actorLabel: undefined })),
    );
  });

  it("filters by dates and starts again at the first page", async () => {
    api.listAuditLog.mockResolvedValue({
      data: [
        { id: 1, action: "staff.switched_off", entityType: "user", entityId: 3, entityName: "Omar", before: null, after: null, metadata: null, actorId: 4, actorName: "Layla", createdAt: "2026-02-14T03:00:00Z" },
      ],
      total: 60,
      page: 1,
      pageSize: 25,
    });
    render(<ActivityLogPage />);
    expect(await screen.findByText("Turned off team member")).toBeTruthy();
    expect(screen.getByText("Omar")).toBeTruthy();
    // 3 am in London is still the evening before where this shop is.
    await waitFor(() => expect(screen.getByText(/^13 Feb 2026/)).toBeTruthy());
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.listAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-02-13" } });
    await waitFor(() => expect(api.listAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, from: "2026-02-13", to: undefined })));
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(api.listAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ from: undefined })));
  });
});
