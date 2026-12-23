"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import Toggle from "@/components/ui/Toggle";
import Combobox from "@/components/ui/Combobox";
import MultiCombobox from "@/components/ui/MultiCombobox";
import Select from "@/components/ui/Select";
import Modal from "@/components/ui/Modal";
import Thumbnail from "@/components/ui/Thumbnail";
import VariantsSection from "@/components/VariantsSection";
import AttributesSection from "@/components/AttributesSection";
import FaqsSection from "@/components/FaqsSection";
import AdditionalInfoSection from "@/components/AdditionalInfoSection";
import NoonProductPanel from "@/components/noon/NoonProductPanel";
import ImageDropzone from "@/components/ui/ImageDropzone";
import { useToast } from "@/components/ui/Toast";
import {
  createBrand,
  createCollection,
  resolveImageUrl,
  uploadBrandImage,
} from "@/lib/api";
import {
  PRODUCT_STATUS_LABELS,
  buildCollectionTree,
  flattenCollectionTree,
} from "@/lib/types";
import { PRODUCT_STATUSES, type ProductFormState } from "@/lib/useProductForm";
import { useShopCurrency } from "@/lib/useShopCurrency";
import { MetafieldsSection } from "@/components/MetafieldsFields";
import Money from "@/components/Money";
import SearchEngineListingCard from "@/components/SearchEngineListingCard";
import ProductTagsField from "@/components/ProductTagsField";
import { slugifyText } from "@/lib/slugify";
import { useStorefrontBaseUrl } from "@/lib/useStorefrontBaseUrl";

