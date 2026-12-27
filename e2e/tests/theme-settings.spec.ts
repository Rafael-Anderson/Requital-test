import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_URL, STOREFRONT_URL } from '../urls';
import { api, seedShopOnce, type SeedState } from '../seed';
import { look, PHOTOS, prepared, ShopFrame, valuesFor, written, type ProbeData } from '../theme-probe';
import {
  ANNOUNCEMENT_FIELDS, blockFields, DESIGN_PAGES, FOOTER_FIELDS, FOOTER_ID, HEADER_FIELDS, HEADER_ID, isShown, makeCtx, SCHEME_COLOURS, sectionFields,
  type Field, type Scope,
} from '../../admin/lib/theme/schema';
import { addPart, BLOCK_NAMES, newSection, PARTS, partsOf, SECTION_CATALOGUE } from '../../admin/lib/theme/sections';
import type { ThemeBlock, ThemeConfig, ThemeSection } from '../../admin/lib/types';

// Every setting the theme builder shows must do something on the shop. The panels are drawn from
// admin/lib/theme/schema.ts, so this reads the same list: it sets each setting to each of its values,
// looks at the real storefront, and fails for a value that looks the same as another one.
// A new setting is covered the moment it is added to the schema. If it needs something else in place
// before it shows, say so in its `probe`.
test.setTimeout(420_000);

let seed: SeedState;
let data: ProbeData;
let themeId = 0;
let base: ThemeConfig;
let context: BrowserContext;
let token = '';
let productSlug = '';
let goneSlug = '';
let choicesSlug = '';
let productId = 0;
const slugs = { shown: '', long: '' };
const shops = new Map<string, ShopFrame>();
const manual: string[] = [];

