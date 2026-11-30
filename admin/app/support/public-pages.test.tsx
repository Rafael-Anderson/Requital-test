import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SupportPage from "./page";
import PrivacyPage from "../legal/privacy/page";
import { SUPPORT_EMAIL } from "@/lib/legal";

afterEach(cleanup);

// The support and privacy contact is the owner's monitored mailbox (2026-11-30),
// shown on both public pages Shopify links to.
describe("public support and privacy pages", () => {
  it("use the monitored support mailbox", () => {
    expect(SUPPORT_EMAIL).toBe("info.requital.support@gmail.com");
    render(<SupportPage />);
    expect(screen.getAllByRole("link", { name: "info.requital.support@gmail.com" })[0]).toHaveAttribute(
      "href",
      "mailto:info.requital.support@gmail.com",
    );
    expect(document.body.textContent).not.toContain("support@requital.io");
    cleanup();
    render(<PrivacyPage />);
    expect(screen.getByRole("link", { name: "info.requital.support@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:info.requital.support@gmail.com",
    );
  });

  it("the support page says where to report a security problem", () => {
    render(<SupportPage />);
    expect(screen.getByRole("heading", { name: "Security" })).toBeInTheDocument();
    expect(document.body.textContent).toContain('with "Security" in the subject');
  });

  it("the support page points to Integrations > Sales channels for the link code", () => {
    render(<SupportPage />);
    expect(document.body.textContent).toContain("Open Integrations, Sales channels");
  });
});
