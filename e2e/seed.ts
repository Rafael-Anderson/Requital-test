import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { retryOn429 } from './retry-429';
import { API_URL } from './urls';

// Deterministic in *shape*, not in exact ids/subdomain — every run gets a
// fresh shop (subdomain suffixed with the run's own timestamp) so repeated
// CI runs against the same long-lived MySQL instance never collide on a
// unique subdomain/SKU/email. The fixture graph itself (1 collection, 1
// simple product, 1 variant product with 2 variants, the default outlet
// from signup, 1 customer + 1 pending order) is identical every run.
export interface SeedVariant {
  id: number;
  label: string;
}

export interface SeedState {
  runId: string;
  subdomain: string;
  shopName: string;
  adminEmail: string;
  adminPassword: string;
  outletId: number;
  collectionId: number;
  simpleProduct: { id: number; slug: string; name: string; sku: string };
  variantProduct: {
    id: number;
    slug: string;
    name: string;
    sku: string;
    variants: SeedVariant[];
  };
  customerName: string;
  customerPhone: string;
  seededOrderId: number;
  // The admin session signup returned, for specs that need one more admin call and must not
  // spend a login on the per-IP throttle. Short-lived (the access token is 15 minutes).
  session?: AdminSession;
}

// Session-cookie migration (security audit finding #1) — the admin session
// is an httpOnly cookie now, not a bearer token this script can just hold
// as a string. This is a plain Node script driving the real backend
// directly (not a browser, and not Jest — the NODE_ENV=test bearer-header
// fallback AuthGuard keeps for existing Jest specs, see
// .claude/rules/testing.md, only applies when the *server* runs under Jest;
// the CI-started backend this script talks to runs in normal dev mode), so
// it needs its own minimal cookie jar: capture Set-Cookie off the signup
// response and replay it as a Cookie header on every later call, plus the
// X-CSRF-Token response header for state-changing requests (see backend
// common/csrf.ts's own CSRF_RESPONSE_HEADER comment — signup is the only
// call in this script that ever mints a fresh CSRF token; nothing else
// here re-issues one, so one capture covers the whole seed run).
export interface AdminSession {
  cookie: string;
  csrfToken: string;
}

export function sessionFromResponse(res: Response): AdminSession {
  const cookie = res.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
  const csrfToken = res.headers.get('X-CSRF-Token') ?? '';
  return { cookie, csrfToken };
}

export async function api<T>(
  path: string,
  init: RequestInit = {},
  session?: AdminSession,
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  // Per-IP throttles are live on the CI backend (see retry-429.ts): wait out a
  // 429 (bounded) instead of failing the spec for a reason that is not under test.
  const res = await retryOn429(() =>
    fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Cookie: session.cookie } : {}),
        ...(session && method !== 'GET' && method !== 'HEAD'
          ? { 'X-CSRF-Token': session.csrfToken }
          : {}),
        ...init.headers,
      },
    }),
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `seed: ${init.method ?? 'GET'} ${path} -> ${res.status}: ${text}`,
    );
  }
  return (await res.json()) as T;
}

// A failed test starts a new worker, and that runs `beforeAll` again. Signups are limited to 20 an
// hour and the whole suite needs 18, so a file that is retried signs in to the shop it already made.
// Files that give the same name share one shop: only for a file that leaves the shop's looks as they
// were, or runs last.
export async function seedShopOnce(name: string): Promise<SeedState> {
  const file = join(__dirname, '.tmp', `seed-${name}.json`);
  if (existsSync(file)) {
    const seed = JSON.parse(readFileSync(file, 'utf8')) as SeedState;
    const res = await retryOn429(() =>
      fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: seed.adminEmail, password: seed.adminPassword }),
      }),
    );
    if (!res.ok) throw new Error(`seed: POST /auth/login -> ${res.status}`);
    return { ...seed, session: sessionFromResponse(res) };
  }
  const seed = await seedShop();
  mkdirSync(join(__dirname, '.tmp'), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...seed, session: undefined }));
  return seed;
}

