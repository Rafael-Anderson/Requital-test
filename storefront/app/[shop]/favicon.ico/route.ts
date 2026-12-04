import { faviconResponse } from "@/lib/favicon-response";

// /favicon.ico on the shop's own hosts (proxy.ts rewrites it here). See lib/favicon-response.ts.
export async function GET(_request: Request, { params }: { params: Promise<{ shop: string }> }) {
  const { shop } = await params;
  return faviconResponse(shop);
}
