// The section catalogue (what "Add section" offers, and what a new one starts with) and the rules for
// the parts inside a section. Starter words never promise, count or claim anything about the shop.
import type { HeaderRow, ThemeBlock, ThemeConfig, ThemeSection, ThemeSectionType } from "../types";
import { FOOTER_ID, HEADER_ID } from "./schema";

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const block = (type: string, order: number, settings: Record<string, unknown> = {}, blocks?: ThemeBlock[]): ThemeBlock => ({
  id: newId("blk"),
  type,
  visible: true,
  order,
  settings,
  ...(blocks ? { blocks } : {}),
});

export interface SectionInfo {
  type: ThemeSectionType;
  name: string;
  about: string;
  group: "Show products" | "Tell your story" | "Build trust" | "Stay in touch";
  settings?: Record<string, unknown>;
  blocks?: () => ThemeBlock[];
}

const card = () => block("product_card", 0, {}, [block("product_media", 0), block("product_title", 1), block("product_price", 2)]);

export const SECTION_CATALOGUE: SectionInfo[] = [
  {
    type: "hero",
    name: "Big photo with words",
    about: "The first thing people see. One photo, or a few that change.",
    group: "Tell your story",
    settings: { contentPosition: "center-center", height: "medium", artwork: "petals" },
    blocks: () => [
      block("heading", 0, { text: "Flowers and gifts, chosen with care" }),
      block("subheading", 1, { text: "Say what you make and who it is for." }),
      block("cta", 2, { label: "Shop now", linkUrl: "/" }),
    ],
  },
  { type: "product_grid", name: "Products", about: "All your products, or one collection.", group: "Show products", settings: { sectionTitle: "Our products", columns: 4, productLimit: 8 }, blocks: () => [card()] },
  { type: "product_tabs", name: "Products in tabs", about: "Several collections in one place, one tab each.", group: "Show products", settings: { tabs: [], columns: 4, productLimit: 8 } },
  {
    type: "featured_collections",
    name: "Collections",
    about: "Tiles or circles that open a collection.",
    group: "Show products",
    settings: { columns: 4, aspectRatio: "square" },
    blocks: () => [block("collection_header", 0, {}, [block("collection_title", 0, { text: "Shop by collection" })])],
  },
  { type: "brands", name: "Brands", about: "The logos of the brands you sell.", group: "Show products", settings: { heading: "Our brands", logosPerRow: 5, brandIds: [] } },
  {
    type: "image_text",
    name: "Photo beside text",
    about: "A photo with a title, a few words and a button.",
    group: "Tell your story",
    settings: { imagePosition: "left" },
    blocks: () => [
      block("image", 0),
      block("heading", 1, { text: "Made by hand" }),
      block("text", 2, { text: "Tell people how you work, where your flowers come from, or what makes your shop yours." }),
    ],
  },
  { type: "rich_text", name: "Text", about: "A message or a short story, on its own.", group: "Tell your story", settings: { contentWidth: "medium" }, blocks: () => [block("text", 0, { text: "Write a few lines about your shop.", textAlign: "center" })] },
  { type: "announcement_bar", name: "Message strip", about: "One line of news across the page.", group: "Tell your story", blocks: () => [block("announcement", 0, { text: "Write your news here" })] },
  { type: "testimonials", name: "Customer reviews", about: "Real reviews that you approved. Hidden until you have one.", group: "Build trust", settings: { maxItems: 6 }, blocks: () => [block("heading", 0, { text: "What our customers say" })] },
  {
    type: "trust_bar",
    name: "Reasons to buy",
    about: "Short points with an icon, and your real rating.",
    group: "Build trust",
    blocks: () => [block("trust_item", 0, { text: "Secure checkout", icon: "shield" }), block("trust_item", 1, { text: "Track your order online", icon: "truck" }), block("rating_badge", 2)],
  },
  {
    type: "newsletter",
    name: "Newsletter sign-up",
    about: "A box where people leave their email address.",
    group: "Stay in touch",
    blocks: () => [block("heading", 0, { text: "Hear from us first" }), block("text", 1, { text: "New arrivals and offers, by email." }), block("email_form", 2, { buttonLabel: "Sign up" })],
  },
];