const REVIEWS = [5, 5, 4, 3, 5, 4, 5, 5].map((rating, i) => ({ id: i + 1, rating, comment: `Guard review ${i + 1}`, customerName: `Guest ${i + 1}`, createdAt: '2026-01-02T10:00:00.000Z' }));

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(200_000);
  seed = await seedShopOnce('plain');
  const call = <T = { id: number; slug: string }>(path: string, method = 'GET', body?: unknown) =>
    api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, seed.session!);
  const run = Date.now(); // a retry fills the same shop again
  const second = await call('/collections', 'POST', { name: `Guard gifts ${run}` });
  const brands = [await call('/brands', 'POST', { name: `Guard brand A ${run}`, logoUrl: '/uploads/guard-a.png' }), await call('/brands', 'POST', { name: `Guard brand B ${run}`, logoUrl: '/uploads/guard-b.png' })];
  const product = await call('/products', 'POST', {
    name: 'Guard bouquet', price: 90, compareAtPrice: 120, isNew: true, sku: `GUARD-${run}-1`, status: 'Available', thumbnail: '/uploads/guard-1.png', brandId: brands[0].id,
    images: [{ url: '/uploads/guard-1.png' }, { url: '/uploads/guard-2.png' }, { url: '/uploads/guard-3.png' }], shortSummary: 'A short line', description: '<p>Longer words</p>',
    collectionIds: [seed.collectionId, second.id], trackInventory: true, vendor: 'Guard studio', estimatedDeliveryTimeFrom: 1, estimatedDeliveryTimeTo: 2, estimatedDeliveryTimeUnit: 'days',
  });
  const gone = await call('/products', 'POST', { name: 'Guard sold out', price: 50, compareAtPrice: 70, sku: `GUARD-${run}-2`, status: 'Available', thumbnail: '/uploads/guard-2.png', images: [{ url: '/uploads/guard-2.png' }, { url: '/uploads/guard-3.png' }], collectionIds: [seed.collectionId], trackInventory: true });
  await call('/menu-items', 'POST', { label: 'Guard menu', type: 'LINK', collectionId: seed.collectionId });
  await call('/menu-items', 'POST', { label: 'Guard more', type: 'DROPDOWN', collections: [{ collectionId: second.id, sortOrder: 0 }] });
  await call('/menu-items', 'POST', { label: 'Guard big', type: 'MEGA', columns: [{ title: 'Guard column', sortOrder: 0, links: [{ label: 'Guard link', linkType: 'COLLECTION', collectionId: second.id, sortOrder: 0 }] }] });
  await call('/products/stock/bulk-adjust', 'PATCH', { outletId: seed.outletId, adjustments: [{ productId: product.id, delta: 50 }, { productId: gone.id, delta: 1 }] });
  await call('/products/stock/bulk-adjust', 'PATCH', { outletId: seed.outletId, adjustments: [{ productId: gone.id, delta: -1 }] });
  // A product with choices, one colour each.
  const choices = await call('/products', 'POST', { name: 'Guard choices', price: 40, sku: `GUARD-${run}-3`, status: 'Available', thumbnail: '/uploads/guard-3.png', collectionIds: [second.id] });
  await call(`/products/${choices.id}/options`, 'PUT', { options: [{ name: 'Colour', values: ['Red', 'Blue'], colors: ['#c0392b', '#2c5aa0'] }] });
  await call(`/collections/${seed.collectionId}`, 'PATCH', { image: '/uploads/guard-1.png' });
  await call(`/outlets/${seed.outletId}`, 'PATCH', { deliveryEnabled: true, pickupEnabled: true, deliveryRadiusKm: 50, latitude: 25.2, longitude: 55.27 });
  // More than one page of products.
  const long = await call('/collections', 'POST', { name: `Guard many ${run}` });
  for (let i = 0; i < 13; i++) await call('/products', 'POST', { name: `Guard many ${i}`, price: 10 + i, sku: `GUARD-${run}-many-${i}`, status: 'Available', thumbnail: '/uploads/guard-3.png', collectionIds: [long.id] });
  await call('/shop', 'PATCH', { sameDayCutoffTime: '23:59', whatsappNumber: '+971501234567', socialLinks: { instagram: 'https://instagram.com/guard' } });
  await call('/shop/policy-pages/TERMS', 'PATCH', { content: '<p>Guard terms</p>' }); // for "Links to your policies"
  data = { collectionId: seed.collectionId, otherCollectionId: second.id, brandIds: brands.map((b) => b.id) };
  productSlug = product.slug;
  productId = product.id;
  goneSlug = gone.slug;
  choicesSlug = choices.slug;
  const all = await call<{ id: number; slug: string }[]>('/collections');
  slugs.shown = all.find((c) => c.id === seed.collectionId)!.slug;
  slugs.long = all.find((c) => c.id === long.id)!.slug;

  const theme = await call<{ id: number }>('/themes', 'POST', { name: 'Guard' });
  themeId = theme.id;
  base = (await call<{ config: ThemeConfig }>(`/themes/${themeId}`)).config;
  // Two colour sets, or "colours of this section" has nothing to choose from.
  const [first] = base.globalSettings.colorSchemes;
  base = {
    ...base,
    // Three fonts that differ, or "heading font" and "text font" look the same.
    globalSettings: { ...base.globalSettings, logo: { ...base.globalSettings.logo, defaultLogoUrl: '/uploads/guard-logo.png' }, typography: { ...base.globalSettings.typography, pairing: undefined, headingFont: 'Lora', bodyFont: 'Inter', accentFont: 'Caveat' }, colorSchemes: [first, { ...first, id: 'guard-dark', name: 'Guard dark', background: '#102030', text: '#fafafa', button: '#ffcc00', buttonLabel: '#101010', secondaryButtonLabel: '#ffcc00' }] },
  };
  token = (await call<{ previewToken: string }>(`/themes/${themeId}/preview-token`, 'POST')).previewToken;
  context = await browser.newContext();
});

test.afterAll(async () => {
  await context?.close();
  // What only a person, or a named unit test, can judge.
  if (manual.length) console.log(`Not looked at here (${manual.length}):\n  ${manual.join('\n  ')}`);
});

/** What a fresh shop cannot have yet: approved reviews, a running discount, something in the cart. */
async function dress(tab: Page): Promise<void> {
  const answer = (json: unknown) => ({ json, headers: { 'access-control-allow-origin': '*' } });
  await tab.route('**/reviews/summary**', (r) => r.fulfill(answer({ summary: { average: 4.6, count: 12 } })));
  await tab.route('**/reviews/featured**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill(answer(REVIEWS.filter((x) => x.rating >= Number(q.get('minRating') ?? 0)).slice(0, Number(q.get('limit') ?? 6))));
  });
  await tab.route('**/discounts/auto', (r) => r.fulfill(answer([{ id: 1, type: 'PERCENTAGE', value: '10', appliesTo: 'SPECIFIC_PRODUCTS', productIds: [productId], collectionIds: [] }])));
  await tab.addInitScript(
    ([slug, id]) => {
      try {
        localStorage.setItem(`requital_storefront_cookie_consent:${slug}`, 'declined');
        localStorage.setItem(`requital_storefront_cart:${slug}`, JSON.stringify({ items: [{ productId: id, name: 'Guard bouquet', price: 90, thumbnail: '/uploads/guard-1.png', quantity: 1, maxStock: 50 }] }));
      } catch {
        /* the page that holds the frame */
      }
    },
    [seed.subdomain, productId] as const,
  );
}

