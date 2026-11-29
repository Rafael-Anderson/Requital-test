import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/api", () => ({ addOrderNote: vi.fn() }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => vi.fn() }));

import OrderNotesSection from "./OrderNotesSection";

describe("OrderNotesSection", () => {
  it("is headed 'Staff notes', with no subtitle and no empty text", () => {
    render(<OrderNotesSection orderId={1} notes={[]} onAdded={() => {}} />);
    expect(screen.getByRole("heading", { name: "Staff notes" })).toBeTruthy();
    expect(screen.queryByText(/Internal notes/)).toBeNull();
    expect(screen.queryByText(/never shown to the customer/)).toBeNull();
    expect(screen.queryByText("No notes yet.")).toBeNull();
    expect(screen.getByLabelText("Note")).toBeTruthy();
  });

  it("keeps the label above the row and only the box and the Add button inside it", () => {
    render(<OrderNotesSection orderId={1} notes={[]} onAdded={() => {}} />);
    const row = screen.getByTestId("order-note-row");
    expect(row.className).toMatch(/items-stretch/);
    expect(row.querySelector("label")).toBeNull();
    expect(row.querySelector("textarea")).toBeTruthy();
    expect(row.querySelector("button")?.textContent).toBe("Add");
  });

  it("lists existing notes", () => {
    render(
      <OrderNotesSection
        orderId={1}
        notes={[{ id: 1, note: "Ring the bell", createdAt: "2026-11-01T10:00:00.000Z", author: { name: "Maya" } } as never]}
        onAdded={() => {}}
      />,
    );
    expect(screen.getByText("Ring the bell")).toBeTruthy();
  });
});