export const SECTION_GROUPS: SectionInfo["group"][] = ["Show products", "Tell your story", "Build trust", "Stay in touch"];

export const sectionInfo = (type: string): SectionInfo | undefined => SECTION_CATALOGUE.find((x) => x.type === type);

export function newSection(type: ThemeSectionType): ThemeSection {
  const info = sectionInfo(type);
  return {
    id: newId("sec"),
    type,
    visible: true,
    order: 0,
    settings: { visibility: "both", ...structuredClone(info?.settings ?? {}) },
    blocks: info?.blocks?.() ?? [],
  };
}

const plain = (html: unknown): string =>
  typeof html === "string"
    ? html
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim()
    : "";

/** A few of the section's own words, so two sections of one kind can be told apart in the list. */
export function sectionWords(section: ThemeSection): string {
  const own = plain(section.settings.sectionTitle) || plain(section.settings.heading);
  if (own) return own;
  const walk = (blocks: ThemeBlock[]): string => {
    for (const x of [...blocks].sort((a, b) => a.order - b.order)) {
      const words = plain(x.settings.text) || (x.blocks ? walk(x.blocks) : "");
      if (words) return words;
    }
    return "";
  };
  return walk(section.blocks);
}

export function blockWords(b: ThemeBlock): string {
  return plain(b.settings.text) || plain(b.settings.label) || plain(b.settings.title) || plain(b.settings.buttonLabel) || plain(b.settings.value);
}

// ---- parts of a section --------------------------------------------------------------------------

export const BLOCK_NAMES: Record<string, string> = {
  heading: "Title",
  subheading: "Line under the title",
  text: "Text",
  cta: "Button",
  image: "Photo",
  announcement: "Message",
  collection_title: "Title",
  view_all_button: "Link to see them all",
  email_form: "Email box",
  trust_item: "Point",
  rating_badge: "Your rating",
  logo: "Logo",
  nav_menu: "Menu",
  search_icon: "Search",
  cart_icon: "Cart",
  account_icon: "Account",
  header_text: "Words",
  contact_bar_item: "Contact",
  social_row: "Social links",
  footer_column: "Column of links",
  footer_social: "Social icons",
  footer_copyright: "Bottom line",
};

interface PartRule {
  type: string;
  /** Only the first one shows on the shop, so a second one is never offered. */
  single?: boolean;
}

const one = (...types: string[]): PartRule[] => types.map((type) => ({ type, single: true }));
const many = (...types: string[]): PartRule[] => types.map((type) => ({ type }));

/** What can be added where. Keyed by section type, or "header" / "footer". */
export const PARTS: Record<string, PartRule[]> = {
  header: [...one("logo", "nav_menu", "search_icon", "cart_icon", "account_icon"), ...many("header_text", "contact_bar_item", "social_row", "image")],
  footer: [...many("footer_column", "image"), ...one("footer_social", "footer_copyright")],
  announcement_bar: many("announcement"),
  hero: many("heading", "subheading", "cta", "image"),
  featured_collections: one("collection_title", "view_all_button"),
  product_grid: [],
  product_tabs: [],
  brands: [],
  testimonials: one("heading"),
  rich_text: many("text", "image", "cta"),
  image_text: one("image", "heading", "text", "cta"),
  newsletter: one("heading", "text", "email_form"),
  trust_bar: [...one("heading"), ...many("trust_item"), ...one("rating_badge")],
};

export const isSingle = (kind: string, type: string): boolean => !!PARTS[kind]?.find((p) => p.type === type)?.single;

