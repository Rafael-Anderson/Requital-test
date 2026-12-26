import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LanguageSwitch from "./LanguageSwitch";
import { LanguageProvider } from "@/lib/i18n";

let shop: object = { arabic: { first: false } };
let where = { path: "/products/rose", base: "" };
vi.mock("next/navigation", () => ({ usePathname: () => where.path }));
vi.mock("@/lib/shop-context", () => ({ useShop: () => ({ shop, shopBasePath: where.base }) }));

afterEach(() => {
  cleanup();
  shop = { arabic: { first: false } };
  where = { path: "/products/rose", base: "" };
  document.cookie = "rq_lang=; max-age=0; path=/";
  window.history.replaceState(null, "", "/");
});

describe("LanguageSwitch", () => {
  it("is not there for a shop in one language", () => {
    shop = {};
    render(<LanguageSwitch />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("leads to the same page in Arabic, named in Arabic, and remembers the choice", () => {
    window.history.replaceState(null, "", "/products/rose?colour=red#reviews");
    render(<LanguageSwitch />);
    const link = screen.getByRole("link", { name: "العربية" });
    expect(link).toHaveAttribute("href", "/ar/products/rose");
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(link).toHaveAttribute("href", "/ar/products/rose?colour=red#reviews");
    expect(document.cookie).toContain("rq_lang=ar");
  });

  it("leads back to English from an Arabic page", () => {
    where = { path: "/ar/products/rose", base: "/ar" };
    render(
      <LanguageProvider value="ar">
        <LanguageSwitch />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "English" })).toHaveAttribute("href", "/products/rose");
  });
});