async function shopAt(page: string, phone: boolean): Promise<ShopFrame> {
  const key = `${page}|${phone}`;
  const open = shops.get(key);
  if (open) return open;
  const path = { home: '', collection: `/collections/${slugs.shown}`, long: `/collections/${slugs.long}`, product: `/products/${productSlug}`, soldOut: `/products/${goneSlug}`, choices: `/products/${choicesSlug}`, cart: '/cart' }[page] ?? '';
  const src = `${STOREFRONT_URL}/${seed.subdomain}${path}?preview=true&themeId=${themeId}&previewToken=${encodeURIComponent(token)}`;
  // The API answers 100 requests a minute for one address and earlier specs use the same one. A page that
  // was refused its menu or products shows nothing for their settings to change: open it again a minute later.
  let shop: ShopFrame | undefined;
  for (let attempt = 1; !shop; attempt++) {
    const tab = await context.newPage();
    let refused = false;
    tab.on('response', (r) => (refused ||= r.status() === 429));
    await dress(tab);
    const opened = await ShopFrame.open(tab, ADMIN_URL, src, phone ? { width: 390, height: 2600 } : { width: 1440, height: 2600 });
    if (!refused || attempt === 3) {
      await opened.frame.getByText('Guard menu').first().waitFor({ state: 'attached', timeout: 30_000 });
      shop = opened;
    } else {
      await tab.close();
      await new Promise((r) => setTimeout(r, 61_000));
    }
  }
  shops.set(key, shop);
  return shop;
}

/** Every setting in `fields`: is it there, and does each of its values look different? */
async function check(where: string, config: ThemeConfig, scope: Scope, fields: Field[]): Promise<string[]> {
  const dead: string[] = [];
  for (const field of fields) {
    const name = `${where} > ${field.label} (${field.path})`;
    if (field.type === 'note' || field.type === 'menuLinks' || field.type === 'schemes') continue;
    if (field.probe?.manual) {
      manual.push(`${name}: ${field.probe.manual}`);
      continue;
    }
    if (field.probe?.page === 'head') continue; // the browser icon: its own test below
    const ready = prepared(config, field, scope, fields, data);
    if (!isShown(field, makeCtx(ready, scope))) {
      dead.push(`${name}: the panel never shows it here; say what it needs in its probe`);
      continue;
    }
    const shop = await shopAt(field.probe?.page ?? 'home', !!field.probe?.phone);
    const seen = new Map<string, unknown>();
    const values = valuesFor(field, makeCtx(ready, scope), data);
    if (!values.length) dead.push(`${name}: no values to try`);
    // One value only: it has to differ from the setting as it is.
    if (values.length === 1 || field.type === 'cardParts') {
      await shop.show(ready);
      seen.set(await shop.see(field.probe), 'as it was');
    }
    // Some values only matter on a phone, so the same look on a computer is not the last word.
    const alike = async (a: unknown, b: unknown) => {
      if (field.probe?.phone) return true;
      const phone = await shopAt(field.probe?.page ?? 'home', true);
      const looks: string[] = [];
      for (const value of [a, b]) {
        await phone.show(value === 'as it was' ? ready : written(field, ready, scope, value));
        looks.push(await phone.see(field.probe));
      }
      return looks[0] === looks[1];
    };
    for (const value of values) {
      await shop.show(written(field, ready, scope, value));
      const now = await shop.see(field.probe);
      if (seen.has(now) && !(await alike(seen.get(now), value))) continue;
      if (seen.has(now)) dead.push(`${name}: ${JSON.stringify(value)} looks the same as ${JSON.stringify(seen.get(now))}`);
      else seen.set(now, value);
    }
  }
  return dead;
}

/** A page with the section to look at below the first screen, where movement is allowed. */
function homeWith(section: ThemeSection): ThemeConfig {
  const words = { ...newSection('rich_text'), id: 'guard-words' };
  const sections = [{ ...newSection('hero'), id: 'guard-hero' }, words, { ...words, id: 'guard-more' }, section];
  return { ...base, sections: sections.map((s, order) => ({ ...s, order })) };
}

