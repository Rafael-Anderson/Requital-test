import { ANDROID_CERTIFICATES, androidLinks } from "@/lib/app-links";

export function GET() {
  const links = androidLinks(ANDROID_CERTIFICATES);
  return links ? Response.json(links) : new Response(null, { status: 404 });
}
