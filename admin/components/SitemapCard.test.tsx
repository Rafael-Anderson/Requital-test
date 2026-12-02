import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const getShop = vi.fn();
const toast = vi.fn();
vi.mock("@/lib/api", async () => {
  const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...real, getShop: () => getShop() };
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
    render(<SitemapCard />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://dff.requital.io/sitemap.xml");
    expect(screen.getByText("Submit this to Google Search Console")).toBeInTheDocument();
  });

  it("uses the custom domain only once it is verified", async () => {
    getShop.mockResolvedValue({ ...base, domainType: "custom", customDomain: "shop.example.com", customDomainStatus: "pending" });
    render(<SitemapCard />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://dff.requital.io/sitemap.xml");
    cleanup();
    getShop.mockResolvedValue({ ...base, domainType: "custom", customDomain: "shop.example.com", customDomainStatus: "verified" });
    render(<SitemapCard />);
    expect(await screen.findByTestId("sitemap-url")).toHaveTextContent("https://shop.example.com/sitemap.xml");
  });

  it("copies the URL", async () => {
    getShop.mockResolvedValue(base);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<SitemapCard />);
    await screen.findByTestId("sitemap-url");
    fireEvent.click(screen.getByRole("button", { name: "Copy sitemap URL" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://dff.requital.io/sitemap.xml"));
    expect(toast).toHaveBeenCalledWith("Sitemap URL copied");
  });

  it("says the sitemap goes live on publish for an unpublished store", async () => {
    getShop.mockResolvedValue({ ...base, published: false });
    render(<SitemapCard />);
    expect(await screen.findByText(/goes live when you publish/)).toBeInTheDocument();
  });
});