/** The section with one of every part it can have, all of them filled in. */
function filled(kind: string, blocks: ThemeBlock[]): ThemeBlock[] {
  let all = blocks;
  for (const { type } of PARTS[kind] ?? []) {
    if (partsOf(kind, all).some((p) => p.block.type === type)) continue;
    all = addPart(kind, all, type).blocks;
  }
  const fill = (b: ThemeBlock): ThemeBlock => ({
    ...b,
    visible: true,
    settings: {
      ...(b.type === 'image' ? { imageUrl: '/uploads/guard-1.png' } : {}),
      ...b.settings,
      ...(b.type === 'subheading' || b.type === 'text' ? { text: 'A few more words' } : {}),
      ...(b.type === 'social_row' ? { links: [{ platform: 'instagram', url: 'https://instagram.com/guard' }] } : {}),
      ...(b.type === 'contact_bar_item' ? { value: '+971501234567' } : {}),
    },
    ...(b.blocks ? { blocks: b.blocks.map(fill) } : {}),
  });
  return all.map(fill);
}

const report = (dead: string[]) => expect(dead, `Settings that change nothing on the shop:\n${dead.join('\n')}`).toEqual([]);

for (const info of SECTION_CATALOGUE) {
  test(`section: ${info.name}`, async () => {
    const section = { ...newSection(info.type), id: 'guard-target' };
    const settings: Record<string, unknown> = { ...section.settings };
    if (info.type === 'hero') settings.bannerImages = PHOTOS.slice(0, 1);
    if (info.type === 'product_tabs') settings.tabs = [{ id: 'a', label: 'One', collectionId: data.collectionId }, { id: 'b', label: 'Two', collectionId: data.otherCollectionId }];
    const plain = homeWith({ ...section, settings: settings as ThemeSection['settings'] });
    // With every part in it, for the parts themselves.
    const config = homeWith({ ...section, settings: settings as ThemeSection['settings'], blocks: filled(info.type, section.blocks) });
    const dead = await check(info.name, plain, { kind: 'section', id: section.id }, sectionFields(info.type));
    const target = config.sections.find((s) => s.id === section.id)!;
    for (const { block } of partsOf(info.type, target.blocks)) {
      dead.push(...(await check(`${info.name} > ${BLOCK_NAMES[block.type] ?? block.type}`, config, { kind: 'block', container: section.id, id: block.id }, blockFields(block.type, section.id, target))));
    }
    report(dead);
  });
}

for (const [name, id, fields] of [['Header', HEADER_ID, HEADER_FIELDS], ['Footer', FOOTER_ID, FOOTER_FIELDS]] as const) {
  test(`every page: ${name}`, async () => {
    const kind = id === HEADER_ID ? 'header' : 'footer';
    const page = homeWith({ ...newSection('product_grid'), id: 'guard-target' });
    const config = { ...page, [kind]: { ...page[kind], blocks: filled(kind, page[kind].blocks) } };
    const dead = await check(name, config, { kind }, fields);
    for (const { block } of partsOf(kind, config[kind].blocks)) {
      dead.push(...(await check(`${name} > ${BLOCK_NAMES[block.type] ?? block.type}`, config, { kind: 'block', container: id, id: block.id }, blockFields(block.type, id))));
    }
    report(dead);
  });
}

test('every page: Announcement bar', async () => {
  const page = homeWith({ ...newSection('product_grid'), id: 'guard-target' });
  const config = { ...page, header: { ...page.header, settings: { ...page.header.settings, announcementBar: { managed: true, enabled: true, messages: ['Guard'] } } } };
  report(await check('Announcement bar', config, { kind: 'header' }, ANNOUNCEMENT_FIELDS));
});

