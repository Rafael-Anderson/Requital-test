"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useShop } from "@/lib/shop-context";
import { listBrands, listProducts, resolveImageUrl } from "@/lib/api";
import ProductCard from "@/components/ProductCard";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import StorefrontLoadingSkeleton from "@/components/StorefrontLoadingSkeleton";
import StorefrontErrorState from "@/components/StorefrontErrorState";
import type { Brand, CardProduct } from "@/lib/types";
import StoreImage from "@/components/StoreImage";
import { useT, msg, tn } from "@/lib/i18n";

type SortOption = "newest" | "price-asc" | "price-desc" | "name";

const SORTS: { value: SortOption; label: string }[] = [
  { value: "newest", label: msg("Newest") },
  { value: "price-asc", label: msg("Price: low to high") },
  { value: "price-desc", label: msg("Price: high to low") },
  { value: "name", label: msg("Name A–Z") },
];

function sortProducts(products: CardProduct[], sort: SortOption): CardProduct[] {
  const copy = [...products];
  switch (sort) {
    case "price-asc":
      return copy.sort((a, b) => Number(a.price) - Number(b.price));
    case "price-desc":
      return copy.sort((a, b) => Number(b.price) - Number(a.price));
    case "name":
      return copy.sort((a, b) => a.name.localeCompare(b.name));
    default:
      return copy; // backend already returns newest-first
  }
}

// Brand-filtered product listing — /[shop]/brands/[brandId]. Deliberately a
// lean cut of the /collections/[slug] page (no sub-collection nav, price
// slider, banner or description — none of which a brand has), reusing
// ProductCard + the shared shell. `brandId` is numeric because the `brand`
// table has no slug column; the Brands theme section links here by id.
export default function BrandPage() {
  const t = useT();
  const params = useParams<{ shop: string; brandId: string }>();
  const rawBrandId = Number(params.brandId);
  const validBrandId = Number.isFinite(rawBrandId);
  const brandId = validBrandId ? rawBrandId : undefined;
  const { shopSlug, shopBasePath, outlets, previewToken } = useShop();
  const outletId = outlets[0]?.id;

  const [brand, setBrand] = useState<Brand | null | undefined>(undefined);
  const [products, setProducts] = useState<CardProduct[] | null>(null);
  const [error, setError] = useState(false);
  const [sort, setSort] = useState<SortOption>("newest");

  useEffect(() => {
    if (brandId === undefined) return;
    listBrands(shopSlug, previewToken)
      .then((brands) => setBrand(brands.find((b) => b.id === brandId) ?? null))
      .catch(() => setError(true));
  }, [shopSlug, brandId, previewToken]);

  useEffect(() => {
    if (brandId === undefined) return;
    listProducts(shopSlug, outletId, undefined, undefined, previewToken, brandId)
      .then(setProducts)
      .catch(() => setProducts([]));
  }, [shopSlug, outletId, brandId, previewToken]);

  const sorted = useMemo(() => sortProducts(products ?? [], sort), [products, sort]);

  const notFound = (
    <StorefrontPageShell variant="wide">
      <nav aria-label={t("Breadcrumb")} className="text-xs text-zinc-500 mb-4">
        <Link href={shopBasePath || "/"} className="hover:underline">
          {t("Home")}
        </Link>
      </nav>
      <h1 className="text-2xl font-bold text-product-name">{t("Brand not found")}</h1>
      <p className="mt-2 text-zinc-500">{t("We couldn't find any products for this brand right now.")}</p>
    </StorefrontPageShell>
  );

  if (error) return <StorefrontErrorState variant="error" />;
  if (brandId === undefined) return notFound; // non-numeric route segment
  if (brand === undefined || products === null) return <StorefrontLoadingSkeleton />;
  if (brand === null) return notFound;

  const logo = resolveImageUrl(brand.logoUrl);

  return (
    <StorefrontPageShell variant="wide">
      <nav aria-label={t("Breadcrumb")} className="text-xs text-zinc-500 mb-4">
        <Link href={shopBasePath || "/"} className="hover:underline">
          {t("Home")}
        </Link>
        {" / "}
        <span>{brand.name}</span>
      </nav>

      <div className="flex items-center gap-3 mb-6">
        {logo && (
          <StoreImage sizes="160px" maxWidth={200} eager src={logo} alt={brand.name} className="h-10 w-auto max-w-32 object-contain" />
        )}
        <h1 className="text-[32px] font-extrabold leading-tight text-product-name">{brand.name}</h1>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-4 border-b border-stroke">
        <p className="text-sm text-zinc-500">
          {tn(sorted.length, "1 product", "{n} products", t)}
        </p>
        <label className="text-sm">
          <span className="sr-only">{t("Sort by")}</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOption)}
            className="h-10 max-md:h-11 rounded-lg border border-stroke bg-white px-3 text-sm text-foreground"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {t(s.label)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {sorted.length === 0 ? (
        <p className="text-zinc-500">{t("No products from this brand yet.")}</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6">
          {sorted.map((p) => (
            <ProductCard key={p.id} product={p} orientation="grid" />
          ))}
        </div>
      )}
    </StorefrontPageShell>
  );
}
