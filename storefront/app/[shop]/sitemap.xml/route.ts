import { serveSeoFile } from "@/lib/seo-files";

// The shop's sitemap index (/sitemap.xml on its own hosts, see proxy.ts),
// linking /sitemap-pages.xml, /sitemap-collections.xml and the numbered
// /sitemap-products-<n>.xml files. Built by the backend (backend/src/sitemap).
export async function GET(request: Request, { params }: { params: Promise<{ shop: string }> }) {
  const { shop } = await params;
  return serveSeoFile(request, shop, { kind: "sitemap", file: "index" });
}