for (const design of DESIGN_PAGES) {
  test(`design: ${design.title}`, async () => {
    const grid = { ...newSection('product_grid'), id: 'guard-target' };
    const page = homeWith(grid);
    const more = (['featured_collections', 'newsletter', 'trust_bar'] as const).map((t) => newSection(t)).map((s) => ({ ...s, blocks: filled(s.type, s.blocks) })).map((s, i) => ({ ...s, id: `guard-extra-${i}`, order: 10 + i }));
    const config = { ...page, sections: [...page.sections, ...more] };
    const dead = await check(design.title, config, { kind: 'global' }, design.fields);
    if (design.fields.some((f) => f.type === 'schemes')) {
      const shop = await shopAt('home', false);
      for (const { key, label } of SCHEME_COLOURS) {
        const looks = new Set<string>();
        for (const colour of ['#ff00aa', '#00aa55']) {
          const colorSchemes = config.globalSettings.colorSchemes.map((s, i) => (i ? s : { ...s, [key]: colour }));
          const dressed = more.map((s) => ({ ...s, blocks: s.blocks.map((b) => ({ ...b, blocks: b.blocks?.map((x) => ({ ...x, settings: { ...x.settings, ...(x.type === 'view_all_button' ? { style: 'button' } : {}) } })) })) }));
          await shop.show({ ...config, sections: [...page.sections, ...dressed], globalSettings: { ...config.globalSettings, colorSchemes } });
          looks.add(await shop.see(undefined));
        }
        if (looks.size < 2) dead.push(`Colours > ${label}: changes nothing`);
      }
    }
    report(dead);
  });
}

test('a collection tile fills its card in every shape and number of columns, with and without a photo', async () => {
  const shop = await shopAt('home', false);
  const strips: string[] = [];
  for (const columns of [2, 3, 4, 5, 6, 7, 8]) {
    for (const aspectRatio of ['square', 'portrait', 'landscape']) {
      await shop.show(homeWith({ ...newSection('featured_collections'), id: 'guard-target', settings: { ...newSection('featured_collections').settings, columns, aspectRatio, displayStyle: 'tiles' } } as ThemeSection));
      const gaps = await shop.frame.locator('a.group[href*="/collections/"], a.group:not([href])').evaluateAll((cards) => cards.map((c) => c.clientWidth - c.firstElementChild!.getBoundingClientRect().width));
      expect(gaps.length).toBeGreaterThan(1); // one with a photo, the others without
      if (gaps.some((g) => Math.abs(g) > 1)) strips.push(`${columns} columns, ${aspectRatio}: ${gaps.join(', ')}`);
    }
  }
  expect(strips).toEqual([]);
});

test('what is published is what the preview showed, browser icon included', async () => {
  const config = homeWith({ ...newSection('product_grid'), id: 'guard-target' });
  config.globalSettings = { ...config.globalSettings, logo: { ...config.globalSettings.logo, faviconUrl: '/uploads/guard-icon.png' } };
  config.sections = [...config.sections, ...(['featured_collections', 'image_text', 'trust_bar', 'newsletter'] as const).map((t, i) => ({ ...newSection(t), id: `guard-x-${i}`, order: 10 + i }))];
  // The published page gets its rating from the server, where nothing stands in for real reviews.
  config.sections = config.sections.map((s) => ({ ...s, blocks: s.blocks.filter((b) => b.type !== 'rating_badge') }));
  const call = (path: string, method: string, body?: unknown) => api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, seed.session!);
  await call(`/themes/${themeId}`, 'PATCH', { config });
  await call(`/themes/${themeId}/publish`, 'POST', {});

  for (const phone of [false, true]) {
    const preview = await shopAt('home', phone);
    await preview.show(config);
    const wanted = await preview.see(undefined);
    const tab = await context.newPage();
    await tab.setViewportSize(phone ? { width: 390, height: 2600 } : { width: 1440, height: 2600 });
    await dress(tab);
    await tab.route(/\.(png|jpe?g|webp)(\?|$)|placehold\.co|\/_next\/image/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#9ab"/></svg>' }));
    await tab.goto(`${STOREFRONT_URL}/${seed.subdomain}`, { waitUntil: 'networkidle' });
    // The lines that differ, so a failure says what is not the same.
    const differs = async () => {
      const now = (await tab.evaluate(look)).split('\n');
      const then = wanted.split('\n');
      return Array.from({ length: Math.max(now.length, then.length) }, (_, i) => (now[i] === then[i] ? '' : `preview: ${then[i]}\nshop:    ${now[i]}`)).filter(Boolean).slice(0, 5);
    };
    await expect.poll(differs, { message: `the published shop looks like the preview (${phone ? 'phone' : 'computer'})`, timeout: 15_000 }).toEqual([]);
    if (!phone) await expect(tab.locator('link[rel~="icon"]').first()).toHaveAttribute('href', /guard-icon\.png/);
    await tab.close();
  }
});
