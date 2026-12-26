"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  createProduct,
  duplicateProduct,
  getShop,
  listBrands,
  listTaxClasses,
  listCollections,
  listIngredientCategories,
  listIngredients,
  listOutlets,
  updateProduct,
  updateProductAvailability,
  listProductTags,
  checkProductSlug,
} from "@/lib/api";
import { addTagTo } from "@/lib/product-tags";
import type { HandleStatus } from "@/components/SearchEngineListingCard";
import { commitStockChanges } from "@/lib/stock";
import {
  PRODUCT_STATUS_LABELS,
  type Brand,
  type TaxClass,
  type Collection,
  type Ingredient,
  type IngredientCategory,
  type Product,
  type ProductAdditionalInfoBlock,
  type StockByOutlet,
  type WeightUnit,
} from "@/lib/types";
import type { GalleryImage } from "@/components/ProductMediaGallery";
import type { AttributeDraft } from "@/components/AttributesSection";
import type { FaqDraft } from "@/components/FaqsSection";
import type { RecipeRowDraft } from "@/components/IngredientRecipeEditor";
import { useToast } from "@/components/ui/Toast";
import { useArabicEditor } from "@/lib/useArabicEditor";
import { useMetafieldEditor } from "@/lib/useMetafieldEditor";

export const PRODUCT_STATUSES = Object.keys(PRODUCT_STATUS_LABELS);

// Which wizard step a validated field lives on — used to jump the user back
// to the earliest step containing an error when the final submit fails
// validation for a field that isn't visible on the current step (e.g. SKU
// missing while reviewing Step 3).
export const FIELD_STEP: Record<string, number> = {
  name: 0,
  image: 0,
  sku: 1,
  price: 1,
  giftCardDenominations: 1,
  recipe: 1,
  collections: 2,
};

