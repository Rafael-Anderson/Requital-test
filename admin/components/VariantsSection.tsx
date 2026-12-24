"use client";

import { useState } from "react";
import { Pencil, Plus, X } from "lucide-react";
import { resolveImageUrl, updateProductOptions } from "@/lib/api";
import type { Product, ProductVariant } from "@/lib/types";
import Button from "@/components/ui/Button";
import ColorPicker from "@/components/ui/ColorPicker";
import Input from "@/components/ui/Input";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import Thumbnail from "@/components/ui/Thumbnail";
import { useToast } from "@/components/ui/Toast";
import VariantEditModal from "@/components/VariantEditModal";
import ProductFeatureSection from "@/components/ProductFeatureSection";
import type { GalleryImage } from "@/components/ProductMediaGallery";
import Tooltip from "@/components/ui/Tooltip";
import { useShopCurrency } from "@/lib/useShopCurrency";
import Money from "@/components/Money";

interface OptionDraft {
  name: string;
  values: string[];
  // #rrggbb by value, for the values that have one.
  colors: Record<string, string>;
}

const MAX_OPTIONS = 3;

function fromProduct(product: Product): OptionDraft[] {
  return product.options.map((o) => ({ name: o.name, values: o.values.map((v) => v.value), colors: Object.fromEntries(o.values.flatMap((v) => (v.color ? [[v.value, v.color]] : []))) }));
}

