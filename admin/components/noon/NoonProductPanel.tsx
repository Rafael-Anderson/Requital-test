"use client";

import { useEffect, useMemo, useState } from "react";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import {
  getNoonCategoryAttributes,
  getNoonListing,
  getNoonStatus,
  pushNoonProduct,
  refreshNoonProduct,
  saveNoonListing,
  searchNoonCategories,
} from "@/lib/api";
import type { NoonListingItem, Product } from "@/lib/types";

const REVIEW_LABEL: Record<string, string> = {
  pending: "In review at noon",
  live: "Live on noon",
  rejected: "Rejected by noon",
  incomplete: "noon needs more details",
};

// noon's category and attribute responses are passed through as noon sends
// them (TODO-CONFIRM: exact field names). Read the first list found and the
// usual code/name keys, so a renamed field degrades to "no suggestions".
export function pickNoonList(res: unknown): { code: string; name: string; required?: boolean }[] {
  const seen = new Set<unknown>();
  const findArray = (v: unknown, depth: number): unknown[] | null => {
    if (Array.isArray(v)) return v;
    if (!v || typeof v !== "object" || depth > 3 || seen.has(v)) return null;
    seen.add(v);
    for (const child of Object.values(v as Record<string, unknown>)) {
      const found = findArray(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  const list = findArray(res, 0) ?? [];
  const out: { code: string; name: string; required?: boolean }[] = [];
  for (const raw of list.slice(0, 200)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const code = [r.code, r.category_code, r.attribute_code, r.key, r.id].find((x) => typeof x === "string" || typeof x === "number");
    if (code === undefined) continue;
    const name = [r.name, r.title, r.label, r.name_en].find((x) => typeof x === "string");
    out.push({
      code: String(code),
      name: typeof name === "string" ? name : String(code),
      required: r.required === true || r.is_mandatory === true || r.mandatory === true,
    });
  }
  return out;
}

function defaultSku(product: Product, variantId: number | null): string {
  const raw = variantId ? product.variants.find((v) => v.id === variantId)?.sku : product.sku;
  const base = (raw || `${product.slug || "product"}${variantId ? `-${variantId}` : ""}`).replace(/[^A-Za-z0-9._-]/g, "-");
  return base.slice(0, 64);
}

// "Sell on noon" on the product edit page. Renders nothing unless noon is
// connected for this shop (so it is invisible while the integration is off).
export default function NoonProductPanel({ product }: { product: Product }) {
  const toast = useToast();
  const [available, setAvailable] = useState(false);
  const [items, setItems] = useState<NoonListingItem[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [categoryCode, setCategoryCode] = useState("");
  const [brand, setBrand] = useState("");
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [skus, setSkus] = useState<Record<string, string>>({});
  const [barcodes, setBarcodes] = useState<Record<string, string>>({});
  const [catQuery, setCatQuery] = useState("");
  const [catOptions, setCatOptions] = useState<{ code: string; name: string }[]>([]);
  const [attrDefs, setAttrDefs] = useState<{ code: string; name: string; required?: boolean }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      product.variants.length > 0
        ? product.variants.map((v) => ({ key: String(v.id), variantId: v.id as number | null, label: v.label || v.sku || `Variant ${v.id}` }))
        : [{ key: "0", variantId: null as number | null, label: product.name }],
    [product],
  );

  function applyItems(list: NoonListingItem[]) {
    setItems(list);
    const first = list[0];
    setEnabled(list.some((i) => i.enabled));
    setCategoryCode(first?.categoryCode ?? "");
    setBrand(first?.brand ?? product.brand?.name ?? "");
    setAttributes(first?.attributes ?? {});
    const s: Record<string, string> = {};
    const b: Record<string, string> = {};
    for (const r of rows) {
      const saved = list.find((i) => (i.variantId ?? 0) === (r.variantId ?? 0));
      s[r.key] = saved?.partnerSku ?? defaultSku(product, r.variantId);
      const variantBarcode = r.variantId ? product.variants.find((v) => v.id === r.variantId)?.barcode : product.barcode;
      b[r.key] = saved?.barcode ?? variantBarcode ?? "";
    }
    setSkus(s);
    setBarcodes(b);
  }

  useEffect(() => {
    let live = true;
    // Deferred so a test that mocks @/lib/api without noon helpers stays quiet.
    Promise.resolve()
      .then(() => getNoonStatus())
      .then((s) => {
        if (!live || !s.platformEnabled || !s.featureEnabled || !s.connected) return;
        setAvailable(true);
        return getNoonListing(product.id).then((list) => live && applyItems(list));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // applyItems reads rows/product, both keyed by product.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  useEffect(() => {
    if (!available || !categoryCode) return;
    let live = true;
    getNoonCategoryAttributes(categoryCode)
      .then((res) => live && setAttrDefs(pickNoonList(res)))
      .catch(() => live && setAttrDefs([]));
    return () => {
      live = false;
    };
  }, [available, categoryCode]);

  if (!available) return null;

  async function run<T>(name: string, fn: () => Promise<T>, done: (r: T) => void) {
    setBusy(name);
    try {
      done(await fn());
    } catch (e) {
      toast(e instanceof Error ? e.message : "noon did not accept that", "error");
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    saveNoonListing(product.id, {
      enabled,
      categoryCode: categoryCode.trim() || null,
      brand: brand.trim() || null,
      attributes,
      items: rows.map((r) => ({ variantId: r.variantId, partnerSku: (skus[r.key] ?? "").trim(), barcode: barcodes[r.key]?.trim() || null })),
    });

  const review = items.find((i) => i.reviewStatus)?.reviewStatus ?? null;
  const reasons = items.flatMap((i) => i.rejectionReasons);
  const lastError = items.find((i) => i.lastError)?.lastError ?? null;

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold">Sell on noon</h2>
          <p className="mt-1 text-xs text-text-faint">
            Price and stock follow this product automatically. noon reviews new products before they go live.
          </p>
        </div>
        <Toggle checked={enabled} onChange={setEnabled} label="Sell on noon" />
      </div>

      {(review || lastError) && (
        <div className="text-sm space-y-1">
          {review && <p className={review === "rejected" ? "text-red-700 dark:text-red-400" : "text-text-secondary"}>{REVIEW_LABEL[review] ?? review}</p>}
          {reasons.length > 0 && <p className="text-xs text-red-700 dark:text-red-400">{reasons.join(". ")}</p>}
          {lastError && <p className="text-xs text-text-secondary">Last problem: {lastError}</p>}
        </div>
      )}

      {enabled && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Input
                label="noon category"
                placeholder="Search categories"
                value={catQuery}
                onChange={(e) => setCatQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  void run("cats", () => searchNoonCategories(catQuery.trim()), (r) => setCatOptions(pickNoonList(r)));
                }}
              />
              {categoryCode && (
                <p className="mt-1 text-xs text-text-secondary">
                  Selected: <span className="font-mono" dir="ltr">{categoryCode}</span>
                </p>
              )}
              {catOptions.length > 0 && (
                <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-border dark:border-white/10 text-sm">
                  {catOptions.map((c) => (
                    <li key={c.code}>
                      <button
                        type="button"
                        className="w-full text-start px-3 py-1.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                        onClick={() => {
                          setCategoryCode(c.code);
                          setCatOptions([]);
                        }}
                      >
                        {c.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Input label="Brand on noon" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </div>

          {attrDefs.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {attrDefs.slice(0, 40).map((a) => (
                <Input
                  key={a.code}
                  label={a.required ? `${a.name} (required)` : a.name}
                  value={attributes[a.code] ?? ""}
                  onChange={(e) => setAttributes((prev) => ({ ...prev, [a.code]: e.target.value }))}
                />
              ))}
            </div>
          )}

          <div className="space-y-2">
                        {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input label={rows.length > 1 ? `Partner SKU: ${r.label}` : "Partner SKU"} value={skus[r.key] ?? ""} onChange={(e) => setSkus((p) => ({ ...p, [r.key]: e.target.value }))} dir="ltr" />
                <Input label="Barcode (optional)" inputMode="numeric" value={barcodes[r.key] ?? ""} onChange={(e) => setBarcodes((p) => ({ ...p, [r.key]: e.target.value }))} dir="ltr" />
              </div>
            ))}
          </div>
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" loading={busy === "save"} onClick={() => run("save", save, (l) => { applyItems(l); toast("noon details saved"); })}>
          Save noon details
        </Button>
        {enabled && (
          <Button
            type="button"
            variant="secondary"
            loading={busy === "push"}
            onClick={() => run("push", async () => { await save(); return pushNoonProduct(product.id); }, (l) => { applyItems(l); toast("Sent to noon for review"); })}
          >
            Send to noon
          </Button>
        )}
        {items.some((i) => i.skuParent) && (
          <Button type="button" variant="secondary" loading={busy === "refresh"} onClick={() => run("refresh", () => refreshNoonProduct(product.id), applyItems)}>
            Check review status
          </Button>
        )}
      </div>
    </Card>
  );
}
