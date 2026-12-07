import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ScanPreviewResult } from "@/lib/types";

const api = vi.hoisted(() => ({
  preview: vi.fn(),
  usage: vi.fn(),
  settings: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  commitScan: vi.fn(),
  getScanAiUsage: api.usage,
  getScanSettings: api.settings,
  listCollections: vi.fn(() => Promise.resolve([])),
  listIngredients: vi.fn(() => Promise.resolve([])),
  listOutlets: vi.fn(() => Promise.resolve([{ id: 9, name: "Main" }])),
  listProducts: vi.fn(() => Promise.resolve([])),
  previewScan: api.preview,
  updateScanSettings: api.update,
}));
vi.mock("@/lib/useShopCurrency", () => ({ useShopCurrency: () => "AED" }));
vi.mock("@/components/InventoryTabs", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/inventory/scan", useRouter: () => ({ push: vi.fn() }) }));

import { ToastProvider } from "@/components/ui/Toast";
import ScanToStockPage from "./page";

const settings = {
  excludeKeywords: ["total"],
  includeKeywords: [],
  defaultOutletId: 9,
  unmatchedBehavior: "ask" as const,
  aiScanningEnabled: true,
};
const usage = { month: "2026-12", used: 3, limit: 100, limitSource: "platform" as const };

const doc = {
  supplierName: "مزرعة الورود",
  invoiceNumber: "INV-1042",
  invoiceDate: "2026-12-01",
  currency: "AED",
  subtotal: 135,
  tax: 6.75,
  total: 141.75,
  uncertainFields: ["invoice_date" as const],
};

function aiResult(): ScanPreviewResult {
  return {
    imageUrl: "/uploads/scans/1/x.jpg",
    documentType: "image",
    extractor: "ai",
    aiSkippedReason: null,
    aiSkippedMessage: null,
    basicScannerMessage: null,
    rawText: null,
    document: doc,
    droppedByKeywords: 1,
    aiUsage: { ...usage, used: 4 },
    defaultOutletId: 9,
    unmatchedBehavior: "ask",
    items: [
      {
        rawLine: "ورد أحمر",
        name: "ورد أحمر",
        quantity: 50,
        unit: "stems",
        unitPrice: 1.5,
        lineTotal: 90,
        price: 1.5,
        uncertainFields: ["quantity", "unit_price", "line_total"],
        suggestions: [],
      },
    ],
  };
}

beforeEach(() => {
  api.preview.mockReset();
  api.settings.mockResolvedValue(settings);
  api.usage.mockResolvedValue(usage);
  globalThis.URL.createObjectURL = vi.fn(() => "blob:preview");
});
afterEach(cleanup);

async function scanWith(result: ScanPreviewResult) {
  api.preview.mockResolvedValue(result);
  const user = userEvent.setup();
  const { container } = render(
    <ToastProvider>
      <ScanToStockPage />
    </ToastProvider>,
  );
  expect(await screen.findByTestId("ai-usage")).toHaveTextContent("AI scans this month: 3 of 100");
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input.accept).toContain("application/pdf");
  await user.upload(input, new File(["x"], "r.jpg", { type: "image/jpeg" }));
  await user.click(screen.getByRole("button", { name: "Scan" }));
  return { user, container };
}

describe("Scan to Stock review screen", () => {
  it("an AI read shows the badge, the document, the original beside the rows and highlights uncertain values", async () => {
    await scanWith(aiResult());
    const reader = await screen.findByTestId("scan-reader");
    expect(within(reader).getByText("Read by AI")).toBeInTheDocument();
    expect(within(reader).getByText("INV-1042")).toBeInTheDocument();
    expect(within(reader).getByText("مزرعة الورود")).toBeInTheDocument();
    expect(within(reader).getByText("1 line was left out by your keyword rules.")).toBeInTheDocument();
    // No raw OCR text on the AI path.
    expect(screen.queryByText(/Raw OCR text/)).toBeNull();
    // The original is shown beside the rows.
    expect(within(screen.getByTestId("scan-original")).getByRole("img")).toHaveAttribute("src", "blob:preview");
    // Quantity and cost do not add up to the line total: both are highlighted.
    expect(screen.getAllByText("Check this value")).toHaveLength(2);
    expect(screen.getByText(/Read: 50 stems, line total 90/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("ورد أحمر")).toHaveAttribute("dir", "auto");
    // Usage updates from the scan result.
    expect(screen.getByTestId("ai-usage")).toHaveTextContent("AI scans this month: 4 of 100");
  });

  it("a fallback shows the basic scanner, why the AI was skipped, and the raw OCR text", async () => {
    const r = aiResult();
    await scanWith({
      ...r,
      extractor: "basic",
      aiSkippedReason: "limit_reached",
      aiSkippedMessage: "Monthly AI scan limit reached (100 of 100).",
      rawText: "Fresh Rose Stems 2x 45",
      document: { ...doc, supplierName: null, invoiceNumber: null, invoiceDate: null, currency: null, subtotal: null, tax: null, total: null, uncertainFields: [] },
      droppedByKeywords: 0,
      items: [{ ...r.items[0], name: "Fresh Rose Stems", rawLine: "Fresh Rose Stems 2x 45", uncertainFields: [] }],
    });
    const reader = await screen.findByTestId("scan-reader");
    expect(within(reader).getByText("Read by basic scanner")).toBeInTheDocument();
    expect(within(reader).getByText("Monthly AI scan limit reached (100 of 100).")).toBeInTheDocument();
    expect(within(reader).getByText(/Raw OCR text/)).toBeInTheDocument();
    expect(screen.queryByText("Check this value")).toBeNull();
  });

  it("a quantity that could not be read must be entered before anything is added to stock", async () => {
    const r = aiResult();
    const { user } = await scanWith({
      ...r,
      items: [{ ...r.items[0], quantity: null, uncertainFields: ["quantity"] }],
    });
    await screen.findByTestId("scan-reader");
    const commit = screen.getByRole("button", { name: /Confirm and add to stock/ });
    await user.click(commit);
    expect(await screen.findByText(/Enter a quantity for/)).toBeInTheDocument();
  });

  it("the AI switch saves the setting", async () => {
    api.update.mockResolvedValue({ ...settings, aiScanningEnabled: false });
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ScanToStockPage />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Scan settings" }));
    await user.click(screen.getByRole("switch", { name: "Read documents with AI" }));
    expect(api.update).toHaveBeenCalledWith({ aiScanningEnabled: false });
    expect(screen.getByTestId("ai-usage")).toHaveTextContent("AI reading is off");
  });
});
