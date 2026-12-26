import type { ThemeBlock, ThemeConfig, ThemeSection } from './theme-config.types';
import { cloneConfigWithFreshIds } from './clone-config';

// "Apply a template" to a theme the shop already filled in. The template brings the LOOK
// (colours, fonts, shapes, spacing, motion, header and footer arrangement, how each section
// is laid out). The shop keeps everything it wrote or uploaded: its sections in their order,
// their text, photos, chosen products and collections, links, logo, contact details, custom
// CSS and page texts. Nothing is added or removed, and nothing is saved here: the builder shows
// the result as a preview and saves it only when the merchant accepts it.

type Settings = Record<string, unknown>;

// How a section is presented, per type. Every other key is the shop's content and stays.
const LOOK_KEYS: Partial<Record<ThemeSection['type'], readonly string[]>> = {
  hero: [
    'contentPosition',
    'height',
    'heightPx',
    'mobileHeightPx',
    'heroLayout',
    'cornerRadius',
    'showSlideIndicators',
    'indicatorStyle',
    'kenBurns',
    'parallax',
    'slideTransition',
  ],
  featured_collections: ['columns', 'aspectRatio', 'overlayText', 'displayStyle'],
  product_grid: ['columns', 'mobileColumns', 'cardStyle', 'imageAspect', 'viewAllStyle'],
  product_tabs: ['columns'],
  rich_text: ['contentWidth'],
  newsletter: ['successAnimation'],
  brands: ['scrolling', 'logosPerRow'],
  trust_bar: ['ratingLayout'],
};
const LOOK_KEYS_EVERY_SECTION = ['typography', 'spacing', 'motion', 'scrollAnimation', 'schemeId'];

// One-off styling put on a single block. It was chosen against the old look.
const BLOCK_STYLE_KEYS = [
  'fontSize',
  'fontWeight',
  'fontFamily',
  'color',
  'letterSpacing',
  'textTransform',
  'lineHeight',
  'backgroundColor',
  'textColor',
  'borderRadius',
  'borderWidth',
  'borderColor',
  'paddingX',
  'paddingY',
  'hoverColor',
  'headerBackgroundColor',
  'navRowBackgroundColor',
];

// Header blocks whose settings are the shop's own words and links.
const HEADER_CONTENT_TYPES = new Set(['contact_bar_item', 'social_row', 'header_text', 'image']);
const HEADER_LOOK_BLOCKS = new Set(['logo', 'nav_menu', 'search_icon', 'cart_icon', 'account_icon']);

function omit(source: Settings, keys: readonly string[]): Settings {
  const out = { ...source };
  for (const key of keys) delete out[key];
  return out;
}

function pick(source: Settings, keys: readonly string[]): Settings {
  const out: Settings = {};
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key];
  return out;
}

function plainBlock(block: ThemeBlock): ThemeBlock {
  return {
    ...block,
    settings: omit(block.settings, BLOCK_STYLE_KEYS),
    ...(block.blocks ? { blocks: block.blocks.map(plainBlock) } : {}),
  };
}

function restyleSection(section: ThemeSection, model: ThemeSection | undefined): ThemeSection {
  const own = section.settings as Settings;
  // Text on a photo was coloured to be readable on that photo, so the hero keeps its text style.
  const photos = section.type === 'hero' && Array.isArray(own.bannerImages) && own.bannerImages.length > 0;
  const keys = [
    ...LOOK_KEYS_EVERY_SECTION,
    ...(LOOK_KEYS[section.type] ?? []),
    // Without a photo the template's drawing is what fills the big first section.
    ...(section.type === 'hero' && !photos ? ['artwork', 'textTone', 'overlay'] : []),
  ];
  const kept = omit(own, keys);
  // A photo behind a section is the shop's; a plain colour or a gradient belongs to the old look.
  const background = kept.background as { type?: string } | undefined;
  if (background && background.type !== 'image') delete kept.background;
  return {
    ...section,
    settings: { ...kept, ...pick((model?.settings ?? {}) as Settings, keys) } as ThemeSection['settings'],
    blocks: photos ? section.blocks : section.blocks.map(plainBlock),
  };
}

