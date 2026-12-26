import type { Metadata } from "next";
import { getPolicyPage, getShop, HttpError } from "@/lib/api";
import { buildPolicyMetadata } from "@/lib/seo";
import { POLICY_PAGE_LABELS } from "@/lib/types";
import { POLICY_SLUG_TO_TYPE } from "@/lib/policy-slugs";
import { textFor } from "@/lib/i18n/server";
import { notFoundIfMissing } from "@/lib/not-found-gate";
import RenderWhenShopLoaded from "@/components/RenderWhenShopLoaded";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shop: string; type: string }>;
}): Promise<Metadata> {
  const { shop: shopSlug, type } = await params;
  const policyType = POLICY_SLUG_TO_TYPE[type];
  if (!policyType) return {};
  try {
    const [page, shop] = await Promise.all([getPolicyPage(shopSlug, policyType), getShop(shopSlug)]);
    return buildPolicyMetadata(shop, page, textFor(shopSlug)(POLICY_PAGE_LABELS[policyType]), `/policies/${type}`);
  } catch {
    return { title: textFor(shopSlug)(POLICY_PAGE_LABELS[policyType]) };
  }
}

// Server layer for the status code (the page is a client component). An
// unknown policy type, or a type this shop has not written, is a real 404.
export default async function PolicyLayout({
  params,
  children,
}: {
  params: Promise<{ shop: string; type: string }>;
  children: React.ReactNode;
}) {
  const { shop: shopSlug, type } = await params;
  const policyType = POLICY_SLUG_TO_TYPE[type];
  await notFoundIfMissing(shopSlug, async () => {
    if (!policyType) throw new HttpError("Unknown policy type", 404);
    await getPolicyPage(shopSlug, policyType);
  });
  return <RenderWhenShopLoaded>{children}</RenderWhenShopLoaded>;
}
