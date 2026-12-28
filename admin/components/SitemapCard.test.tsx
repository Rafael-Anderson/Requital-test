import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const getShop = vi.fn();
const updateSeo = vi.fn();
const toast = vi.fn();
vi.mock("@/lib/api", async () => {
  const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...real, getShop: () => getShop(), updateSeo: (d: unknown) => updateSeo(d) };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));
import SitemapCard from "./SitemapCard";

afterEach(() => {
  cleanup();
  getShop.mockReset();
  toast.mockReset();
});

const base = { subdomain: "dff", domainType: "subdomain", customDomain: null, customDomainStatus: null, published: true };

describe("SitemapCard", () => {
  it("shows the sitemap on the subdomain host", async () => {
    getShop.mockResolvedValue(base);
    render(<SitemapCard aiReadersBlocked={false} />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://dff.requital.io/sitemap.xml");
    expect(screen.getByTestId("robots-url")).toHaveAttribute("href", "https://dff.requital.io/robots.txt");
    expect(screen.getByText("Submit your sitemap to Google Search Console")).toBeInTheDocument();
  });

  it("uses the custom domain only once it is verified", async () => {
    getShop.mockResolvedValue({ ...base, domainType: "custom", customDomain: "shop.example.com", customDomainStatus: "pending" });
    render(<SitemapCard aiReadersBlocked={false} />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://dff.requital.io/sitemap.xml");
    cleanup();
    getShop.mockResolvedValue({ ...base, domainType: "custom", customDomain: "shop.example.com", customDomainStatus: "verified" });
    render(<SitemapCard aiReadersBlocked={false} />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://shop.example.com/sitemap.xml");
  });

  it("copies the URL", async () => {
    getShop.mockResolvedValue(base);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<SitemapCard aiReadersBlocked={false} />);
    await screen.findByTestId("sitemap-url");
    fireEvent.click(screen.getByRole("button", { name: "Copy Sitemap address" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://dff.requital.io/sitemap.xml"));
    expect(toast).toHaveBeenCalledWith("Sitemap address copied");
  });

  it("says the shop is closed to search engines for an unpublished store", async () => {
    getShop.mockResolvedValue({ ...base, published: false });
    render(<SitemapCard aiReadersBlocked={false} />);
    expect(await screen.findByText(/closed to search engines/)).toBeInTheDocument();
  });

  it("AI services may read the shop until the owner switches them off", async () => {
    getShop.mockResolvedValue(base);
    updateSeo.mockResolvedValue({});
    render(<SitemapCard aiReadersBlocked={false} />);
    const toggle = screen.getByRole("switch", { name: "AI services may read my shop" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(updateSeo).toHaveBeenCalledWith({ aiReadersBlocked: true }));
    await waitFor(() => expect(toggle).not.toBeChecked());

    updateSeo.mockRejectedValueOnce(new Error("No connection"));
    fireEvent.click(toggle);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("No connection", "error"));
    expect(toggle).not.toBeChecked();
  });
});
