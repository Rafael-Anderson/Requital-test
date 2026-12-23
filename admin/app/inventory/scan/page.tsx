"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Sparkles, ScanLine } from "lucide-react";
import {
  commitScan,
  getScanAiUsage,
  getScanSettings,
  listCollections,
  listIngredients,
  listOutlets,
  listProducts,
  previewScan,
  updateScanSettings,
} from "@/lib/api";
import type {
  Collection,
  Ingredient,
  Outlet,
  Product,
  ScanAiUsage,
  ScanCommitItem,
  ScanLineField,
  ScanMatchSuggestion,
  ScanPreviewResult,
  ScanSettings,
} from "@/lib/types";
import PageShell from "@/components/ui/PageShell";
import BackButton from "@/components/ui/BackButton";
import InventoryTabs from "@/components/InventoryTabs";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import ImageDropzone from "@/components/ui/ImageDropzone";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import Tooltip from "@/components/ui/Tooltip";
import { useShopCurrency } from "@/lib/useShopCurrency";
import CurrencySymbol from "@/components/CurrencySymbol";
import PageTitle from "@/components/ui/PageTitle";

// One per parsed OCR line — starts from the server's ScanPreviewItem but is
// fully editable before commit, since Tesseract's accuracy is nowhere near
// a vision LLM's (see the task this was built for) and the review step is
// the actual mitigation, not optional polish.
interface ReviewRow {
  key: string;
  rawLine: string;
  name: string;
  quantity: string;
  targetType: "product" | "ingredient";
  matchedId: number | null; // null = create new
  // Set only when matchedId resolves to a variant-carrying product — which
  // specific variant this line's stock/price lands on.
  variantId: number | null;
  suggestions: ScanMatchSuggestion[];
  outletId: number | "";
  skip: boolean;
  newPrice: string;
  newCollectionId: number | "";
  newUnit: string;
  // OCR-parsed cost, editable, sent as the commit item's `price` regardless
  // of matched vs. newly-created (see ScanCommitItem.price).
  costPrice: string;
  // What the reader could not read with confidence (highlighted for review).
  uncertainFields: ScanLineField[];
  // As read from the document, for the "Read:" line.
  readQuantity: number | null;
  readUnit: string | null;
  readLineTotal: number | null;
}

const UNCERTAIN_RING = "border-amber-500 ring-2 ring-amber-400/40 dark:border-amber-500";

function CheckHint({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="mt-1 text-[11px] max-md:text-xs font-medium text-amber-700 dark:text-amber-400">Check this value</p>;
}

function formatAmount(n: number | null): string {
  if (n === null) return "?";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)));
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none cursor-pointer transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20";

