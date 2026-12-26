import type { Metadata } from "next";
import type { BioPageConfig, Brand, Product, Shop } from "./types";
import type { ThemeConfig } from "./theme-config-types";
import { resolveImageUrl } from "./api";
import { htmlToPlainText } from "./plain-text";
import { inLanguage } from "./i18n/address";
import { say } from "./i18n/text";

// The name a shopper knows the business by. This, never a domain or slug, is what
// the browser tab shows by default.
export function businessName(shop: Pick<Shop, "displayName" | "name">): string {
  return shop.displayName?.trim() || shop.name;
}

// A meta description from merchant text: tags stripped, whitespace collapsed,
// cut at a word boundary to fit the ~160 characters a result snippet shows.
// Empty (or missing) gives undefined so the caller's fallback applies; an
// empty string must never reach <meta name="description">.
export const META_DESCRIPTION_MAX = 160;
export function plainDescription(text: string | null | undefined, max = META_DESCRIPTION_MAX): string | undefined {
  // Entities decoded first, then tags stripped (lib/plain-text.ts), so a
  // description stored escaped ("&lt;span style=...&gt;") becomes its text.
  const plain = htmlToPlainText(text);
  if (!plain) return undefined;
  // By code point, so an emoji or other astral character is never cut in half.
  const chars = Array.from(plain);
  if (chars.length <= max) return plain;
  const cut = chars.slice(0, max - 3).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}...`;
}

// Tab titles: the home page is just the business name (or the merchant's own SEO
// title when they set one, which always wins there); every other page is
// "Page name | Business name". Next applies `template` to any descendant segment
// that sets a plain string title, so child layouts return only the page name.
// A child that must stand alone (a merchant-set bio SEO title) uses
// `{ absolute }` instead.
export function shopTitle(shop: Pick<Shop, "displayName" | "name" | "metaTitle">): Metadata["title"] {
  const name = businessName(shop);
  return { default: shop.metaTitle?.trim() || name, template: `%s | ${name}` };
}

// The tab icon, most specific first: the favicon set in Theme settings, the
// legacy shop favicon, the logo (theme logo, then business logo), else nothing.
export function resolveFaviconUrl(
  shop: Pick<Shop, "faviconUrl" | "logoUrl">,
  themeConfig?: Pick<ThemeConfig, "globalSettings"> | null,
): string | null {
  const logo = themeConfig?.globalSettings?.logo;
  return resolveImageUrl(logo?.faviconUrl || shop.faviconUrl || logo?.defaultLogoUrl || shop.logoUrl || null);
}

// Pulled out as pure functions (rather than inlined in the two
// generateMetadata call sites — [shop]/layout.tsx and
// [shop]/products/[slug]/layout.tsx) so the title/description/OG-image
// fallback chains are directly testable without rendering a route.

// The same page is reachable at several hosts (the /{slug}/... path form,
// {subdomain}.requital.io, a verified custom domain) and with arbitrary query
// strings on top. `shop.canonicalOrigin` is resolved server-side into the one
// host this shop should be indexed under (backend public/canonical-origin.ts);
// `path` is the parameter-free path within it.
//
// Returns undefined when the origin is missing rather than guessing a host: a
// canonical pointing at the wrong origin is worse than none at all, because it
// actively tells crawlers to index a URL that may not serve this content.
export function canonicalUrlFor(
  shop: Pick<Shop, "canonicalOrigin" | "language">,
  path: string,
  language = shop.language ?? "en",
): string | undefined {
  if (!shop.canonicalOrigin) return undefined;
  const full = inLanguage(path, language);
  const suffix = full === "/" ? "" : full;
  return `${shop.canonicalOrigin}${suffix}`;
}

// The canonical address, and for a shop that sells in two languages the same page in each
// (hreflang), so a search engine shows a reader the one they read. A shop in English only
// gets the canonical tag alone.
export function alternatesFor(
  shop: Pick<Shop, "canonicalOrigin" | "language" | "arabic">,
  path: string,
): NonNullable<Metadata["alternates"]> | undefined {
  const canonical = canonicalUrlFor(shop, path);
  if (!canonical) return undefined;
  if (!shop.arabic) return { canonical };
  const en = canonicalUrlFor(shop, path, "en") as string;
  const ar = canonicalUrlFor(shop, path, "ar") as string;
  return { canonical, languages: { en, ar, "x-default": shop.arabic.first ? ar : en } };
}

// Product-level metaTitle/metaDescription are already fallback-resolved
// server-side (see backend PublicService.toProductResponse) — this just
// shapes them into Next's Metadata format, including the OG image WhatsApp
// and other link-preview surfaces need to render anything at all.
// `shop` is optional so the existing call shape keeps working for a page that
// cannot resolve the shop (the PDP's own catch branch); without it the result
// is exactly what it was before canonical/price tags existed.
//
// og:price:amount / og:price:currency have no typed home in Next's Metadata
// (its OpenGraphType union has no 'product'), so they go through `other`,
// which emits them as plain <meta property>. The price passed in is the one
// actually charged, auto-discount included - a link preview quoting a price
// checkout will not honour is the same class of mis-pricing as DSC-1.
export function buildProductMetadata(
  product: Product,
  shop?: Pick<Shop, "canonicalOrigin" | "currency" | "language" | "arabic"> & Partial<Pick<Shop, "name" | "displayName">>,
  options?: { price?: number },
): Metadata {
  const t = say(shop?.language ?? "en");
  // The photo a link preview shows: the thumbnail, else the first gallery image.
  const image = resolveImageUrl(product.thumbnail || product.images?.[0]?.url || null);
  const siteName = shop?.name ? businessName({ name: shop.name, displayName: shop.displayName ?? null }) : undefined;
  const description =
    plainDescription(product.metaDescription) ??
    plainDescription(product.description) ??
    (siteName
      ? t("Buy {product} at {shop}.", { product: product.name, shop: siteName })
      : t("Buy {product} online.", { product: product.name }));
  const images = image ? [{ url: image }] : undefined;
  const alternates = shop ? alternatesFor(shop, `/products/${product.slug}`) : undefined;
  const canonical = shop ? canonicalUrlFor(shop, `/products/${product.slug}`) : undefined;
  const price = options?.price ?? Number(product.price);
  return {
    title: product.metaTitle,
    description,
    ...(canonical ? { alternates } : {}),
    openGraph: {
      title: product.metaTitle,
      description,
      images,
      ...(canonical ? { url: canonical } : {}),
      ...(siteName ? { siteName } : {}),
      type: "website",
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: product.metaTitle,
      description,
      images: image ? [image] : undefined,
    },
    ...(shop?.currency && Number.isFinite(price)
      ? {
          other: {
            "product:price:amount": price.toFixed(2),
            "product:price:currency": shop.currency,
          },
        }
      : {}),
  };
}

// Collection pages had no generateMetadata at all before this - they
// inherited the shop-level title, so every collection shared one title and
// one canonical-less URL. No collection-level SEO fields exist in the data
// model, so the title/description are composed, same shape as
// buildBrandMetadata below.
export function buildCollectionMetadata(
  shop: Shop,
  collection: {
    name: string;
    slug: string;
    description?: string | null;
    metaTitle?: string | null;
    metaDescription?: string | null;
  },
): Metadata {
  const name = businessName(shop);
  // Plain page name for <title> (the shop layout's template appends the business
  // name); the full form is what link previews show, which have no template.
  // The merchant's page title from the search engine listing wins over the name.
  const title = collection.metaTitle?.trim() || collection.name;
  const fullTitle = `${title} | ${name}`;
  const description =
    plainDescription(collection.metaDescription) ??
    plainDescription(collection.description) ??
    say(shop.language ?? "en")("Shop {collection} at {shop}.", { collection: collection.name, shop: name });
  const image = resolveImageUrl(shop.ogImage);
  const alternates = alternatesFor(shop, `/collections/${collection.slug}`);
  const canonical = canonicalUrlFor(shop, `/collections/${collection.slug}`);
  return {
    title,
    description,
    ...(canonical ? { alternates } : {}),
    openGraph: {
      title: fullTitle,
      description,
      images: image ? [{ url: image }] : undefined,
      ...(canonical ? { url: canonical } : {}),
      siteName: name,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: fullTitle,
      description,
      images: image ? [image] : undefined,
    },
  };
}

// Shop-level fields have no server-side fallback (unlike product), since
// getShop() is also used to drive the live UI, not just metadata — the
// fallback chain lives here instead: an explicit SEO title/description
// wins, then the shop's own display name/description, so a merchant who's
// never touched the SEO tab still gets a real (not blank) title and OG
// image (ogImage itself is already resolved server-side against Theme's
// banner/logo, see PublicService.getShop).
export function buildShopMetadata(shop: Shop, themeConfig?: Pick<ThemeConfig, "globalSettings"> | null): Metadata {
  const title = shop.metaTitle?.trim() || businessName(shop);
  const favicon = resolveFaviconUrl(shop, themeConfig);
  const description =
    plainDescription(shop.metaDescription) ??
    plainDescription(shop.description) ??
    say(shop.language ?? "en")("Shop online at {shop}.", { shop: businessName(shop) });
  const image = resolveImageUrl(shop.ogImage);
  const alternates = alternatesFor(shop, "/");
  const canonical = canonicalUrlFor(shop, "/");
  return {
    title: shopTitle(shop),
    description,
    ...(favicon ? { icons: { icon: favicon } } : {}),
    ...(canonical ? { alternates } : {}),
    openGraph: {
      title,
      description,
      images: image ? [{ url: image }] : undefined,
      ...(canonical ? { url: canonical } : {}),
      siteName: businessName(shop),
      type: "website",
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title,
      description,
      images: image ? [image] : undefined,
    },
  };
}

// Same "fallback lives here, not server-side" reasoning as buildShopMetadata
// — extends its exact chain by one more link: bio-specific meta wins, then
// the shop's already-resolved general SEO meta/name (buildShopMetadata's own
// chain), so a merchant who's never touched the bio page's own meta fields
// still gets the same real title/description their storefront already has,
// never blank. Falls back to the shop's ogImage for the OG image too — the
// bio page's own logo isn't really an "og:image"-shaped asset (usually a
// square avatar, not a link-preview banner), so this deliberately doesn't
// try to repurpose bioPageConfig.logoUrl for that.
// Brand-filtered listing page (/[shop]/brands/[brandId]). No brand-level
// SEO fields exist, so the title/description are composed from the brand
// name + the shop's own resolved name, and the OG image falls back to the
// shop's — same "fallback lives here" shape as the helpers above.
export function buildBrandMetadata(shop: Shop, brand: Pick<Brand, "name"> & Partial<Pick<Brand, "id">>): Metadata {
  const shopName = businessName(shop);
  const fullTitle = `${brand.name} | ${shopName}`;
  const description = say(shop.language ?? "en")("Shop {brand} products at {shop}.", { brand: brand.name, shop: shopName });
  const image = resolveImageUrl(shop.ogImage);
  const alternates = brand.id !== undefined ? alternatesFor(shop, `/brands/${brand.id}`) : undefined;
  const canonical = brand.id !== undefined ? canonicalUrlFor(shop, `/brands/${brand.id}`) : undefined;
  return {
    title: brand.name,
    description,
    ...(canonical ? { alternates } : {}),
    openGraph: {
      title: fullTitle,
      description,
      images: image ? [{ url: image }] : undefined,
      ...(canonical ? { url: canonical } : {}),
      siteName: shopName,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: fullTitle,
      description,
      images: image ? [image] : undefined,
    },
  };
}

export function buildBioPageMetadata(shop: Shop, config: BioPageConfig): Metadata {
  const seoTitle = config.metaTitle?.trim() || shop.metaTitle?.trim();
  const t = say(shop.language ?? "en");
  const title = seoTitle || `${t("Bio")} | ${businessName(shop)}`;
  const description =
    plainDescription(config.metaDescription) ??
    plainDescription(shop.metaDescription) ??
    plainDescription(shop.description) ??
    t("Links from {shop}.", { shop: businessName(shop) });
  const image = resolveImageUrl(shop.ogImage);
  return {
    // A merchant-set bio SEO title stands alone; otherwise the shop template adds the name.
    title: seoTitle ? { absolute: seoTitle } : t("Bio"),
    description,
    openGraph: {
      title,
      description,
      images: image ? [{ url: image }] : undefined,
    },
  };
}

// A policy page (terms, privacy, ...): the merchant's search engine listing
// when set, else the page's own name and the start of its text.
export function buildPolicyMetadata(
  shop: Shop,
  page: { metaTitle?: string | null; metaDescription?: string | null; content?: string | null },
  label: string,
  path: string,
): Metadata {
  const title = page.metaTitle?.trim() || label;
  const description =
    plainDescription(page.metaDescription) ??
    plainDescription(page.content) ??
    say(shop.language ?? "en")("{page} of {shop}.", { page: label, shop: businessName(shop) });
  const alternates = alternatesFor(shop, path);
  const canonical = canonicalUrlFor(shop, path);
  return {
    title,
    description,
    ...(canonical ? { alternates } : {}),
    openGraph: { title: `${title} | ${businessName(shop)}`, description, ...(canonical ? { url: canonical } : {}) },
  };
}