// All product-form state and save logic, unchanged from the pre-wizard
// single-page form — only the JSX presentation was split into steps.
export function useProductForm(initialProduct: Product | undefined) {
  const router = useRouter();
  const toast = useToast();
  const [product, setProduct] = useState<Product | undefined>(initialProduct);
  const isEdit = !!product;

  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [status, setStatus] = useState(product?.status ?? "Available");
  const [images, setImages] = useState<GalleryImage[]>(
    product?.images.length
      ? product.images.map((i) => ({ url: i.url, order: i.order, alt: i.alt ?? null }))
      : product?.thumbnail
        ? [{ url: product.thumbnail, order: 0 }]
        : [],
  );

  const [price, setPrice] = useState(product?.price ?? "");
  const [compareAtPrice, setCompareAtPrice] = useState(product?.compareAtPrice ?? "");
  // "New" badge (stakeholder #6). newUntil is a 'YYYY-MM-DD' string bound
  // to an <input type="date">; "" means no expiry.
  const [isNew, setIsNew] = useState(product?.isNew ?? false);
  const [newUntil, setNewUntil] = useState(product?.newUntil ?? "");
  // Estimated-delivery-time override (PDP "Delivered in X" line) — off by
  // default means "use the shop default"; deliveryTimeValue/Unit only ever
  // reach the submit payload while deliveryTimeOverride is on. A single
  // value (From === To), not a range — ranges stay a shop-default-only
  // capability.
  const [deliveryTimeOverride, setDeliveryTimeOverride] = useState(
    product?.estimatedDeliveryTimeFrom != null,
  );
  const [deliveryTimeValue, setDeliveryTimeValue] = useState(product?.estimatedDeliveryTimeFrom ?? 30);
  const [deliveryTimeUnit, setDeliveryTimeUnit] = useState<"minutes" | "hours" | "days">(
    product?.estimatedDeliveryTimeUnit ?? "minutes",
  );
  // Minutes. null = nothing beyond the shop's own notice.
  const [leadMinutes, setLeadMinutes] = useState<number | null>(product?.leadMinutes || null);
  const [costPrice, setCostPrice] = useState("");
  const [chargeTax, setChargeTax] = useState(product?.chargeTax ?? true);
  const [isCheckoutAddon, setIsCheckoutAddon] = useState(product?.isCheckoutAddon ?? false);
  const [isGiftCard, setIsGiftCard] = useState(product?.isGiftCard ?? false);
  const [giftCardDenominations, setGiftCardDenominations] = useState<number[]>(
    product?.giftCardDenominations ?? [],
  );
  const [denominationDraft, setDenominationDraft] = useState("");

  const [trackInventory, setTrackInventory] = useState(product?.trackInventory ?? false);
  const [continueSellingOutOfStock, setContinueSellingOutOfStock] = useState(
    product?.continueSellingOutOfStock ?? false,
  );
  const [usesIngredients, setUsesIngredients] = useState(product?.usesIngredients ?? false);
  const [sku, setSku] = useState(product?.sku ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");

  const [physicalProduct, setPhysicalProduct] = useState(product?.physicalProduct ?? true);
  const [weight, setWeight] = useState(product?.weight ?? "");
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(product?.weightUnit ?? "kg");
  const [dimensions, setDimensions] = useState(product?.dimensions ?? "");

  const [vendor, setVendor] = useState(product?.vendor ?? "");
  const [productType, setProductType] = useState(product?.productType ?? "");
  const [tags, setTags] = useState<string[]>(product?.tags ?? []);
  const [tagError, setTagError] = useState<string | null>(null);
  // The shop's existing tags, for autocomplete. Empty until loaded or on failure.
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    listProductTags()
      .then((rows) => {
        if (!cancelled) setTagSuggestions(rows.map((r) => r.name));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [tagDraft, setTagDraft] = useState("");

  const [slug, setSlug] = useState(product?.slug ?? "");
  // "Create a URL redirect from the old handle": on by default.
  const [createRedirect, setCreateRedirect] = useState(true);
  // The answer is stored with the handle it is about, so a stale answer (or
  // the product's own saved handle) simply reads as "idle".
  const [slugCheck, setSlugCheck] = useState<{ slug: string; status: HandleStatus } | null>(null);
  const trimmedSlug = slug.trim();
  const slugStatus: HandleStatus =
    trimmedSlug && trimmedSlug !== product?.slug && slugCheck?.slug === trimmedSlug
      ? slugCheck.status
      : { kind: "idle" };
  useEffect(() => {
    if (!trimmedSlug || trimmedSlug === product?.slug) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      checkProductSlug(trimmedSlug, product?.id)
        .then((r) => {
          if (cancelled) return;
          setSlugCheck({
            slug: trimmedSlug,
            status: r.available ? { kind: "available" } : { kind: "taken", suggestion: r.suggestion },
          });
        })
        .catch(() => {});
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmedSlug, product?.slug, product?.id]);
  const [metaTitle, setMetaTitle] = useState(product?.metaTitle ?? "");
  const [metaDescription, setMetaDescription] = useState(product?.metaDescription ?? "");
  const [collectionIds, setCollectionIds] = useState<Set<number>>(
    new Set(product?.collections.map((c) => c.id) ?? []),
  );

  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [brandId, setBrandId] = useState<number | null>(product?.brand?.id ?? null);
  // Shop-defined custom fields (Settings > Custom fields). Saved right after the
  // product itself, only the ones that changed.
  const metafields = useMetafieldEditor("product", product?.id ?? null);
  const arabic = useArabicEditor("product", product?.id ?? null);
  const [taxClasses, setTaxClasses] = useState<TaxClass[]>([]);
  // null means "use the shop default", which is a real choice, not an empty one.
  const [taxClassId, setTaxClassId] = useState<number | null>(
    product?.taxClassId ?? null,
  );
  const [productEditorMode, setProductEditorMode] = useState<"simple" | "advanced">("simple");
  const [showVariants, setShowVariants] = useState(product?.showVariants ?? false);
  const [showAttributes, setShowAttributes] = useState(product?.showAttributes ?? false);
  const [showFaqs, setShowFaqs] = useState(product?.showFaqs ?? false);
  const [attributes, setAttributes] = useState<AttributeDraft[]>(
    product?.attributes.map((a) => ({ name: a.name, value: a.value, order: a.order })) ?? [],
  );
  const [faqs, setFaqs] = useState<FaqDraft[]>(
    product?.faqs.map((f) => ({ question: f.question, answer: f.answer, order: f.order })) ?? [],
  );
  const [additionalInfo, setAdditionalInfo] = useState<ProductAdditionalInfoBlock[]>(
    product?.additionalInfo ?? [],
  );
  const [stockRows, setStockRows] = useState<StockByOutlet[]>([]);
  const [stockValues, setStockValues] = useState<Record<number, string>>({});
  const [ingredientsList, setIngredientsList] = useState<Ingredient[]>([]);
  const [ingredientCategories, setIngredientCategories] = useState<IngredientCategory[]>([]);
  const [recipeRows, setRecipeRows] = useState<RecipeRowDraft[]>(
    product?.ingredients.map((i) => ({ ingredientId: i.ingredientId, quantityPerUnit: String(i.quantityPerUnit) })) ??
      [],
  );
  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    listCollections()
      .then(setCollections)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load collections"));
    listBrands()
      .then(setBrands)
      .catch(() => {});
    listTaxClasses()
      .then(setTaxClasses)
      .catch(() => {});
    getShop()
      .then((s) => {
        setProductEditorMode(s.productEditorMode ?? "simple");
        // Only a brand-new product picks up the shop's mode as its starting
        // point — an existing product keeps whatever was already saved for
        // it (see the showVariants/etc. initial state above), regardless of
        // what the shop's current mode is.
        if (!product) {
          const advancedDefault = s.productEditorMode === "advanced";
          setShowVariants(advancedDefault);
          setShowAttributes(advancedDefault);
          setShowFaqs(advancedDefault);
        }
      })
      .catch(() => {});
    listIngredients()
      .then(setIngredientsList)
      .catch(() => {});
    listIngredientCategories()
      .then(setIngredientCategories)
      .catch(() => {});
    listOutlets()
      .then((outlets) => {
        const byId = new Map((product?.stockByOutlet ?? []).map((r) => [r.outletId, r.stockQuantity]));
        setStockRows(
          outlets.map((o) => ({ outletId: o.id, outletName: o.name, stockQuantity: byId.get(o.id) ?? 0 })),
        );
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleCollection(id: number) {
    setCollectionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addTag(value?: string) {
    const result = addTagTo(tags, value ?? tagDraft);
    setTagError(result.error);
    if (result.error) return;
    setTags(result.tags);
    setTagDraft("");
  }

  function removeTag(tag: string) {
    setTags((t) => t.filter((x) => x !== tag));
  }

  function addDenomination() {
    const value = Number(denominationDraft);
    if (!Number.isFinite(value) || value <= 0 || giftCardDenominations.includes(value)) return;
    setGiftCardDenominations((d) => [...d, value].sort((a, b) => a - b));
    setDenominationDraft("");
  }

  function removeDenomination(value: number) {
    setGiftCardDenominations((d) => d.filter((x) => x !== value));
  }

  // Gate for the wizard's Step 1 "Next" button — only Title is required to
  // advance. The full set of required fields (name/sku/price/image/collection)
  // is still enforced at final submit time, unchanged from the old form.
  function validateStep1(): boolean {
    if (!name.trim()) {
      setFieldErrors((prev) => ({ ...prev, name: "Name is required" }));
      return false;
    }
    setFieldErrors((prev) => {
      if (!("name" in prev)) return prev;
      const rest = { ...prev };
      delete rest.name;
      return rest;
    });
    return true;
  }

  // Returns the field errors from the same validation the old single-page
  // form always ran at submit — unchanged. Callers use FIELD_STEP to decide
  // whether to jump the wizard back to an earlier step when one of these
  // fails on a field not visible on the current step.
  function validateAll(): Record<string, string> {
    const nextFieldErrors: Record<string, string> = {};
    if (!name.trim()) nextFieldErrors.name = "Name is required";
    if (isGiftCard) {
      if (giftCardDenominations.length === 0) {
        nextFieldErrors.giftCardDenominations = "Add at least one denomination";
      }
    } else {
      if (!sku.trim()) nextFieldErrors.sku = "SKU is required";
      if (!price) nextFieldErrors.price = "Price is required";
    }
    if (images.length === 0) nextFieldErrors.image = "At least one image is required";
    if (collectionIds.size === 0) nextFieldErrors.collections = "Select at least one collection";
    if (usesIngredients && recipeRows.filter((r) => Number(r.quantityPerUnit) > 0).length === 0) {
      nextFieldErrors.recipe = "Add at least one ingredient, or turn Recipe off";
    }
    return nextFieldErrors;
  }

  async function handleSubmit(): Promise<{ ok: boolean; fieldErrors: Record<string, string> }> {
    const nextFieldErrors = validateAll();
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      setError(null);
      return { ok: false, fieldErrors: nextFieldErrors };
    }

    const metafieldError = metafields.validate();
    if (metafieldError) {
      toast(metafieldError, "error");
      return { ok: false, fieldErrors: {} };
    }

    setError(null);
    setSaving(true);
    try {
      const sortedImages = [...images].sort((a, b) => a.order - b.order);
      // The backend's price/sku columns are still required (@IsPositive/
      // @IsNotEmpty) even for a gift card, per its own "product's own price
      // is a placeholder — the real amount is whichever denomination the
      // shopper picked" comment (ProductsService.resolveOrderItems). The
      // Price/SKU fields are hidden from this form for a gift card, so
      // auto-fill something valid rather than surfacing fields the merchant
      // never sees a reason to fill in.
      const giftCardPricePlaceholder = giftCardDenominations[0] ?? 1;
      const giftCardSkuPlaceholder = `GIFTCARD-${Date.now()}`;
      const payload = {
        name,
        sku: isGiftCard ? sku || giftCardSkuPlaceholder : sku,
        barcode: barcode || undefined,
        description: description || undefined,
        price: isGiftCard ? giftCardPricePlaceholder : Number(price),
        compareAtPrice: compareAtPrice ? Number(compareAtPrice) : undefined,
        costPrice: costPrice ? Number(costPrice) : undefined,
        isNew,
        // "" → null on edit (explicit clear); the backend leaves the column
        // untouched only when the key is absent, so always send it.
        newUntil: newUntil || null,
        // All three sent together (or all null) — the backend rejects a
        // partial triple. Always sent so toggling the override off actually
        // clears a previously-saved value on edit.
        estimatedDeliveryTimeFrom: deliveryTimeOverride ? deliveryTimeValue : null,
        estimatedDeliveryTimeTo: deliveryTimeOverride ? deliveryTimeValue : null,
        estimatedDeliveryTimeUnit: deliveryTimeOverride ? deliveryTimeUnit : null,
        // 0 clears it.
        ...(leadMinutes || product?.leadMinutes ? { leadMinutes: leadMinutes ?? 0 } : {}),
        chargeTax,
        isCheckoutAddon,
        isGiftCard,
        giftCardDenominations: isGiftCard ? giftCardDenominations : undefined,
        showVariants,
        showAttributes,
        showFaqs,
        thumbnail: sortedImages[0].url,
        images: sortedImages,
        attributes: attributes
          .filter((a) => a.name.trim() && a.value.trim())
          .map((a, i) => ({ name: a.name.trim(), value: a.value.trim(), order: i })),
        faqs: faqs
          .filter((f) => f.question.trim() && f.answer.trim())
          .map((f, i) => ({ question: f.question.trim(), answer: f.answer.trim(), order: i })),
        additionalInfo: additionalInfo.filter((b) => b.title.trim()),
        trackInventory,
        continueSellingOutOfStock,
        usesIngredients,
        physicalProduct,
        weight: physicalProduct && weight ? Number(weight) : undefined,
        weightUnit,
        dimensions: physicalProduct ? dimensions || undefined : undefined,
        vendor: vendor || undefined,
        productType: productType || undefined,
        brandId,
        taxClassId,
        tags,
        collectionIds: [...collectionIds],
        slug: slug || undefined,
        ...(isEdit && product && slug && slug !== product.slug ? { createRedirect } : {}),
        metaTitle: metaTitle || undefined,
        metaDescription: metaDescription || undefined,
        ingredients: recipeRows
          .filter((r) => Number(r.quantityPerUnit) > 0)
          .map((r) => ({ ingredientId: r.ingredientId, quantityPerUnit: Number(r.quantityPerUnit) })),
      };

      let saved: Product;
      if (isEdit && product) {
        saved = await updateProduct(product.id, payload);
        if (status !== product.status) {
          saved = await updateProductAvailability(product.id, status);
        }
        toast(`"${name}" updated`);
      } else {
        saved = await createProduct({ ...payload, status });
        toast(`"${name}" created`);
      }

      if (trackInventory && !usesIngredients) {
        await commitStockChanges(stockRows, stockValues, { productId: saved.id });
      }

      try {
        await metafields.save(saved.id);
        await arabic.save();
      } catch (err) {
        // The product itself is already saved; land on its edit page (not the
        // list) so a retry updates it instead of trying to create it again.
        toast(
          `Product saved, but custom fields or Arabic were not: ${err instanceof Error ? err.message : "unknown error"}`,
          "error",
        );
        router.push(`/products/${saved.id}/edit`);
        return { ok: true, fieldErrors: {} };
      }

      router.push("/products");
      return { ok: true, fieldErrors: {} };
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save product", "error");
      return { ok: false, fieldErrors: {} };
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicate() {
    if (!product) return;
    setDuplicating(true);
    try {
      const copy = await duplicateProduct(product.id);
      toast(`Duplicated "${product.name}"`);
      router.push(`/products/${copy.id}/edit`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to duplicate product", "error");
    } finally {
      setDuplicating(false);
    }
  }

  return {
    router,
    product,
    isEdit,
    name, setName,
    description, setDescription,
    status, setStatus,
    images, setImages,
    price, setPrice,
    compareAtPrice, setCompareAtPrice,
    isNew, setIsNew,
    newUntil, setNewUntil,
    deliveryTimeOverride, setDeliveryTimeOverride,
    deliveryTimeValue, setDeliveryTimeValue,
    deliveryTimeUnit, setDeliveryTimeUnit,
    costPrice, setCostPrice,
    chargeTax, setChargeTax,
    isCheckoutAddon, setIsCheckoutAddon,
    isGiftCard, setIsGiftCard,
    giftCardDenominations, setGiftCardDenominations,
    denominationDraft, setDenominationDraft, addDenomination, removeDenomination,
    trackInventory, setTrackInventory,
    continueSellingOutOfStock, setContinueSellingOutOfStock,
    usesIngredients, setUsesIngredients,
    sku, setSku,
    barcode, setBarcode,
    physicalProduct, setPhysicalProduct,
    weight, setWeight,
    weightUnit, setWeightUnit,
    leadMinutes, setLeadMinutes,
    dimensions, setDimensions,
    vendor, setVendor,
    productType, setProductType,
    tags, tagDraft, setTagDraft, addTag, removeTag, tagError, tagSuggestions,
    slug, setSlug, slugStatus, createRedirect, setCreateRedirect,
    metaTitle, setMetaTitle,
    metaDescription, setMetaDescription,
    collectionIds, toggleCollection,
    collections, setCollections,
    brands, setBrands,
    brandId, setBrandId,
    metafields,
    arabic,
    taxClasses, setTaxClasses,
    taxClassId, setTaxClassId,
    productEditorMode,
    showVariants, setShowVariants,
    showAttributes, setShowAttributes,
    showFaqs, setShowFaqs,
    attributes, setAttributes,
    faqs, setFaqs,
    additionalInfo, setAdditionalInfo,
    stockRows,
    stockValues, setStockValues,
    ingredientsList,
    ingredientCategories,
    recipeRows, setRecipeRows,
    saving,
    duplicating,
    error,
    fieldErrors, setFieldErrors,
    validateStep1,
    validateAll,
    handleSubmit,
    handleDuplicate,
    setProduct,
  };
}

export type ProductFormState = ReturnType<typeof useProductForm>;