// Rich-text description as one line of plain text, for the search preview.
function plainText(html: string | null | undefined): string {
  return (html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export default function ProductFormStepOrganization({
  form,
  hideFeatureSections,
  only,
}: {
  form: ProductFormState;
  // Advanced mode renders Variants/Attributes/FAQs as their own top-level
  // anchor sections above this one (see ProductForm.tsx) — set this so they
  // aren't rendered twice.
  hideFeatureSections?: boolean;
  // A phone asks for these in three short steps.
  only?: "organize" | "options" | "publish";
}) {
  const organize = !only || only === "organize";
  const options = !only || only === "options";
  const publish = !only || only === "publish";
  const currency = useShopCurrency();
  const storefrontBase = useStorefrontBaseUrl();
  const toast = useToast();
  const sortedImages = [...form.images].sort((a, b) => a.order - b.order);

  const collectionOptions = flattenCollectionTree(
    buildCollectionTree(form.collections ?? []),
  ).map((c) => ({ value: String(c.id), label: c.name, depth: c.depth }));
  const brandOptions = form.brands.map((b) => ({
    value: String(b.id),
    label: b.name,
  }));

  // Inline "create new" from inside the selectors — happens in a modal so
  // the product form never unmounts and unsaved edits survive.
  const [creating, setCreating] = useState<"collection" | "brand" | null>(null);
  const [newName, setNewName] = useState("");
  const [newBrandLogo, setNewBrandLogo] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);

  function openCreate(kind: "collection" | "brand") {
    setNewName("");
    setNewBrandLogo(null);
    setCreating(kind);
  }

  async function saveNew() {
    const name = newName.trim();
    if (!name) return;
    setSavingNew(true);
    try {
      if (creating === "collection") {
        const created = await createCollection({ name });
        form.setCollections([...(form.collections ?? []), created]);
        form.toggleCollection(created.id);
      } else {
        const created = await createBrand({ name, logoUrl: newBrandLogo });
        form.setBrands([...form.brands, created]);
        form.setBrandId(created.id);
      }
      setCreating(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create", "error");
    } finally {
      setSavingNew(false);
    }
  }

  async function handleBrandLogoUpload(file: File) {
    try {
      const { url } = await uploadBrandImage(file);
      setNewBrandLogo(url);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Upload failed", "error");
    }
  }

  return (
    <>
      {publish && (
      <Card className="flex items-center gap-3">
        <Thumbnail src={sortedImages[0]?.url} size="size-14" />
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{form.name || "Untitled product"}</p>
          <p className="text-sm text-text-muted">{form.price ? <Money amount={form.price} currency={currency} /> : "No price set"}</p>
        </div>
      </Card>
      )}

      {organize && (
      <Card className="space-y-4">
        <h3 className="text-sm font-semibold">Organization</h3>
        <div>
          <MultiCombobox
            label="Collections"
            options={collectionOptions}
            value={[...form.collectionIds].map(String)}
            onChange={(next) => {
              const nextSet = new Set(next.map(Number));
              // Reconcile against the form's Set via its own toggle.
              for (const id of nextSet) if (!form.collectionIds.has(id)) form.toggleCollection(id);
              for (const id of form.collectionIds) if (!nextSet.has(id)) form.toggleCollection(id);
            }}
            placeholder="Select collections"
            searchPlaceholder="Search collections"
            emptyText="No collections yet"
            onCreateNew={() => openCreate("collection")}
            createLabel="Create new collection"
          />
          {form.fieldErrors.collections && (
            <p className="mt-1.5 text-xs text-red-600 dark:text-red-400" role="alert">
              {form.fieldErrors.collections}
            </p>
          )}
        </div>
        <div>
          <MultiCombobox
            single
            label="Brand"
            options={brandOptions}
            value={form.brandId ? [String(form.brandId)] : []}
            onChange={(next) => form.setBrandId(next[0] ? Number(next[0]) : null)}
            placeholder="No brand"
            searchPlaceholder="Search brands"
            emptyText="No brands yet"
            onCreateNew={() => openCreate("brand")}
            createLabel="Create new brand"
          />
        </div>
        <div>
          <Select
            label="Tax class"
            value={form.taxClassId === null ? "" : String(form.taxClassId)}
            onChange={(e) =>
              form.setTaxClassId(e.target.value ? Number(e.target.value) : null)
            }
            tooltip="Controls the VAT treatment for this product. Leave on the shop default unless this item is zero rated or exempt."
          >
            {/* An empty value is "use the shop default", not "no tax". */}
            <option value="">Shop default</option>
            {form.taxClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.type === "standard" ? ` (${Number(c.rate)}%)` : ""}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label="Type" value={form.productType} onChange={(e) => form.setProductType(e.target.value)} />
          <Input label="Vendor" value={form.vendor} onChange={(e) => form.setVendor(e.target.value)} />
        </div>
        <ProductTagsField form={form} />

        {/* "New" badge (stakeholder #6). Storefront cards show a NEW badge
            while this is on and the optional expiry has not passed (checked
            in the shop's timezone server-side). */}
        <div>
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-text-secondary dark:text-zinc-400">
              Mark as new
              <span className="block text-xs font-normal text-text-faint">
                Shows a &ldquo;NEW&rdquo; badge on storefront product cards.
              </span>
            </label>
            <Toggle checked={form.isNew} onChange={form.setIsNew} />
          </div>
          {form.isNew && (
            <div className="mt-3">
              <Input
                type="date"
                label="New until (optional)"
                value={form.newUntil ?? ""}
                onChange={(e) => form.setNewUntil(e.target.value)}
              />
              {form.newUntil && form.newUntil < new Date().toISOString().slice(0, 10) ? (
                <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-500">
                  This date has passed, so the badge is no longer showing. Clear the
                  date or pick a later one to show it again.
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-text-faint">
                  Leave blank to keep the badge until you turn this off.
                </p>
              )}
            </div>
          )}
        </div>
      </Card>
      )}

      {options && !hideFeatureSections && (
        <>
          <VariantsSection
            product={form.product ?? null}
            enabled={form.showVariants}
            defaultOpen={form.productEditorMode !== "advanced"}
            onEnable={() => form.setShowVariants(true)}
            onDisable={() => form.setShowVariants(false)}
            onProductUpdate={form.setProduct}
            images={form.images}
            onImagesChange={form.setImages}
          />

          <AttributesSection
            attributes={form.attributes}
            onChange={form.setAttributes}
            enabled={form.showAttributes}
            defaultOpen={form.productEditorMode !== "advanced"}
            onEnable={() => form.setShowAttributes(true)}
            onDisable={() => form.setShowAttributes(false)}
          />

          <FaqsSection
            faqs={form.faqs}
            onChange={form.setFaqs}
            enabled={form.showFaqs}
            defaultOpen={form.productEditorMode !== "advanced"}
            onEnable={() => form.setShowFaqs(true)}
            onDisable={() => form.setShowFaqs(false)}
          />
        </>
      )}

      {publish && (
      <SearchEngineListingCard
        title={form.metaTitle}
        onTitleChange={form.setMetaTitle}
        description={form.metaDescription}
        onDescriptionChange={form.setMetaDescription}
        fallbackTitle={form.name}
        fallbackDescription={plainText(form.description)}
        baseUrl={storefrontBase}
        handle={{
          value: form.slug,
          onChange: form.setSlug,
          placeholder: form.isEdit ? undefined : slugifyText(form.name),
          prefix: "products/",
          status: form.slugStatus,
          onUseSuggestion: form.setSlug,
          redirect:
            form.isEdit &&
            form.product?.status === "Available" &&
            form.product.slug &&
            form.slug &&
            form.slug !== form.product.slug
              ? {
                  checked: form.createRedirect,
                  onChange: form.setCreateRedirect,
                  fromPath: `/products/${form.product.slug}`,
                }
              : undefined,
        }}
      />
      )}

      {publish && (
      <Card>
        <Combobox
          label="Status"
          value={form.status}
          onChange={(value) => form.setStatus(value)}
          options={PRODUCT_STATUSES.map((s) => ({ value: s, label: PRODUCT_STATUS_LABELS[s] }))}
        />
      </Card>
      )}

      {/* Not gated by hideFeatureSections/productEditorMode — unlike
          Variants/Attributes/FAQs, this has no separate advanced-mode
          anchor elsewhere, so it always renders exactly once here. */}
      {options && <AdditionalInfoSection blocks={form.additionalInfo} onChange={form.setAdditionalInfo} />}

      {/* Shop-defined custom fields. Rendered in both editor modes (this step
          is shared); absent entirely until the shop defines a product field. */}
      {options && form.metafields.defs.length > 0 && (
        <Card>
          <MetafieldsSection editor={form.metafields} />
        </Card>
      )}

      {/* noon marketplace listing: renders nothing unless noon is connected. */}
      {publish && form.product && <NoonProductPanel product={form.product} />}

      {creating && (
        <Modal
          size="sm"
          title={creating === "collection" ? "New collection" : "New brand"}
          onClose={() => setCreating(null)}
        >
          {(requestClose) => (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveNew();
              }}
              className="space-y-4"
            >
              <Input
                label="Name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                required
              />
              {creating === "brand" && (
                <ImageDropzone
                  label="Logo (optional)"
                  preview={resolveImageUrl(newBrandLogo)}
                  onFileSelected={(file) => void handleBrandLogoUpload(file)}
                />
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={requestClose}>
                  Cancel
                </Button>
                <Button type="submit" loading={savingNew} disabled={!newName.trim()}>
                  Create
                </Button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}