/** Parts whose order changes the shop. The others have one fixed place, so no arrows for them. */
export function canReorder(kind: string, type: string): boolean {
  if (kind === "header") return true;
  return !isSingle(kind, type) && (PARTS[kind]?.some((p) => p.type === type) ?? false);
}

/** Parts that are saved in older themes but that the shop no longer shows. They are left alone. */
const RETIRED = new Set(["testimonial", "language_switcher"]);

export interface Part {
  block: ThemeBlock;
  parentId: string | null;
}

const inOrder = (blocks: ThemeBlock[]) => [...blocks].sort((a, b) => a.order - b.order);

/** The editable parts, flat: the title and link of a collections section sit one level down. */
export function partsOf(kind: string, blocks: ThemeBlock[]): Part[] {
  const out: Part[] = [];
  const seen = new Set<string>();
  for (const b of inOrder(blocks)) {
    if (RETIRED.has(b.type) || b.type === "product_card") continue;
    if (b.type === "collection_header") {
      for (const child of inOrder(b.blocks ?? [])) out.push({ block: child, parentId: b.id });
      continue;
    }
    if (isSingle(kind, b.type)) {
      if (seen.has(b.type)) continue;
      seen.add(b.type);
    }
    out.push({ block: b, parentId: null });
  }
  return out;
}

export function addableParts(kind: string, blocks: ThemeBlock[]): string[] {
  const have = new Set(partsOf(kind, blocks).map((p) => p.block.type));
  return (PARTS[kind] ?? []).filter((p) => !p.single || !have.has(p.type)).map((p) => p.type);
}

const STARTERS: Record<string, Record<string, unknown>> = {
  heading: { text: "Your title" },
  subheading: { text: "A line that says a little more" },
  text: { text: "Write a few words here." },
  cta: { label: "Shop now", linkUrl: "/" },
  announcement: { text: "Write your news here" },
  collection_title: { text: "Shop by collection" },
  view_all_button: { label: "View all" },
  email_form: { buttonLabel: "Sign up" },
  trust_item: { text: "Secure checkout", icon: "shield" },
  header_text: { text: "Your words", zone: "left" },
  contact_bar_item: { kind: "phone", value: "", label: "Call us", zone: "right" },
  social_row: { links: [], zone: "right" },
  logo: { zone: "left" },
  search_icon: { zone: "right" },
  cart_icon: { zone: "right" },
  account_icon: { zone: "right" },
  footer_column: { title: "Help", links: [{ label: "Track an order", url: "/orders/track" }, { label: "My account", url: "/account" }] },
};

export function addPart(kind: string, blocks: ThemeBlock[], type: string): { blocks: ThemeBlock[]; id: string } {
  const node = block(type, blocks.length, structuredClone(STARTERS[type] ?? {}));
  // At its full width a photo in the header would push everything else off the screen.
  if (kind === "header" && type === "image") node.settings = { widthPercent: 20 };
  if (type === "collection_title" || type === "view_all_button") {
    const parent = blocks.find((b) => b.type === "collection_header");
    if (!parent) return { blocks: [...blocks, block("collection_header", blocks.length, {}, [{ ...node, order: 0 }])], id: node.id };
    const inner = parent.blocks ?? [];
    return { blocks: blocks.map((b) => (b.id === parent.id ? { ...b, visible: true, blocks: [...inner, { ...node, order: inner.length }] } : b)), id: node.id };
  }
  return { blocks: [...blocks, node], id: node.id };
}

export function movePart(blocks: ThemeBlock[], id: string, delta: -1 | 1, among: string[]): ThemeBlock[] {
  const at = among.indexOf(id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= among.length) return blocks;
  const order = [...among];
  order.splice(at, 1);
  order.splice(to, 0, id);
  return arrangeParts(blocks, order);
}

