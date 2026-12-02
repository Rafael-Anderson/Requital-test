import { serveSeoFile } from "@/lib/seo-files";

// robots.txt on the shop's own hosts (proxy.ts rewrites /robots.txt here).
// Its Sitemap line always names the canonical host, also on a non-canonical one.
export async function GET(request: Request, { params }: { params: Promise<{ shop: string }> }) {
  const { shop } = await params;
  return serveSeoFile(request, shop, { kind: "robots" });
}
