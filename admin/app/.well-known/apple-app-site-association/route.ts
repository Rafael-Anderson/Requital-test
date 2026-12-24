import { APPLE_TEAM_ID, appleLinks } from "@/lib/app-links";

export function GET() {
  const links = appleLinks(APPLE_TEAM_ID);
  return links ? Response.json(links) : new Response(null, { status: 404 });
}