export async function seedShop(): Promise<SeedState> {
  const runId = Date.now().toString();
  const subdomain = `pw-e2e-${runId}`;
  const adminEmail = `pw-e2e-${runId}@test.com`;
  const adminPassword = 'Password123!';
  const shopName = `Playwright E2E Shop ${runId}`;

  // Signup is limited per IP (5/min, 20/hour), and several specs seed their own
  // shop, so a 429 here is expected now and then: wait for the window to reopen
  // (bounded) instead of failing the spec for a reason that is not under test.
  let signupRes: Response | undefined;
  for (let attempt = 1; attempt <= 8; attempt++) {
    signupRes = await fetch(`${API_URL}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Playwright Admin',
        email: adminEmail,
        password: adminPassword,
        shopName,
        subdomain,
      }),
    });
    if (signupRes.status !== 429 || attempt === 8) break;
    const retryAfter = Number(signupRes.headers.get('retry-after'));
    const waitS =
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 15;
    await new Promise((r) => setTimeout(r, Math.min(waitS, 65) * 1000 + 500));
  }
  if (!signupRes || !signupRes.ok) {
    const text = signupRes ? await signupRes.text() : '';
    throw new Error(
      `seed: POST /auth/signup -> ${signupRes?.status ?? 'no response'}: ${text}`,
    );
  }
  const session = sessionFromResponse(signupRes);
  const signup = (await signupRes.json()) as { devVerificationLink?: string };

  // Publishing requires a verified admin email (Phase 3 auth lifecycle) —
  // same dev-link flow backend/test/helpers/verify-signup-email.ts uses.
  if (signup.devVerificationLink) {
    const token = new URL(signup.devVerificationLink).searchParams.get(
      'token',
    );
    await api('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }

  // Signup already creates one default outlet in the same transaction (see
  // AuthService.signup) — just enable pickup on it so publish readiness and
  // the seeded pickup order both have somewhere to fulfil against.
  const outlets = await api<{ id: number }[]>('/outlets', {}, session);
  const outletId = outlets[0].id;
  await api(
    `/outlets/${outletId}`,
    { method: 'PATCH', body: JSON.stringify({ pickupEnabled: true, active: true }) },
    session,
  );

  const collection = await api<{ id: number }>(
    '/collections',
    { method: 'POST', body: JSON.stringify({ name: 'Flowers' }) },
    session,
  );
  const collectionId = collection.id;

  const simpleProductRaw = await api<{
    id: number;
    slug: string;
    name: string;
    sku: string;
  }>(
    '/products',
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Rose Bouquet',
        price: 50,
        thumbnail: 'https://placehold.co/400x400.png',
        sku: `PW-SIMPLE-${runId}`,
        status: 'Available',
        collectionIds: [collectionId],
        trackInventory: true,
      }),
    },
    session,
  );

  const variantBase = await api<{
    id: number;
    slug: string;
    name: string;
    sku: string;
  }>(
    '/products',
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Tulip Bunch',
        price: 40,
        thumbnail: 'https://placehold.co/400x400.png',
        sku: `PW-VARIANT-${runId}`,
        status: 'Available',
        collectionIds: [collectionId],
        trackInventory: true,
      }),
    },
    session,
  );

  await api(
    `/products/${variantBase.id}/options`,
    {
      method: 'PUT',
      body: JSON.stringify({ options: [{ name: 'Color', values: ['Red', 'White'] }] }),
    },
    session,
  );
  // Re-fetched rather than trusting updateOptions' own return shape — the
  // variant `label` field (e.g. "Red") is what the storefront PDP renders
  // on its option buttons, and GET /products/:id is the one response shape
  // every spec/tool in this app already relies on for that.
  const variantProductFull = await api<{
    variants: { id: number; label: string }[];
  }>(`/products/${variantBase.id}`, {}, session);
  const variants: SeedVariant[] = variantProductFull.variants.map((v) => ({
    id: v.id,
    label: v.label,
  }));

  await api(
    '/products/stock/bulk-adjust',
    {
      method: 'PATCH',
      body: JSON.stringify({
        outletId,
        adjustments: [
          { productId: simpleProductRaw.id, delta: 100 },
          ...variants.map((v) => ({
            productId: variantBase.id,
            variantId: v.id,
            delta: 100,
          })),
        ],
      }),
    },
    session,
  );

  await api(
    '/shop',
    { method: 'PATCH', body: JSON.stringify({ published: true }) },
    session,
  );

  // A customer + one pending order (for the kanban spec) via a real guest
  // checkout through the public API — this is also how a customer row
  // actually gets created in this app (see docs/reference/backend-modules.md,
  // customers: upserted at order-creation time, no direct admin "create customer").
  const customerName = 'Playwright Customer';
  const customerPhone = '0501234567';
  const orderResult = await api<{ order: { id: number } }>(
    `/public/${subdomain}/orders`,
    {
      method: 'POST',
      body: JSON.stringify({
        outletId,
        orderType: 'pickup',
        paymentMethod: 'cash_on_pickup',
        customerName,
        customerPhone,
        customerAddress: 'Pickup',
        items: [{ productId: simpleProductRaw.id, quantity: 1 }],
      }),
    },
  );

  return {
    runId,
    subdomain,
    shopName,
    adminEmail,
    adminPassword,
    outletId,
    collectionId,
    simpleProduct: {
      id: simpleProductRaw.id,
      slug: simpleProductRaw.slug,
      name: simpleProductRaw.name,
      sku: simpleProductRaw.sku,
    },
    variantProduct: {
      id: variantBase.id,
      slug: variantBase.slug,
      name: variantBase.name,
      sku: variantBase.sku,
      variants,
    },
    customerName,
    customerPhone,
    seededOrderId: orderResult.order.id,
    session,
  };
}