function restyleHeader(current: ThemeConfig['header'], model: ThemeConfig['header']): ThemeConfig['header'] {
  const shopBlocks = [...current.blocks].sort((a, b) => a.order - b.order);
  const used = new Set<string>();
  const take = (type: string) => {
    const found = shopBlocks.find((b) => b.type === type && !used.has(b.id));
    if (found) used.add(found.id);
    return found;
  };
  const idMap = new Map<string, string>();
  const blocks: ThemeBlock[] = [];
  for (const slot of [...model.blocks].sort((a, b) => a.order - b.order)) {
    const own = take(slot.type);
    // The template's own contact or social block is only a sample: without one of the shop's
    // there is nothing to show in it.
    if (!own && HEADER_CONTENT_TYPES.has(slot.type)) continue;
    const block: ThemeBlock = own
      ? {
          ...plainBlock(own),
          settings: HEADER_LOOK_BLOCKS.has(slot.type)
            ? { ...omit(own.settings, [...BLOCK_STYLE_KEYS, 'zone', 'style', 'align']), ...slot.settings }
            : { ...omit(own.settings, ['zone']), ...pick(slot.settings, ['zone']) },
        }
      : slot;
    idMap.set(slot.id, block.id);
    blocks.push(block);
  }
  const extras = shopBlocks.filter((b) => !used.has(b.id)).map(plainBlock);
  blocks.push(...extras);

  const { rows, ...look } = model.settings as Settings & { rows?: { blockIds?: string[] }[] };
  const own = pick(current.settings, ['announcementBar', 'announcementPosition']);
  const nextRows = rows
    ?.map((row) => ({ ...row, blockIds: (row.blockIds ?? []).flatMap((id) => idMap.get(id) ?? []) }))
    .filter((row) => row.blockIds.length > 0);
  return {
    settings: { ...look, ...own, ...(nextRows ? { rows: nextRows } : {}) },
    blocks: blocks.map((b, order) => ({ ...b, order })),
  };
}

function restyleFooter(current: ThemeConfig['footer'], model: ThemeConfig['footer']): ThemeConfig['footer'] {
  const look = { ...model.settings };
  const cells = current.blocks.filter((b) => b.visible && ['footer_column', 'footer_social', 'image'].includes(b.type)).length;
  // A four-column footer around two columns of links leaves half the row empty.
  if (typeof look.columns === 'number') look.columns = Math.max(1, Math.min(look.columns, cells || 1));
  return { settings: look, blocks: current.blocks.map(plainBlock) };
}

export function applyTemplateToConfig(current: ThemeConfig, template: ThemeConfig): ThemeConfig {
  const look = cloneConfigWithFreshIds(template);
  const own = current.globalSettings;
  const models = new Map<string, ThemeSection>();
  for (const s of look.sections) if (!models.has(s.type)) models.set(s.type, s);

  return {
    globalSettings: {
      ...look.globalSettings,
      logo: own.logo,
      customCss: own.customCss,
      productPage: own.productPage,
      collectionPage: own.collectionPage,
      ...(own.floatingElements ? { floatingElements: own.floatingElements } : {}),
      badges: {
        ...look.globalSettings.badges,
        saleLabel: own.badges.saleLabel,
        newLabel: own.badges.newLabel,
        // Their Arabic (docs/reference/arabic.md).
        ...('ar' in own.badges ? { ar: own.badges.ar } : {}),
      } as ThemeConfig['globalSettings']['badges'],
    },
    header: restyleHeader(current.header, look.header),
    footer: restyleFooter(current.footer, look.footer),
    // An empty homepage has nothing to keep, so it gets the template's own sections.
    sections:
      current.sections.length > 0
        ? current.sections.map((s) => restyleSection(s, models.get(s.type)))
        : look.sections,
  };
}
