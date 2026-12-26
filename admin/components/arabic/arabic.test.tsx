import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ArabicSection from "./ArabicSection";
import ArabicTexts from "./ArabicTexts";
import { ToastProvider } from "@/components/ui/Toast";
import { useArabicEditor } from "@/lib/useArabicEditor";
import type { TranslationItem, TranslationSummary } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  listTranslations: vi.fn(),
  saveTranslations: vi.fn(),
  getEntityTranslations: vi.fn(),
  downloadTranslations: vi.fn(),
  previewTranslationImport: vi.fn(),
  confirmTranslationImport: vi.fn(),
}));
import {
  confirmTranslationImport,
  getEntityTranslations,
  listTranslations,
  previewTranslationImport,
  saveTranslations,
} from "@/lib/api";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const item = (id: number, en: string, ar = "", extra: Partial<TranslationItem> = {}): TranslationItem => ({
  key: `product:${id}:name`,
  group: "products",
  where: en,
  label: "Name",
  en,
  ar,
  long: false,
  html: false,
  optional: false,
  outdated: false,
  ...extra,
});
const summary: TranslationSummary = {
  enabled: true,
  first: false,
  reviewed: false,
  groups: [
    { key: "products", label: "Products", total: 2, missing: 1, outdated: 0 },
    { key: "collections", label: "Collections", total: 1, missing: 0, outdated: 0 },
  ],
};
const texts = (onSaved = vi.fn()) => {
  render(
    <ToastProvider>
      <ArabicTexts summary={summary} onSaved={onSaved} />
    </ToastProvider>,
  );
  return onSaved;
};

describe("the owner's own texts", () => {
  beforeEach(() => {
    vi.mocked(listTranslations).mockResolvedValue({ data: [item(1, "Red roses")], page: 1, pageSize: 20, total: 1 });
    vi.mocked(saveTranslations).mockResolvedValue({ saved: 1 });
  });

  it("starts with what is missing, and saves only what was typed", async () => {
    const onSaved = texts();
    const box = await screen.findByLabelText("Name in Arabic");
    expect(listTranslations).toHaveBeenCalledWith(expect.objectContaining({ group: "products", missing: true }));
    expect(box.getAttribute("dir")).toBe("rtl");
    await userEvent.type(box, "ورد أحمر");
    await userEvent.click(screen.getByRole("button", { name: "Save 1 text" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveTranslations).toHaveBeenCalledWith([{ key: "product:1:name", ar: "ورد أحمر" }]);
  });

  it("keeps what was typed when the save fails", async () => {
    vi.mocked(saveTranslations).mockRejectedValue(new Error("No connection"));
    texts();
    await userEvent.type(await screen.findByLabelText("Name in Arabic"), "ورد");
    await userEvent.click(screen.getByRole("button", { name: "Save 1 text" }));
    await screen.findByText("No connection");
    expect((screen.getByLabelText("Name in Arabic") as HTMLInputElement).value).toBe("ورد");
  });

  it("saves nothing from a file until it is confirmed", async () => {
    const report = { toSave: 3, empty: 2, same: 0, unknown: 0, changedEnglish: 1, tooLong: [] };
    vi.mocked(previewTranslationImport).mockResolvedValue(report);
    vi.mocked(confirmTranslationImport).mockResolvedValue(report);
    texts();
    await userEvent.click(await screen.findByRole("button", { name: "Upload" }));
    await userEvent.upload(screen.getByLabelText("File with Arabic"), new File(["x"], "arabic.csv", { type: "text/csv" }));
    await userEvent.click(screen.getByRole("button", { name: "Check the file" }));
    await screen.findByText(/have different English in your shop now/);
    expect(confirmTranslationImport).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save 3 texts" }));
    await waitFor(() => expect(confirmTranslationImport).toHaveBeenCalledTimes(1));
  });
});

describe("the Arabic part of a form", () => {
  function Form({ id }: { id: number | null }) {
    const arabic = useArabicEditor("product", id);
    return (
      <>
        <ArabicSection editor={arabic} />
        <button onClick={() => void arabic.save()}>Save</button>
      </>
    );
  }

  it("does not show for a shop without Arabic, or before the product exists", async () => {
    vi.mocked(getEntityTranslations).mockResolvedValue({ enabled: false, items: [] });
    const { rerender } = render(<Form id={null} />);
    expect(getEntityTranslations).not.toHaveBeenCalled();
    rerender(<Form id={1} />);
    await waitFor(() => expect(getEntityTranslations).toHaveBeenCalled());
    expect(screen.queryByText("Arabic")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveTranslations).not.toHaveBeenCalled();
  });

  it("says how much is still in English and saves only the change", async () => {
    vi.mocked(getEntityTranslations).mockResolvedValue({
      enabled: true,
      items: [item(1, "Red roses"), item(1, "Hand tied", "مربوطة يدوياً", { key: "product:1:description", label: "Description", long: true })],
    });
    vi.mocked(saveTranslations).mockResolvedValue({ saved: 1 });
    render(<Form id={1} />);
    await screen.findByText(/1 still in English/);
    await userEvent.type(screen.getByLabelText("Name in Arabic"), "ورد أحمر");
    await screen.findByText(/Everything here has Arabic/);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveTranslations).toHaveBeenCalledWith([{ key: "product:1:name", ar: "ورد أحمر" }]));
  });
});
