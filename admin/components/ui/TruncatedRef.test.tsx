import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const toast = vi.hoisted(() => vi.fn());
vi.mock("./Toast", () => ({ useToast: () => toast }));

import TruncatedRef, { truncateRef } from "./TruncatedRef";

const TOKEN = "A3F09B7C21D44E8F9A0B1C2D3E4F5A6B";

describe("TruncatedRef", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the start of a long value on one line with an ellipsis, the full value in the tooltip", () => {
    render(<TruncatedRef value={TOKEN} copyLabel="Tracking ref" />);
    const shown = screen.getByTestId("truncated-ref");
    expect(shown.textContent).toBe(`${TOKEN.slice(0, 14)}…`);
    expect(shown.getAttribute("title")).toBe(TOKEN);
    expect(shown.className).toMatch(/truncate/);
    expect(shown.className).toMatch(/whitespace-nowrap/);
  });

  it("Copy copies the FULL value, not the shortened one", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<TruncatedRef value={TOKEN} copyLabel="Tracking ref" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy tracking ref" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TOKEN));
    expect(toast).toHaveBeenCalledWith("Tracking ref copied");
  });

  it("leaves a short value alone and has no Copy without a label", () => {
    render(<TruncatedRef value="#1042" />);
    expect(screen.getByTestId("truncated-ref").textContent).toBe("#1042");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("truncateRef counts characters, not UTF-16 units", () => {
    expect(truncateRef("abcdefghijklmnop", 14)).toBe("abcdefghijklmn…");
    expect(truncateRef("abc", 14)).toBe("abc");
    expect(truncateRef("😀".repeat(20), 3)).toBe("😀😀😀…");
  });
});
