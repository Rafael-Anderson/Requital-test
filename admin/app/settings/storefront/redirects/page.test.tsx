import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import RedirectsPage from "./page";

afterEach(cleanup);

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    listUrlRedirects: vi.fn(),
    listNotFoundLog: vi.fn(),
    createUrlRedirect: vi.fn(),
    updateUrlRedirect: vi.fn(),
    deleteUrlRedirect: vi.fn(),
    dismissNotFoundEntry: vi.fn(),
    clearNotFoundLog: vi.fn(),
    previewUrlRedirectImport: vi.fn(),
    confirmUrlRedirectImport: vi.fn(),
    getUrlRedirectSettings: vi.fn(),
    updateUrlRedirectSettings: vi.fn(),
    downloadUrlRedirectsCsv: vi.fn(),
  };
});
import {
  createUrlRedirect,
  downloadUrlRedirectsCsv,
  getUrlRedirectSettings,
  listNotFoundLog,
  listUrlRedirects,
  previewUrlRedirectImport,
  updateUrlRedirectSettings,
} from "@/lib/api";

const ROW = {
  id: 1,
  fromPath: "/old-page",
  toTarget: "/new-page",
  statusCode: 301 as const,
  active: true,
  hitCount: 7,
  lastHitAt: null,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.mocked(listUrlRedirects).mockResolvedValue({ data: [ROW], page: 1, pageSize: 25, total: 1, limit: 10000 });
  vi.mocked(listNotFoundLog).mockResolvedValue({
    data: [
      {
        id: 9,
        path: "/missing/thing",
        hitCount: 12,
        firstSeenAt: "2026-10-01T00:00:00.000Z",
        lastSeenAt: "2026-10-02T00:00:00.000Z",
        lastReferrer: "google.com",
        hasRedirect: false,
      },
    ],
    page: 1,
    pageSize: 25,
    total: 1,
  });
  vi.mocked(createUrlRedirect).mockResolvedValue(ROW);
  vi.mocked(getUrlRedirectSettings).mockResolvedValue({ autoRedirectOldUrls: true });
  vi.mocked(updateUrlRedirectSettings).mockImplementation(async (d) => d);
  vi.mocked(downloadUrlRedirectsCsv).mockResolvedValue();
});

function renderPage() {
  return render(
    <ToastProvider>
      <RedirectsPage />
    </ToastProvider>,
  );
}

describe("Redirects settings page", () => {
  it("lists redirects with their visit counts", async () => {
    renderPage();
    // jsdom applies no CSS, so both the phone card list and the table are in the DOM; these address the table.
    await screen.findAllByText("/old-page");
    const table = within(screen.getByRole("table"));
    expect(table.getByText("/old-page")).toBeTruthy();
    expect(table.getByText("/new-page")).toBeTruthy();
    expect(table.getByText("7")).toBeTruthy();
  });

  it("the 404 report row opens the redirect form pre-filled with that path", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("/old-page");
    await user.click(screen.getByRole("button", { name: "404 report" }));
    await screen.findAllByText("/missing/thing");
    const table = within(screen.getByRole("table"));
    expect(table.getByText("google.com")).toBeTruthy();
    await user.click(table.getByRole("button", { name: "Create redirect from /missing/thing" }));
    const from = (await screen.findByLabelText("Old URL path")) as HTMLInputElement;
    expect(from.value).toBe("/missing/thing");
    await user.type(screen.getByLabelText("Send visitors to"), "/products/new");
    await user.click(screen.getByRole("button", { name: "Create redirect" }));
    await waitFor(() =>
      expect(createUrlRedirect).toHaveBeenCalledWith({
        fromPath: "/missing/thing",
        toTarget: "/products/new",
        statusCode: 301,
        active: true,
      }),
    );
  });

  it("shows the server's validation message inside the form instead of closing it", async () => {
    vi.mocked(createUrlRedirect).mockRejectedValueOnce(new Error("Target must not start with // (that would leave the site)"));
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("/old-page");
    await user.click(screen.getByRole("button", { name: /Add redirect/ }));
    await user.type(await screen.findByLabelText("Old URL path"), "/a");
    await user.type(screen.getByLabelText("Send visitors to"), "//evil.com");
    await user.click(screen.getByRole("button", { name: "Create redirect" }));
    expect(await screen.findByText(/would leave the site/)).toBeTruthy();
    expect(screen.getByLabelText("Old URL path")).toBeTruthy();
  });

  it("shows the Auto-redirect old URLs toggle, on by default, and saves a change", async () => {
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole("switch", { name: "Auto-redirect old URLs" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(toggle);
    await waitFor(() => expect(updateUrlRedirectSettings).toHaveBeenCalledWith({ autoRedirectOldUrls: false }));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });

  it("hides the toggle when the setting cannot be read", async () => {
    vi.mocked(getUrlRedirectSettings).mockRejectedValueOnce(new Error("nope"));
    renderPage();
    await screen.findAllByText("/old-page");
    expect(screen.queryByRole("switch", { name: "Auto-redirect old URLs" })).toBeNull();
  });

  it("exports the redirects as CSV", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("/old-page");
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    expect(downloadUrlRedirectsCsv).toHaveBeenCalledTimes(1);
  });

  it("saves a redirect to a missing page but tells the merchant", async () => {
    vi.mocked(createUrlRedirect).mockResolvedValueOnce({
      ...ROW,
      warning: "No product, collection or page was found at /products/nope. The redirect is saved; check the target.",
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("/old-page");
    await user.click(screen.getByRole("button", { name: /Add redirect/ }));
    await user.type(await screen.findByLabelText("Old URL path"), "/a/b");
    await user.type(screen.getByLabelText("Send visitors to"), "/products/nope");
    await user.click(screen.getByRole("button", { name: "Create redirect" }));
    expect(await screen.findByText(/Redirect created\. No product, collection or page was found/)).toBeTruthy();
  });

  it("labels import rows as invalid or loop and lists target warnings", async () => {
    vi.mocked(previewUrlRedirectImport).mockResolvedValueOnce({
      total: 3,
      created: 1,
      updated: 0,
      skipped: 0,
      invalid: 1,
      loops: 1,
      warnings: 1,
      errors: 2,
      truncated: false,
      rows: [
        { rowNumber: 2, from: "https://old.example/a/b", to: "/x", status: 301, action: "invalid", errors: ["Bad target"], warnings: [] },
        { rowNumber: 3, from: "/l2", to: "/l1", status: 301, action: "loop", errors: ["That would loop"], warnings: [] },
        { rowNumber: 4, from: "/c", to: "/products/none", status: 301, action: "create", errors: [], warnings: ["Not found here"] },
      ],
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("/old-page");
    await user.click(screen.getByRole("button", { name: /Import CSV/ }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["from,to\n"], "r.csv", { type: "text/csv" }));
    const preview = screen.queryByRole("button", { name: /Preview/ });
    if (preview) await user.click(preview);
    expect(await screen.findByText("Invalid")).toBeTruthy();
    expect(screen.getByText("Loop")).toBeTruthy();
    expect(screen.getByText("Not found here")).toBeTruthy();
    expect(screen.getByText(/1 invalid, 1 loop/)).toBeTruthy();
  });
});