function KeywordChips({
  label,
  hint,
  values,
  onChange,
}: {
  label: string;
  hint: string;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  function add() {
    const raw = draft.trim();
    if (!raw || values.some((v) => v.toLowerCase() === raw.toLowerCase())) return;
    onChange([...values, raw]);
    setDraft("");
  }
  return (
    <div>
      <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1">{label}</label>
      <p className="text-xs text-text-faint mb-2">{hint}</p>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {values.map((v) => (
          <span
            key={v}
            className="inline-flex items-center gap-1 rounded-full bg-black/5 dark:bg-white/10 px-2.5 py-1 text-xs"
          >
            {v}
            <Tooltip label={`Remove ${v}`}>
              <button
                type="button"
                onClick={() => onChange(values.filter((x) => x !== v))}
                aria-label={`Remove ${v}`}
                className="text-text-faint hover:text-red-600 cursor-pointer"
              >
                ×
              </button>
            </Tooltip>
          </span>
        ))}
        {values.length === 0 && <span className="text-xs text-text-faint">None</span>}
      </div>
      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        placeholder="Add a keyword and press Enter"
        className="w-full border border-border dark:border-white/15 rounded px-2.5 py-1.5 text-sm dark:bg-zinc-900 outline-none focus:border-accent transition-colors"
      />
    </div>
  );
}

export default function ScanToStockPage() {
  const currency = useShopCurrency();
  const toast = useToast();
  const [settings, setSettings] = useState<ScanSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [aiUsage, setAiUsage] = useState<ScanAiUsage | null>(null);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<ScanPreviewResult | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [rawTextOpen, setRawTextOpen] = useState(false);
  const [committing, setCommitting] = useState(false);

  // Each read is independent; a failure toasts instead of becoming an unhandled rejection.
  const failed = (what: string) => (err: unknown) => toast(err instanceof Error ? err.message : `Failed to load ${what}`, "error");
  function refreshCatalog() {
    listProducts().then(setProducts).catch(failed("products"));
    listIngredients().then(setIngredients).catch(failed("ingredients"));
  }

  useEffect(() => {
    getScanSettings().then(setSettings).catch(failed("scan settings"));
    getScanAiUsage().then(setAiUsage).catch(failed("AI scan usage"));
    listOutlets().then(setOutlets).catch(failed("branches"));
    listCollections().then(setCollections).catch(failed("collections"));
    refreshCatalog();
  }, []);

  async function saveSettings(patch: Partial<ScanSettings>) {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await updateScanSettings(patch);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save scan settings", "error");
    }
  }

  function handleFileSelected(f: File) {
    setFile(f);
    setPreview(f.type === "application/pdf" ? null : URL.createObjectURL(f));
    setResult(null);
    setRows([]);
  }

  async function handleScan() {
    if (!file) return;
    setScanning(true);
    try {
      const res = await previewScan(file);
      setResult(res);
      setAiUsage(res.aiUsage);
      setRows(
        res.items.map((item, i) => {
          // "always ask" still seeds the top suggestion (it's just a
          // starting point the merchant reviews either way); "always create
          // new" ignores suggestions entirely and starts every row as a
          // fresh create.
          const topMatch = res.unmatchedBehavior === "create" ? undefined : item.suggestions[0];
          return {
            key: `row-${i}`,
            rawLine: item.rawLine,
            name: item.name,
            quantity: item.quantity !== null ? String(item.quantity) : "",
            targetType: (topMatch?.type ?? "product") as "product" | "ingredient",
            matchedId: topMatch?.id ?? null,
            variantId: null,
            suggestions: item.suggestions,
            outletId: res.defaultOutletId ?? "",
            skip: false,
            newPrice: item.price !== null ? String(item.price) : "",
            newCollectionId: "",
            newUnit: "",
            costPrice: item.price !== null ? String(item.price) : "",
            uncertainFields: item.uncertainFields,
            readQuantity: item.quantity,
            readUnit: item.unit,
            readLineTotal: item.lineTotal,
          };
        }),
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to scan image", "error");
    } finally {
      setScanning(false);
    }
  }

  function updateRow(key: string, patch: Partial<ReviewRow>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function handleCommit() {
    if (!result) return;
    const active = rows.filter((r) => !r.skip);
    if (active.length === 0) {
      toast("Nothing to commit. Every row is skipped.", "error");
      return;
    }
    for (const r of active) {
      if (!r.outletId) {
        toast(`Pick an outlet for "${r.name}"`, "error");
        return;
      }
      if (!(Number(r.quantity) > 0)) {
        toast(`Enter a quantity for "${r.name}"`, "error");
        return;
      }
      if (r.matchedId === null) {
        if (r.targetType === "product" && (!r.newPrice || !r.newCollectionId)) {
          toast(`"${r.name}" needs a price and collection to create as a new product`, "error");
          return;
        }
        if (r.targetType === "ingredient" && !r.newUnit.trim()) {
          toast(`"${r.name}" needs a unit to create as a new ingredient`, "error");
          return;
        }
      } else if (r.targetType === "product") {
        const matchedProduct = products.find((p) => p.id === r.matchedId);
        if (matchedProduct?.usesIngredients) {
          toast(`"${r.name}" uses a recipe. Scan its ingredients individually instead.`, "error");
          return;
        }
        if (matchedProduct?.hasVariants && !r.variantId) {
          toast(`"${r.name}" has variants. Select which one this line is for.`, "error");
          return;
        }
      }
    }

    setCommitting(true);
    try {
      const items: ScanCommitItem[] = active.map((r) => ({
        targetType: r.targetType,
        outletId: Number(r.outletId),
        quantity: Number(r.quantity),
        ...(r.costPrice && { price: Number(r.costPrice) }),
        ...(r.matchedId !== null
          ? { matchedId: r.matchedId, ...(r.variantId !== null && { variantId: r.variantId }) }
          : {
              createNew:
                r.targetType === "product"
                  ? { name: r.name, price: Number(r.newPrice), collectionId: Number(r.newCollectionId) }
                  : { name: r.name, unit: r.newUnit.trim() },
            }),
      }));
      const commitResult = await commitScan(result.imageUrl, items);
      toast(
        `Received: ${commitResult.created} new item${commitResult.created === 1 ? "" : "s"} created, stock added for ${commitResult.updated} existing item${commitResult.updated === 1 ? "" : "s"}`,
      );
      setResult(null);
      setRows([]);
      setFile(null);
      setPreview(null);
      refreshCatalog();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to commit scan", "error");
    } finally {
      setCommitting(false);
    }
  }

  return (
    <PageShell>
      <BackButton href="/inventory" />
      <InventoryTabs />
      <div className="flex items-center justify-between mb-4">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Scan to Stock</PageTitle>
      </div>
      <p className="text-sm text-text-muted -mt-2 mb-4">
        Photograph a supplier invoice or receipt, or upload its PDF. The line items are read for you to review
        before anything is added to stock.
      </p>

      <Card className="mb-4">
        <button
          type="button"
          onClick={() => setSettingsOpen((o) => !o)}
          className="flex items-center gap-1.5 text-sm font-medium cursor-pointer"
        >
          {settingsOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          Scan settings
        </button>
        {settingsOpen && settings && (
          <div className="mt-4 space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <Toggle
                  checked={settings.aiScanningEnabled}
                  onChange={(checked) => saveSettings({ aiScanningEnabled: checked })}
                  label="Read documents with AI"
                />
                <span className="text-sm font-medium" aria-hidden="true">
                  Read documents with AI
                </span>
              </div>
              <p className="text-xs text-text-faint mt-1.5">
                The photo or PDF is sent to Anthropic (Claude) to read the line items, which works much better on phone
                photos and Arabic receipts. When off, or when the monthly AI limit is reached, the basic scanner reads
                photos instead (English, photos only).
              </p>
            </div>
            <KeywordChips
              label="Exclude keywords"
              hint="Any line containing one of these (case-insensitive) is dropped: subtotal, tax, etc."
              values={settings.excludeKeywords}
              onChange={(v) => saveSettings({ excludeKeywords: v })}
            />
            <KeywordChips
              label="Include-only keywords"
              hint="If set, only lines containing at least one of these are treated as candidates. Leave empty to consider every line."
              values={settings.includeKeywords}
              onChange={(v) => saveSettings({ includeKeywords: v })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1.5">
                  Default outlet
                </label>
                <select
                  value={settings.defaultOutletId ?? ""}
                  onChange={(e) => saveSettings({ defaultOutletId: e.target.value ? Number(e.target.value) : null })}
                  className={SELECT_CLASS}
                >
                  <option value="">None</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1.5">
                  Unmatched items default to
                </label>
                <div className="flex items-center gap-2 h-9">
                  <span className="text-sm">Ask</span>
                  <Toggle
                    checked={settings.unmatchedBehavior === "create"}
                    onChange={(checked) => saveSettings({ unmatchedBehavior: checked ? "create" : "ask" })}
                  />
                  <span className="text-sm">Always create new</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Card>

      <Card className="mb-4">
        <ImageDropzone
          preview={preview}
          onFileSelected={handleFileSelected}
          label="Invoice or receipt (photo or PDF)"
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
          fileName={file && !preview ? file.name : null}
          emptyTitle="Upload a photo or PDF"
        />
        <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs text-text-muted" data-testid="ai-usage">
            {aiUsage
              ? settings && !settings.aiScanningEnabled
                ? "AI reading is off. The basic scanner is used."
                : `AI scans this month: ${aiUsage.used} of ${aiUsage.limit}`
              : ""}
          </p>
          <Button variant="primary" onClick={handleScan} disabled={!file || scanning}>
            {scanning ? "Scanning…" : "Scan"}
          </Button>
        </div>
      </Card>

      {result && (
        <>
          <Card className="mb-4" data-testid="scan-reader">
            <div className="flex items-center gap-2 flex-wrap">
              {result.extractor === "ai" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2.5 py-1 text-xs font-semibold text-accent-text">
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Read by AI
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/5 dark:bg-white/10 px-2.5 py-1 text-xs font-semibold text-text-secondary dark:text-zinc-300">
                  <ScanLine className="size-3.5" aria-hidden="true" />
                  Read by basic scanner
                </span>
              )}
              {result.aiSkippedMessage && result.aiSkippedReason !== "disabled" && (
                <span className="text-xs text-text-muted">{result.aiSkippedMessage}</span>
              )}
            </div>
            {result.basicScannerMessage && (
              <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{result.basicScannerMessage}</p>
            )}
            {result.extractor === "ai" && (
              <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 text-xs">
                {(
                  [
                    ["Supplier", result.document.supplierName, "supplier_name"],
                    ["Invoice no.", result.document.invoiceNumber, "invoice_number"],
                    ["Date", result.document.invoiceDate, "invoice_date"],
                    ["Currency", result.document.currency, "currency"],
                    ["Tax", result.document.tax === null ? null : formatAmount(result.document.tax), "tax"],
                    ["Total", result.document.total === null ? null : formatAmount(result.document.total), "total"],
                  ] as const
                ).map(([label, value, field]) => {
                  const unsure = result.document.uncertainFields.includes(field);
                  return (
                    <div key={field} className={unsure ? "rounded bg-amber-50 dark:bg-amber-900/20 px-1.5 -mx-1.5" : ""}>
                      <dt className="text-text-faint">{label}</dt>
                      <dd className="font-medium text-text-primary dark:text-zinc-100 break-words" dir="auto">
                        {value ?? "Not read"}
                        {unsure && <span className="sr-only"> (check this value)</span>}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
            {result.droppedByKeywords > 0 && (
              <p className="mt-2 text-xs text-text-faint">
                {result.droppedByKeywords} line{result.droppedByKeywords === 1 ? " was" : "s were"} left out by your
                keyword rules.
              </p>
            )}
            {result.rawText !== null && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => setRawTextOpen((o) => !o)}
                  className="flex items-center gap-1.5 text-sm font-medium cursor-pointer"
                >
                  {rawTextOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  Raw OCR text (for manual cross-check)
                </button>
                {rawTextOpen && (
                  <pre className="mt-3 text-xs whitespace-pre-wrap bg-black/5 dark:bg-white/5 rounded p-3 max-h-64 overflow-y-auto">
                    {result.rawText || "(no text detected)"}
                  </pre>
                )}
              </div>
            )}
          </Card>

          <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-4 lg:items-start">
            <Card className="mb-4 lg:sticky lg:top-4" data-testid="scan-original">
              <p className="text-xs font-medium text-text-muted mb-2">Original document</p>
              {result.documentType === "pdf" ? (
                <a
                  href={result.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-text hover:underline"
                >
                  <FileText className="size-4" aria-hidden="true" />
                  Open the PDF in a new tab
                </a>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={preview ?? result.imageUrl}
                  alt="The scanned invoice or receipt"
                  className="w-full max-h-[75vh] object-contain rounded border border-black/10 dark:border-white/10 bg-white"
                />
              )}
            </Card>

            <div className="min-w-0">
          {rows.length === 0 ? (
            <Card>
              <p className="text-sm text-text-muted">
                No line items were found. Check Scan settings, compare with the original document, or add items in the
                normal Inventory pages.
              </p>
            </Card>
          ) : (
            <>
              <div className="space-y-3 mb-4">
                {rows.map((row) => (
                  <Card key={row.key} data-row-key={row.key} className={row.skip ? "opacity-50" : ""}>
                    <div className="flex items-start gap-3 mb-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-text-faint truncate" title={row.rawLine}>
                          {row.rawLine}
                        </p>
                        <input
                          type="text"
                          dir="auto"
                          aria-label="Item name"
                          value={row.name}
                          onChange={(e) => updateRow(row.key, { name: e.target.value })}
                          className={`mt-1 w-full border border-border dark:border-white/15 rounded px-2.5 py-1.5 text-sm font-medium dark:bg-zinc-900 outline-none focus:border-accent transition-colors ${row.uncertainFields.includes("name") ? UNCERTAIN_RING : ""}`}
                        />
                        {result.extractor === "ai" && (
                          <p className="mt-1 text-[11px] max-md:text-xs text-text-faint">
                            Read: {formatAmount(row.readQuantity)}
                            {row.readUnit ? ` ${row.readUnit}` : ""}
                            {row.readLineTotal !== null ? `, line total ${formatAmount(row.readLineTotal)}` : ""}
                            {row.uncertainFields.length > 0 && (
                              <span className="ms-1 font-medium text-amber-700 dark:text-amber-400">
                                (some values need checking)
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-text-muted shrink-0 pt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={row.skip}
                          onChange={(e) => updateRow(row.key, { skip: e.target.checked })}
                        />
                        Skip this line
                      </label>
                    </div>

                    {!row.skip && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="text-xs text-text-muted block mb-1">Match / create as</label>
                          <select
                            value={row.matchedId === null ? `new:${row.targetType}` : `${row.targetType}:${row.matchedId}`}
                            onChange={(e) => {
                              const [kind, rest] = e.target.value.split(":");
                              if (kind === "new") {
                                updateRow(row.key, {
                                  matchedId: null,
                                  variantId: null,
                                  targetType: rest as "product" | "ingredient",
                                });
                              } else {
                                updateRow(row.key, {
                                  matchedId: Number(rest),
                                  variantId: null,
                                  targetType: kind as "product" | "ingredient",
                                });
                              }
                            }}
                            className={SELECT_CLASS}
                          >
                            <option value="new:product">+ Create new product</option>
                            <option value="new:ingredient">+ Create new ingredient</option>
                            {row.suggestions.length > 0 && (
                              <optgroup label="Suggested matches">
                                {row.suggestions.map((s) => (
                                  <option key={`${s.type}-${s.id}`} value={`${s.type}:${s.id}`}>
                                    {s.name} ({s.type}, {Math.round(s.score * 100)}% match)
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="All products">
                              {products.map((p) => (
                                <option key={`product-${p.id}`} value={`product:${p.id}`}>
                                  {p.name}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="All ingredients">
                              {ingredients.map((i) => (
                                <option key={`ingredient-${i.id}`} value={`ingredient:${i.id}`}>
                                  {i.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {row.matchedId !== null &&
                            row.targetType === "product" &&
                            products.find((p) => p.id === row.matchedId)?.usesIngredients && (
                              <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                                This product uses a recipe. Scan its ingredients individually instead.
                              </p>
                            )}
                        </div>

                        {row.matchedId !== null &&
                          row.targetType === "product" &&
                          (() => {
                            const matchedProduct = products.find((p) => p.id === row.matchedId);
                            if (!matchedProduct?.hasVariants) return null;
                            return (
                              <div>
                                <label className="text-xs text-text-muted block mb-1">Variant</label>
                                <select
                                  value={row.variantId ?? ""}
                                  onChange={(e) =>
                                    updateRow(row.key, { variantId: e.target.value ? Number(e.target.value) : null })
                                  }
                                  className={SELECT_CLASS}
                                >
                                  <option value="">Pick one</option>
                                  {matchedProduct.variants.map((v) => (
                                    <option key={v.id} value={v.id}>
                                      {v.label ?? `Variant ${v.id}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          })()}

                        <div>
                          <label className="text-xs text-text-muted block mb-1">Cost price (<CurrencySymbol code={currency} />)</label>
                          <input
                            type="number" inputMode="decimal"
                            min="0"
                            step="0.01"
                            value={row.costPrice}
                            onChange={(e) => updateRow(row.key, { costPrice: e.target.value })}
                            className={`flex h-9 w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20 ${row.uncertainFields.includes("unit_price") ? UNCERTAIN_RING : ""}`}
                          />
                          <CheckHint show={row.uncertainFields.includes("unit_price")} />
                        </div>

                        <div>
                          <label className="text-xs text-text-muted block mb-1">Quantity to add</label>
                          <input
                            type="number" inputMode="numeric"
                            min="0"
                            value={row.quantity}
                            onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                            className={`flex h-9 w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20 ${row.uncertainFields.includes("quantity") ? UNCERTAIN_RING : ""}`}
                          />
                          <CheckHint show={row.uncertainFields.includes("quantity")} />
                        </div>

                        <div>
                          <label className="text-xs text-text-muted block mb-1">Outlet</label>
                          <select
                            value={row.outletId}
                            onChange={(e) => updateRow(row.key, { outletId: e.target.value ? Number(e.target.value) : "" })}
                            className={SELECT_CLASS}
                          >
                            <option value="">Pick one</option>
                            {outlets.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {row.matchedId === null && row.targetType === "product" && (
                          <>
                            <div>
                              <label className="text-xs text-text-muted block mb-1">New product price (<CurrencySymbol code={currency} />)</label>
                              <input
                                type="number" inputMode="decimal"
                                min="0"
                                step="0.01"
                                value={row.newPrice}
                                onChange={(e) => updateRow(row.key, { newPrice: e.target.value })}
                                className="flex h-9 w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
                              />
                            </div>
                            <div>
                              <label className="text-xs text-text-muted block mb-1">New product collection</label>
                              <select
                                value={row.newCollectionId}
                                onChange={(e) =>
                                  updateRow(row.key, { newCollectionId: e.target.value ? Number(e.target.value) : "" })
                                }
                                className={SELECT_CLASS}
                              >
                                <option value="">Pick one</option>
                                {collections.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </>
                        )}

                        {row.matchedId === null && row.targetType === "ingredient" && (
                          <div>
                            <label className="text-xs text-text-muted block mb-1">New ingredient unit</label>
                            <input
                              type="text"
                              placeholder="e.g. stems, grams"
                              value={row.newUnit}
                              onChange={(e) => updateRow(row.key, { newUnit: e.target.value })}
                              className="flex h-9 w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </Card>
                ))}
              </div>

              <div className="flex justify-end">
                <Button variant="primary" onClick={handleCommit} disabled={committing}>
                  {committing ? "Adding to stock…" : `Confirm and add to stock (${rows.filter((r) => !r.skip).length})`}
                </Button>
              </div>
            </>
          )}
            </div>
          </div>
        </>
      )}
    </PageShell>
  );
}