// Options only exist against a real product id (PUT /products/:id/options),
// so the real editor is edit-mode only — a new, unsaved product shows a note
// instead once this section is enabled. `enabled` is this product's own
// showVariants flag (see useProductForm) — a per-product opt-in that
// replaced the old shop-wide productVariantsEnabled toggle.
export default function VariantsSection({
  product,
  enabled,
  defaultOpen,
  onEnable,
  onDisable,
  onProductUpdate,
  images,
  onImagesChange,
}: {
  product: Product | null;
  enabled: boolean;
  defaultOpen: boolean;
  onEnable: () => void;
  onDisable: () => void;
  onProductUpdate: (product: Product) => void;
  // The live Media gallery being edited above, not product.images — a
  // newly-added image is real (already uploaded, has a url) as soon as it's
  // added here, but doesn't get a productimage row (and therefore an id)
  // until the whole product is next saved. The variant image picker reads
  // from this instead of the stale product.images prop so a just-added
  // image shows up immediately, and resolves/persists its id on demand
  // when actually assigned (see VariantEditModal).
  images: GalleryImage[];
  onImagesChange: (images: GalleryImage[]) => void;
}) {
  const toast = useToast();
  const currency = useShopCurrency();
  const [options, setOptions] = useState<OptionDraft[]>(product ? fromProduct(product) : []);
  const [valueDraft, setValueDraft] = useState<Record<number, string>>({});
  // Options whose colour pickers were opened by hand; one that is about colour, or
  // already has a colour, always shows them.
  const [coloring, setColoring] = useState<ReadonlySet<number>>(new Set());
  const showColors = (o: OptionDraft, index: number) =>
    coloring.has(index) || Object.keys(o.colors).length > 0 || /colou?r|shade/i.test(o.name);
  const [saving, setSaving] = useState(false);
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(null);

  if (!enabled || !product) {
    return (
      <ProductFeatureSection
        title="Variants"
        addLabel="Add variants"
        enabled={enabled}
        defaultOpen={defaultOpen}
        onEnable={onEnable}
        onDisable={onDisable}
      >
        <p className="text-sm text-text-muted">Save the product first to add options like size or color.</p>
      </ProductFeatureSection>
    );
  }

  function addOption() {
    if (options.length >= MAX_OPTIONS) return;
    setOptions((o) => [...o, { name: "", values: [], colors: {} }]);
  }

  function removeOption(index: number) {
    setOptions((o) => o.filter((_, i) => i !== index));
  }

  function renameOption(index: number, name: string) {
    setOptions((o) => o.map((opt, i) => (i === index ? { ...opt, name } : opt)));
  }

  // "Red, Blue, White" + Enter adds three values, not one literal string
  // containing commas — split first, trim each piece, drop empties (a
  // trailing/doubled comma shouldn't create a blank value), then dedupe
  // against what's already there. A plain single value with no comma at
  // all still goes through the same path unchanged.
  function addValue(index: number) {
    const parts = [
      ...new Set(
        (valueDraft[index] ?? "")
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];
    if (parts.length === 0) return;
    setOptions((o) =>
      o.map((opt, i) => {
        if (i !== index) return opt;
        const additions = parts.filter((v) => !opt.values.includes(v));
        return additions.length > 0 ? { ...opt, values: [...opt.values, ...additions] } : opt;
      }),
    );
    setValueDraft((v) => ({ ...v, [index]: "" }));
  }

  function removeValue(index: number, value: string) {
    setOptions((o) => o.map((opt, i) => (i === index ? { ...opt, values: opt.values.filter((v) => v !== value) } : opt)));
  }

  function setColor(index: number, value: string, color: string | null) {
    setOptions((o) =>
      o.map((opt, i) => {
        if (i !== index) return opt;
        const colors = { ...opt.colors };
        if (color) colors[value] = color;
        else delete colors[value];
        return { ...opt, colors };
      }),
    );
  }

  // Arrow function (not a hoisted function declaration) so TS keeps the
  // `product` non-null narrowing from the guard above inside this closure.
  const handleSaveOptions = async () => {
    const cleaned = options.map((o) => ({ name: o.name.trim(), values: o.values, colors: o.values.map((v) => o.colors[v] ?? "") })).filter((o) => o.name);
    setSaving(true);
    try {
      const updated = await updateProductOptions(product.id, cleaned);
      onProductUpdate(updated);
      setOptions(fromProduct(updated));
      toast("Options saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save options", "error");
    } finally {
      setSaving(false);
    }
  };

  const totalVariants = options.reduce((n, o) => n * Math.max(o.values.length, 1), options.length > 0 ? 1 : 0);

  return (
    <ProductFeatureSection
      title="Variants"
      addLabel="Add variants"
      enabled
      defaultOpen={defaultOpen}
      onEnable={onEnable}
      onDisable={onDisable}
    >
      <div>
        <h3 className="text-sm font-semibold mb-1">Options</h3>
        <p className="text-xs text-text-faint mb-3">
          Up to {MAX_OPTIONS} options (e.g. Size, Color). Adding or editing values regenerates the variant list below;
          variants that still match an existing combination keep their price/SKU/stock.
        </p>
        <div className="space-y-3">
          {options.map((option, index) => (
            <div key={index} className="rounded-lg border border-border dark:border-white/10 p-3">
              <div className="flex items-center gap-2 mb-2">
                <div className="flex-1">
                  <Input
                    label="Option name"
                    value={option.name}
                    onChange={(e) => renameOption(index, e.target.value)}
                    placeholder="e.g. Size"
                  />
                </div>
                <Tooltip label="Remove this option and every variant it generates">
                  <button
                    type="button"
                    onClick={() => removeOption(index)}
                    aria-label="Remove option"
                    className="p-1.5 rounded text-text-faint hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </Tooltip>
              </div>
              <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1.5">
                Option values
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {option.values.map((value) => (
                  <span
                    key={value}
                    className="inline-flex items-center gap-1 rounded-full bg-black/5 dark:bg-white/10 px-2.5 py-1 text-xs"
                  >
                    {showColors(option, index) && (
                      <ColorPicker
                        value={option.colors[value]}
                        onChange={(hex) => setColor(index, value, hex)}
                        onClear={() => setColor(index, value, null)}
                        swatchSize="sm"
                        align="left"
                        ariaLabel={`Colour of ${value}`}
                      />
                    )}
                    {value}
                    <Tooltip label={`Remove ${value}`}>
                      <button
                        type="button"
                        onClick={() => removeValue(index, value)}
                        aria-label={`Remove ${value}`}
                        className="text-text-faint hover:text-red-600 cursor-pointer"
                      >
                        <X className="size-3" />
                      </button>
                    </Tooltip>
                  </span>
                ))}
              </div>
              {option.values.length > 0 &&
                (showColors(option, index) ? (
                  <p className="mb-2 text-xs text-text-faint">
                    Customers see these colours once your theme shows them: Product page, &quot;Choices show as&quot;, &quot;Colours and photos&quot;.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setColoring((s) => new Set(s).add(index))}
                    className="mb-2 min-h-8 max-md:min-h-11 text-xs font-medium text-accent-text hover:underline cursor-pointer dark:text-accent"
                  >
                    Add colours to these choices
                  </button>
                ))}
              <input
                type="text"
                value={valueDraft[index] ?? ""}
                onChange={(e) => setValueDraft((v) => ({ ...v, [index]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addValue(index);
                  }
                }}
                placeholder="Add a value and press Enter"
                className="w-full border border-border dark:border-white/15 rounded px-2.5 py-1.5 text-sm dark:bg-zinc-900 outline-none focus:border-accent transition-colors"
              />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 mt-3">
          <Button type="button" variant="secondary" size="sm" onClick={addOption} disabled={options.length >= MAX_OPTIONS}>
            <Plus className="size-3.5 inline -mt-0.5 me-1" />
            Add option
          </Button>
          {options.length > 0 && (
            <Button type="button" variant="primary" size="sm" onClick={handleSaveOptions} disabled={saving} loading={saving}>
              Save options
            </Button>
          )}
          {totalVariants > 0 && <span className="text-xs text-text-faint">{totalVariants} variants</span>}
        </div>
      </div>

      {product.variants.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-2">Variants</h3>
          <Table>
            <THead>
              <tr>
                <TH>Variant</TH>
                <TH className="w-24">Price</TH>
                <TH className="w-24">Available</TH>
                <TH className="w-10"></TH>
              </tr>
            </THead>
            <TBody>
              {product.variants.map((v) => (
                <TR key={v.id}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Thumbnail src={resolveImageUrl(v.imageUrl) ?? product.thumbnail} size="size-9" />
                      <span className="font-medium">{v.label}</span>
                    </div>
                  </TD>
                  <TD><Money amount={v.price ?? product.price} currency={currency} /></TD>
                  <TD className="text-text-muted">{v.stockQuantity ?? "-"}</TD>
                  <TD>
                    <Tooltip label={`Edit ${v.label}`} align="end">
                      <button
                        type="button"
                        onClick={() => setEditingVariant(v)}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label={`Edit ${v.label}`}
                      >
                        <Pencil className="size-4" />
                      </button>
                    </Tooltip>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}

      {editingVariant && (
        <VariantEditModal
          product={product}
          variant={editingVariant}
          images={images}
          onImagesChange={onImagesChange}
          onClose={() => setEditingVariant(null)}
          onSaved={(updated, refreshedImages) =>
            onProductUpdate({
              ...product,
              ...(refreshedImages ? { images: refreshedImages } : {}),
              variants: product.variants.map((v) => (v.id === updated.id ? updated : v)),
            })
          }
        />
      )}
    </ProductFeatureSection>
  );
}
