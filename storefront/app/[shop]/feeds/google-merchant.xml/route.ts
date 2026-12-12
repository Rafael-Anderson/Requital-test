import { serveMerchantFeed } from "@/lib/merchant-feed";

// The shop's Google Merchant Center product feed (/feeds/google-merchant.xml on
// its own hosts, see proxy.ts). Built by the backend (backend/src/merchant-feed).
export async function GET(request: Request, { params }: { params: Promise<{ shop: string }> }) {
  const { shop } = await params;
  return serveMerchantFeed(request, shop);
}