/** Puts the named parts in this order, in the places they already hold among the others. */
export function arrangeParts(blocks: ThemeBlock[], order: string[]): ThemeBlock[] {
  const known = order.filter((id) => blocks.some((b) => b.id === id));
  const byId = new Map(blocks.map((b) => [b.id, b]));
  let next = 0;
  return inOrder(blocks)
    .map((b) => (known.includes(b.id) ? byId.get(known[next++])! : b))
    .map((b, i) => ({ ...b, order: i }));
}

export function dropPart(blocks: ThemeBlock[], id: string): ThemeBlock[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b, i) => ({ ...b, order: i, ...(b.blocks ? { blocks: dropPart(b.blocks, id) } : {}) }));
}

export const kindOf = (container: string, section?: ThemeSection): string =>
  container === HEADER_ID ? "header" : container === FOOTER_ID ? "footer" : (section?.type ?? "");

// ---- header layouts ------------------------------------------------------------------------------

export interface HeaderLayout {
  key: string;
  name: string;
}

export const HEADER_LAYOUTS: HeaderLayout[] = [
  { key: "classic", name: "Logo first, menu below" },
  { key: "centered", name: "Logo in the middle, menu below" },
  { key: "one-line", name: "Everything on one line" },
  { key: "split", name: "Menu, logo, icons" },
  { key: "contact", name: "Contact line on top" },
];

const ICONS = ["search_icon", "cart_icon", "account_icon"];

/**
 * Rearranges the header the shop already has. Every part keeps its own settings; a part a layout needs
 * and that is missing (the contact line) is added.
 */
export function applyHeaderLayout(config: ThemeConfig, key: string): ThemeConfig {
  let blocks = inOrder(config.header.blocks);
  for (const type of ["logo", "nav_menu", ...(key === "contact" ? ["contact_bar_item"] : [])]) {
    if (!blocks.some((b) => b.type === type)) blocks = [...blocks, block(type, blocks.length, structuredClone(STARTERS[type] ?? {}))];
  }
  const zoneFor = (b: ThemeBlock): string => {
    if (b.type === "logo") return key === "centered" || key === "split" ? "center" : "left";
    if (b.type === "nav_menu") return key === "split" ? "left" : "center";
    if (ICONS.includes(b.type)) return "right";
    return (b.settings.zone as string) ?? (key === "centered" ? "left" : "right");
  };
  blocks = blocks.map((b, order) => ({
    ...b,
    order,
    settings: { ...b.settings, zone: zoneFor(b), ...(b.type === "nav_menu" ? { align: key === "centered" ? "center" : "left" } : {}) },
  }));
  const settings: Record<string, unknown> = { ...config.header.settings };
  delete settings.rows;
  const row = (blockIds: string[], align: HeaderRow["align"]): HeaderRow => ({ id: newId("row"), blockIds, align });
  const onTop = blocks.filter((b) => b.type === "contact_bar_item" || b.type === "social_row").map((b) => b.id);
  const rest = blocks.filter((b) => key !== "contact" || !onTop.includes(b.id)).map((b) => b.id);
  if (key === "one-line" || key === "split") settings.rows = [row(rest, "zones")];
  if (key === "contact") settings.rows = [row(onTop, "between"), row(rest, "zones")];
  return { ...config, header: { settings, blocks } };
}

/** Which layout the header has now, or null when it was put together by hand. */
export function currentHeaderLayout(config: ThemeConfig): string | null {
  const rows = config.header.settings.rows as HeaderRow[] | undefined;
  const zone = (type: string) => (config.header.blocks.find((b) => b.type === type)?.settings.zone as string) ?? "left";
  if (!Array.isArray(rows) || rows.length === 0) {
    if (zone("logo") === "center") return "centered";
    return zone("logo") === "left" ? "classic" : null;
  }
  const main = rows[rows.length - 1];
  if (main.align !== "zones") return null;
  if (rows.length === 1) return zone("logo") === "center" ? "split" : "one-line";
  return rows.length === 2 && zone("logo") === "left" ? "contact" : null;
}
