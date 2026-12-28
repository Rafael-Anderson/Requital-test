import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShopName, { ShopPicker } from "./ShopName";
import MapsWarning from "./MapsWarning";
import { getHealthReport, getShopNames } from "@/lib/platform-api";

vi.mock("@/lib/platform-api", () => ({ getShopNames: vi.fn(), getHealthReport: vi.fn() }));

const twins = [
  { id: 11, name: "Rosie", address: "rosie.com" },
  { id: 12, name: "Rosie", address: "rosie2.requital.io" },
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ShopName", () => {
  it("shows the web address beside each name, asked for in one go", async () => {
    vi.mocked(getShopNames).mockResolvedValue(twins);
    render(
      <>
        <ShopName id={11} />
        <ShopName id={12} name="Rosie" />
      </>,
    );
    expect(await screen.findByText("rosie.com")).toBeTruthy();
    expect(await screen.findByText("rosie2.requital.io")).toBeTruthy();
    expect(getShopNames).toHaveBeenCalledTimes(1);
    expect(getShopNames).toHaveBeenCalledWith({ ids: [11, 12] });
  });

  it("still names the shop when the address cannot be read", async () => {
    vi.mocked(getShopNames).mockRejectedValue(new Error("down"));
    render(<ShopName id={99} />);
    await waitFor(() => expect(getShopNames).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Shop 99" })).toBeTruthy();
  });

  it("lets the admin choose between two shops of the same name", async () => {
    vi.mocked(getShopNames).mockResolvedValue(twins);
    const onChange = vi.fn();
    render(<ShopPicker value={null} onChange={onChange} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Shop" }), { target: { value: "rosi" } });
    fireEvent.click(await screen.findByRole("button", { name: /rosie2\.requital\.io/ }));
    expect(onChange).toHaveBeenLastCalledWith(12);
  });
});

describe("MapsWarning", () => {
  const maps = (ok: boolean) => ({ parts: [{ part: "maps", label: "Google Maps", ok, text: "Billing is off." }] }) as never;
  it("tells platform admins when Google refuses the key, and is quiet otherwise", async () => {
    vi.mocked(getHealthReport).mockResolvedValueOnce(maps(true));
    render(<MapsWarning />);
    await waitFor(() => expect(getHealthReport).toHaveBeenCalled());
    expect(screen.queryByTestId("maps-warning")).toBeNull();
    cleanup();
    vi.mocked(getHealthReport).mockResolvedValueOnce(maps(false));
    render(<MapsWarning />);
    expect((await screen.findByTestId("maps-warning")).textContent).toContain("Billing is off.");
  });
});
