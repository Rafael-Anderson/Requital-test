import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import PlatformHealthPage from "./page";
import { getHealthReport, sendHealthTestEmail, type HealthReport } from "@/lib/platform-api";

vi.mock("@/lib/platform-api", () => ({ getHealthReport: vi.fn(), sendHealthTestEmail: vi.fn() }));

const report = (over: Partial<HealthReport> = {}): HealthReport => ({
  checkedAt: "2027-01-01T10:00:00Z",
  parts: [
    { part: "admin", label: "Admin", ok: true, text: "Opens in 0.2 seconds.", since: null },
    { part: "backup", label: "Nightly backup", ok: true, text: "Last ran 5 hours ago.", since: null },
    { part: "outside", label: "Check from outside", ok: null, text: "Could not ask.", since: null },
  ],
  incidents: [],
  emailsTo: ["owner@example.com"],
  ...over,
});

describe("Platform health page", () => {
  beforeEach(() => {
    vi.mocked(getHealthReport).mockResolvedValue(report());
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("says everything is working, with the last backup and what could not be checked", async () => {
    render(<PlatformHealthPage />);
    expect(await screen.findByText("Everything is working")).toBeTruthy();
    expect(screen.getByText("Last ran 5 hours ago.")).toBeTruthy();
    expect(screen.getByText("Not checked")).toBeTruthy();
    expect(screen.getByText(/owner@example.com/)).toBeTruthy();
  });

  it("names a problem, puts it first and says since when", async () => {
    const parts = report().parts.map((p) =>
      p.part === "backup" ? { ...p, ok: false, text: "It failed.", since: "2027-01-01T03:00:00Z" } : p,
    );
    vi.mocked(getHealthReport).mockResolvedValue(report({ parts }));
    render(<PlatformHealthPage />);
    expect(await screen.findByText(/1 part needs you: Nightly backup/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")[0].textContent).toContain("Nightly backup");
    expect(screen.getByText(/^Since /)).toBeTruthy();
  });

  it("says so when the server does not answer", async () => {
    vi.mocked(getHealthReport).mockRejectedValue(new Error("down"));
    render(<PlatformHealthPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("did not answer");
  });

  it("checks again and sends a test email", async () => {
    vi.mocked(sendHealthTestEmail).mockResolvedValue({ sent: true });
    render(<PlatformHealthPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));
    await waitFor(() => expect(getHealthReport).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Send a test email" }));
    expect(await screen.findByText(/^Sent\./)).toBeTruthy();
  });
});
