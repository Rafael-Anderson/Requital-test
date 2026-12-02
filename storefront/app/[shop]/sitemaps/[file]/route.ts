import { serveSeoFile } from "@/lib/seo-files";

// A child sitemap. Public name /sitemap-<name>.xml; proxy.ts rewrites it here
// as /<shop>/sitemaps/<name>.xml (Next has no partly-dynamic segment names).
export async function GET(request: Request, { params }: { params: Promise<{ shop: string; file: string }> }) {
  const { shop, file } = await params;
  const name = file.endsWith(".xml") ? file.slice(0, -4) : "";
  return serveSeoFile(request, shop, { kind: "sitemap", file: name });
}
