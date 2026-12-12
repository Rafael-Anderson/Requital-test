import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import AddressUnverifiedNotice, { ADDRESS_UNVERIFIED_MESSAGE } from "./AddressUnverifiedNotice";

describe("AddressUnverifiedNotice", () => {
  it("says the same thing as the packing slip, with no em dash", () => {
    render(<AddressUnverifiedNotice />);
    expect(screen.getByRole("note")).toHaveTextContent(
      "Address not verified on a map, please confirm with the customer",
    );
    expect(ADDRESS_UNVERIFIED_MESSAGE).not.toContain("—");
  });
  it("compact form keeps the full sentence as its tooltip", () => {
    render(<AddressUnverifiedNotice compact />);
    expect(screen.getByText("Address not verified")).toHaveAttribute("title", ADDRESS_UNVERIFIED_MESSAGE);
  });
  it("is a button that opens the pin picker when the order can be managed", async () => {
    const onConfirm = vi.fn();
    render(<AddressUnverifiedNotice onConfirm={onConfirm} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Set it on the map/ }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
