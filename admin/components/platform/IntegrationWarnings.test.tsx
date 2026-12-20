import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const getShopIntegrationReadiness = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform-api", () => ({ getShopIntegrationReadiness }));
import IntegrationWarnings from "./IntegrationWarnings";

afterEach(cleanup);

const row = (over: Record<string, unknown>) => ({
  key: "noon",
  name: "noon",
  shopFlag: "noon_marketplace",
  flagOn: true,
  ready: false,
  missing: ["platform_switch"],
  shopMessage: "noon isn't available yet. Contact Requital support.",
  platformWarning: "noon is turned off platform-wide (Settings > NOON_MARKETPLACE_ENABLED).",
  ...over,
});

describe("Platform admin > shop > integration warnings", () => {
  it("warns when the shop's flag is on but noon is turned off platform-wide", async () => {
    getShopIntegrationReadiness.mockResolvedValue([row({}), row({ key: "udora", name: "Udora", ready: true, missing: [], shopMessage: null, platformWarning: null })]);
    render(<IntegrationWarnings shopId={7} refreshKey={1} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("noon is turned off platform-wide");
    expect(getShopIntegrationReadiness).toHaveBeenCalledWith(7);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(screen.getByText(/turned off platform-wide$/)).toBeInTheDocument();
  });

  it("shows no warning when nothing platform-side is missing", async () => {
    getShopIntegrationReadiness.mockResolvedValue([row({ flagOn: false, missing: ["shop_flag"], platformWarning: null })]);
    render(<IntegrationWarnings shopId={7} refreshKey={1} />);
    expect(await screen.findByText(/shop flag off/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
