import { readdirSync } from 'fs';
import { join } from 'path';
import { canOpen } from '../admin/lib/access';
import type { PhoneSeed, Role } from './phone-seed';

// Every page of an app, read from its app/ folder, so a new page is checked the day it
// is added. A page with a [parameter] needs a real id: a new one without an entry here
// fails the test rather than being skipped.
function pagesOf(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...pagesOf(join(dir, entry.name), entry.name.startsWith('(') ? prefix : `${prefix}/${entry.name}`));
    else if (entry.name === 'page.tsx') out.push(prefix || '/');
  }
  return out.sort();
}

export const adminPages = () => pagesOf(join(__dirname, '..', 'admin', 'app'));
export const storefrontPages = () => pagesOf(join(__dirname, '..', 'storefront', 'app'));

const ADMIN_IDS: Record<string, (s: PhoneSeed) => string> = {
  '/customers/[id]': (s) => s.ids.customer,
  '/deliveries/orders/[id]': (s) => s.ids.order,
  '/driver/[token]': () => 'not-a-real-link',
  '/inventory/purchase-orders/[id]': (s) => s.ids.purchaseOrder,
  '/inventory/suppliers/[id]': (s) => s.ids.supplier,
  '/marketing/campaigns/[id]': (s) => s.ids.campaign,
  '/orders/[id]': (s) => s.ids.order,
  '/orders/draft-orders/[id]': (s) => s.ids.draftOrder,
  '/orders/runs/[id]': (s) => s.ids.run,
  '/platform/shops/[shopId]': (s) => String(s.shopId),
  '/products/[id]/edit': (s) => s.ids.product,
  '/products/templates/[id]/edit': (s) => s.ids.template,
  '/settings/outlets/[outletId]/edit': (s) => s.ids.outlet,
  '/theme/[themeId]/builder': (s) => s.ids.theme,
};

// Pages that show something else for a query string: each is a screen of its own.
const VIEWS: Record<string, string[]> = {
  '/orders': ['?show=prep', '?show=out', '?show=done', '?show=later'],
  '/settings/outlets/[outletId]/edit': ['?tab=basic', '?tab=address', '?tab=delivery', '?tab=pickup', '?tab=qr'],
};

const PUBLIC = ['/login', '/signup', '/forgot-password', '/reset-password', '/verify-email', '/accept-invite', '/impersonation-ended', '/legal/privacy', '/support', '/platform/login', '/driver/[token]'];

export function adminUrl(route: string, seed: PhoneSeed): string {
  if (!route.includes('[')) return route;
  const id = ADMIN_IDS[route.split('?')[0]];
  if (!id) throw new Error(`${route} has a parameter and no example id: add one to ADMIN_IDS in e2e/phone-routes.ts`);
  return route.replace(/\[[^\]]+\]/, id(seed));
}

// Which routes each visitor opens. Merchant pages follow admin/lib/access.ts, the same map the app uses.
export function adminRoutesFor(who: Role | 'platform' | 'guest'): string[] {
  const all = adminPages();
  if (who === 'guest') return all.filter((r) => PUBLIC.includes(r));
  const signedIn = all.filter((r) => !PUBLIC.includes(r));
  if (who === 'platform') return signedIn.filter((r) => r.startsWith('/platform'));
  return signedIn.filter((r) => !r.startsWith('/platform') && canOpen({ role: who }, r)).flatMap((r) => [r, ...(VIEWS[r] ?? []).map((v) => r + v)]);
}
