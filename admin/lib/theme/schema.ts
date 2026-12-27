// Every setting the theme builder offers, as data. The panels draw it (components/theme-builder/fields),
// and e2e/tests/theme-settings.spec.ts walks it: each entry is changed on a real shop front and the
// page has to change with it. So a setting that does nothing cannot be added here unnoticed.
//
// Rules for an entry:
//  - it is read by the storefront today. No reader, no entry (saved values stay in the config).
//  - `when` hides it where it has no effect (a corner radius on a hero that is edge to edge).
//  - `def` is what the shop shows while nothing is saved, never a colour somebody might like.
//  - type-only imports, no "@/" alias: Playwright loads this file too.
import type { ColorScheme, ThemeBlock, ThemeConfig, ThemeSection, ThemeSectionType } from "../types";

export type Scope =
  | { kind: "global" }
  | { kind: "header" }
  | { kind: "footer" }
  | { kind: "section"; id: string }
  | { kind: "block"; container: string; id: string };

export const HEADER_ID = "__header__";
export const FOOTER_ID = "__footer__";
export const ANNOUNCEMENT_ID = "__announcement__";

/** The shop's older look settings. Until the theme has its own value, these still decide. */
export interface OlderLook {
  buttonRadius?: string;
  buttonFill?: string;
  iconStyle?: string;
  cartLayout?: string;
  pdpLayout?: string;
}

export interface Ctx {
  config: ThemeConfig;
  scope: Scope;
  older?: OlderLook;
  section?: ThemeSection;
  block?: ThemeBlock;
}

export type FieldType =
  | "toggle"
  | "choice" // a few short options, drawn as buttons
  | "select" // more options
  | "slider"
  | "color"
  | "font"
  | "text"
  | "rich" // one line, bold / italic / link / colour
  | "richBlock" // paragraphs, lists
  | "html" // a short text with simple formatting, plain textarea
  | "image"
  | "scheme"
  | "background"
  | "spot" // nine places in a box
  | "collection"
  | "collections"
  | "brands"
  | "tabs"
  | "link"
  | "links"
  | "socials"
  | "messages"
  | "slides"
  | "headerLayout"
  | "cardParts"
  | "schemes"
  | "floatingButtons"
  | "css"
  | "menuLinks" // the shop's menu: its own data, saved on its own
  | "note";

export interface Option {
  value: string | number | null; // null = nothing saved, the shop's own default
  label: string;
}

/** How the guard test sees the effect of this setting. */
export interface Probe {
  /** "long": a collection with more than one page of products. "head": the browser tab. */
  page?: "home" | "collection" | "long" | "product" | "soldOut" | "choices" | "cart" | "head";
  /** Settings this one needs before it can show, in the same scope, or "global:" / "header:" prefixed. */
  with?: Record<string, unknown>;
  /** Point at this before looking (hover looks). */
  hover?: string;
  /** How long the movement needs to show, in milliseconds. */
  wait?: number;
  /** Click this before looking (menus, the cart panel). */
  open?: string;
  phone?: boolean;
  /** Values to try, for a setting the test cannot make up a value for. */
  values?: unknown[];
  /** Only a person can judge it; the reason is printed by the test. Keep this list very short. */
  manual?: string;
}

export interface Field {
  /** Dotted path inside the scope. Also the identity of the field in its panel. */
  path: string;
  label: string;
  help?: string;
  type: FieldType;
  options?: Option[];
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  /** Value the shop shows while nothing is saved. Without one the control says "Automatic". */
  def?: unknown;
  placeholder?: string;
  when?: (c: Ctx) => boolean;
  /** Title of the folded group this sits in; without one it is always visible. */
  group?: string;
  /** Edits another part of the theme from this panel (the logo picture from the logo block). */
  at?: "global" | "header" | "footer";
  read?: (c: Ctx) => unknown;
  write?: (c: Ctx, value: unknown) => ThemeConfig;
  probe?: Probe;
}

// ---- reading and writing -------------------------------------------------------------------------

type Obj = Record<string, unknown>;

export function getPath(root: unknown, path: string): unknown {
  let at: unknown = root;
  for (const key of path.split(".")) {
    if (!at || typeof at !== "object") return undefined;
    at = (at as Obj)[key];
  }
  return at;
}

/** A copy of `root` with `path` set. `undefined` removes the key. */
export function setPath<T>(root: T, path: string, value: unknown): T {
  const [key, ...rest] = path.split(".");
  const base = (Array.isArray(root) ? [...root] : root && typeof root === "object" ? { ...(root as Obj) } : {}) as Obj;
  if (rest.length === 0) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  } else {
    base[key] = setPath(base[key], rest.join("."), value);
  }
  return base as T;
}

export function findBlock(blocks: ThemeBlock[], id: string): ThemeBlock | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    const inner = b.blocks ? findBlock(b.blocks, id) : null;
    if (inner) return inner;
  }
  return null;
}

export function mapBlock(blocks: ThemeBlock[], id: string, fn: (b: ThemeBlock) => ThemeBlock): ThemeBlock[] {
  return blocks.map((b) => (b.id === id ? fn(b) : b.blocks ? { ...b, blocks: mapBlock(b.blocks, id, fn) } : b));
}

export function containerBlocks(config: ThemeConfig, container: string): ThemeBlock[] {
  if (container === HEADER_ID) return config.header.blocks;
  if (container === FOOTER_ID) return config.footer.blocks;
  return config.sections.find((s) => s.id === container)?.blocks ?? [];
}

export function withContainerBlocks(config: ThemeConfig, container: string, blocks: ThemeBlock[]): ThemeConfig {
  if (container === HEADER_ID) return { ...config, header: { ...config.header, blocks } };
  if (container === FOOTER_ID) return { ...config, footer: { ...config.footer, blocks } };
  return { ...config, sections: config.sections.map((s) => (s.id === container ? { ...s, blocks } : s)) };
}

export function makeCtx(config: ThemeConfig, scope: Scope, older?: OlderLook): Ctx {
  if (scope.kind === "section") return { config, scope, older, section: config.sections.find((s) => s.id === scope.id) };
  if (scope.kind === "block") {
    return {
      config,
      scope,
      older,
      section: config.sections.find((s) => s.id === scope.container),
      block: findBlock(containerBlocks(config, scope.container), scope.id) ?? undefined,
    };
  }
  return { config, scope, older };
}

function scopeRoot(c: Ctx, scope: Scope): unknown {
  switch (scope.kind) {
    case "global":
      return c.config.globalSettings;
    case "header":
      return c.config.header.settings;
    case "footer":
      return c.config.footer.settings;
    case "section":
      return c.section?.settings;
    case "block":
      return c.block?.settings;
  }
}

export function readAt(c: Ctx, scope: Scope, path: string): unknown {
  return getPath(scopeRoot(c, scope), path);
}

export function writeAt(c: Ctx, scope: Scope, path: string, value: unknown): ThemeConfig {
  const { config } = c;
  switch (scope.kind) {
    case "global":
      return { ...config, globalSettings: setPath(config.globalSettings, path, value) };
    case "header":
      return { ...config, header: { ...config.header, settings: setPath(config.header.settings, path, value) } };
    case "footer":
      return { ...config, footer: { ...config.footer, settings: setPath(config.footer.settings, path, value) } };
    case "section":
      return {
        ...config,
        sections: config.sections.map((s) => (s.id === scope.id ? { ...s, settings: setPath(s.settings, path, value) } : s)),
      };
    case "block":
      return withContainerBlocks(
        config,
        scope.container,
        mapBlock(containerBlocks(config, scope.container), scope.id, (b) => ({ ...b, settings: setPath(b.settings, path, value) })),
      );
  }
}

const scopeOf = (f: Field, c: Ctx): Scope => (f.at ? { kind: f.at } : c.scope);

/** The saved value, or undefined when nothing is saved. */
export function readField(f: Field, c: Ctx): unknown {
  return f.read ? f.read(c) : readAt(c, scopeOf(f, c), f.path);
}

export function writeField(f: Field, c: Ctx, value: unknown): ThemeConfig {
  return f.write ? f.write(c, value) : writeAt(c, scopeOf(f, c), f.path, value);
}

export const isShown = (f: Field, c: Ctx): boolean => !f.when || f.when(c);

// ---- small builders ------------------------------------------------------------------------------

const opts = (...pairs: [Option["value"], string][]): Option[] => pairs.map(([value, label]) => ({ value, label }));
const numbers = (from: number, to: number): Option[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }));
const inGroup = (group: string, fields: Field[]): Field[] => fields.map((f) => ({ ...f, group }));
// Settings the server fills in for every theme: they always have a value, so there is no "Automatic".
const ALWAYS_SET =
  /^(logo\.(desktop|mobile)Height|typography\.(h\d|paragraph|headingFont|bodyFont|accentFont|textSize)|badges\.(cornerRadius|saleSchemeId|soldOutSchemeId)|buttons\.(primary|secondary)|drawers\.|popovers\.|productCards\.(quickAdd(Background|Text)|productName)|productPage\.|collectionPage\.fontSize)/;

/** Can this saved value be taken away again, back to what the theme does by itself? */
export const canReset = (f: Field, c: Ctx): boolean => !(scopeOf(f, c).kind === "global" && ALWAYS_SET.test(f.path));

const g = (c: Ctx) => c.config.globalSettings;
const s = (c: Ctx) => (c.section?.settings ?? {}) as Obj;
const b = (c: Ctx) => (c.block?.settings ?? {}) as Obj;
const h = (c: Ctx) => c.config.header.settings;

export const sectionsInOrder = (config: ThemeConfig): ThemeSection[] => [...config.sections].sort((x, y) => x.order - y.order);

const FONT_CHOICES = opts([null, "Automatic"], ["heading", "Heading font"], ["body", "Text font"], ["accent", "Accent font"]);

/** Text look of one block. Everything is optional: unset follows the theme. */
function textStyle(o: { align?: boolean; size?: [number, number] } = {}): Field[] {
  const [min, max] = o.size ?? [12, 96];
  return inGroup("Text style", [
    { path: "fontSize", label: "Size", type: "slider", min, max, suffix: "px" },
    { path: "color", label: "Colour", type: "color" },
    { path: "fontFamily", label: "Font", type: "select", options: FONT_CHOICES },
    {
      path: "fontWeight",
      label: "Thickness",
      type: "select",
      options: opts([null, "Automatic"], ["300", "Light"], ["400", "Normal"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"]),
    },
    ...(o.align === false
      ? []
      : [{ path: "textAlign", label: "Line up", type: "choice", options: opts([null, "Automatic"], ["left", "Left"], ["center", "Centre"], ["right", "Right"]) } as Field]),
    { path: "textTransform", label: "Capital letters", type: "choice", options: opts([null, "As typed"], ["uppercase", "ALL CAPS"]) },
    { path: "letterSpacing", label: "Letter spacing", type: "choice", options: opts([null, "Automatic"], ["tight", "Tight"], ["normal", "Normal"], ["wide", "Wide"]) },
    { path: "lineHeight", label: "Line spacing", type: "choice", options: opts([null, "Automatic"], ["tight", "Tight"], ["normal", "Normal"], ["loose", "Loose"]) },
  ]);
}

/** Look of one button. Unset follows Design > Corners and buttons. */
const BUTTON_STYLE: Field[] = inGroup("Button style", [
  { path: "backgroundColor", label: "Button colour", type: "color" },
  { path: "textColor", label: "Text colour", type: "color" },
  { path: "borderRadius", label: "Roundness", type: "slider", min: 0, max: 48, suffix: "px" },
  { path: "borderWidth", label: "Outline", type: "slider", min: 0, max: 8, suffix: "px", probe: { with: { borderColor: "#ff00aa" } } },
  { path: "borderColor", label: "Outline colour", type: "color", when: (c) => Number(b(c).borderWidth ?? 0) > 0, probe: { with: { borderWidth: 3 } } },
  { path: "fontSize", label: "Text size", type: "slider", min: 12, max: 32, suffix: "px" },
  { path: "paddingX", label: "Space at the sides", type: "slider", min: 0, max: 64, suffix: "px" },
  { path: "paddingY", label: "Space above and below", type: "slider", min: 0, max: 40, suffix: "px" },
  { path: "fullWidth", label: "As wide as the space", type: "toggle", def: false },
]);

const POSITION: Field = {
  path: "zone",
  label: "Place in the header",
  type: "choice",
  options: opts(["left", "Start"], ["center", "Middle"], ["right", "End"]),
  def: "left",
  when: (c) => {
    const rows = h(c).rows;
    if (!Array.isArray(rows) || rows.length === 0) return true;
    const own = rows.find((r: { blockIds?: string[] }) => r.blockIds?.includes(c.block?.id ?? "")) ?? rows[rows.length - 1];
    return (own as { align?: string }).align === "zones";
  },
};

export const ICON_CHOICES = opts(
  ["check", "Tick"],
  ["truck", "Van"],
  ["shield", "Shield"],
  ["star", "Star"],
  ["heart", "Heart"],
  ["clock", "Clock"],
  ["leaf", "Leaf"],
);

// ---- header helpers ------------------------------------------------------------------------------

const navBlock = (config: ThemeConfig) => config.header.blocks.find((x) => x.type === "nav_menu");

function withoutNavSetting(config: ThemeConfig, key: string): ThemeConfig {
  const nav = navBlock(config);
  if (!nav || nav.settings[key] === undefined) return config;
  return { ...config, header: { ...config.header, blocks: mapBlock(config.header.blocks, nav.id, (x) => ({ ...x, settings: setPath(x.settings, key, undefined) })) } };
}

function headerSettings(config: ThemeConfig, patch: Obj): ThemeConfig {
  const settings = { ...config.header.settings, ...patch };
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete settings[k];
  return { ...config, header: { ...config.header, settings } };
}

/** What the header does as the page scrolls, as the shop shows it today (older saves used three flags). */
export function headerScroll(settings: Obj): string {
  const saved = (settings.scrollBehavior as string | undefined) ?? (settings.sticky ? "sticky" : "static");
  if (saved !== "reveal-on-hero") return saved;
  return settings.overlayHero && settings.transparentOnHero ? "reveal-on-hero" : "sticky";
}

// ---- section helpers -----------------------------------------------------------------------------

/** The first screen of the page never waits for an animation; mirrors storefront/lib/home-section-queries.ts. */
export function isAboveFold(config: ThemeConfig, sectionId: string): boolean {
  const visible = sectionsInOrder(config).filter((x) => x.visible);
  const count = visible[2]?.type === "hero" ? 3 : 2;
  return visible.slice(0, count).some((x) => x.id === sectionId);
}

const STAGGERED: ThemeSectionType[] = ["product_grid", "featured_collections", "product_tabs", "brands", "testimonials", "trust_bar"];

const hasPhotos = (c: Ctx) => Array.isArray(s(c).bannerImages) && (s(c).bannerImages as { url?: string }[]).some((x) => x?.url);
const manyPhotos = (c: Ctx) => Array.isArray(s(c).bannerImages) && (s(c).bannerImages as { url?: string }[]).filter((x) => x?.url).length > 1;
const hasArtwork = (c: Ctx) => !hasPhotos(c) && (s(c).artwork === "petals" || s(c).artwork === "glow");

const ENTRANCES = opts(
  ["none", "None"],
  ["fade-in", "Fade in"],
  ["slide-up", "Slide up"],
  ["slide-left", "Slide from the end"],
  ["slide-right", "Slide from the start"],
  ["scale-in", "Grow"],
  ["blur-in", "Sharpen"],
  ["mask-reveal", "Unveil"],
  ["rotate-in", "Turn in"],
);

/** The look every section shares. */
const SECTION_LOOK: Field[] = [
  {
    path: "schemeId",
    label: "Colours",
    help: "One of your colour sets, for this section only.",
    type: "scheme",
    group: "Colours and spacing",
  },
  { path: "background", label: "Background", type: "background", group: "Colours and spacing" },
  { path: "spacing.top", label: "Space above", type: "slider", min: 0, max: 200, suffix: "px", group: "Colours and spacing" },
  { path: "spacing.bottom", label: "Space below", type: "slider", min: 0, max: 200, suffix: "px", group: "Colours and spacing" },
  {
    path: "spacing.sides",
    label: "Space at the sides",
    type: "slider",
    min: 0,
    max: 200,
    suffix: "px",
    group: "Colours and spacing",
    read: (c) => c.section?.settings.spacing?.left ?? c.section?.settings.spacing?.right,
    write: (c, v) => writeAt({ ...c, config: writeAt(c, c.scope, "spacing.left", v) }, c.scope, "spacing.right", v),
  },
  {
    path: "motion.entrance",
    label: "How it appears",
    help: "The movement when a shopper scrolls to this section.",
    type: "select",
    options: ENTRANCES,
    group: "Movement and visibility",
    def: "none",
    read: (c) => c.section?.settings.motion?.entrance ?? c.section?.settings.scrollAnimation,
    when: (c) => !isAboveFold(c.config, c.section?.id ?? ""),
  },
  {
    path: "motion.stagger",
    label: "One after the other",
    help: "Items appear in turn instead of all at once.",
    type: "toggle",
    def: false,
    group: "Movement and visibility",
    when: (c) =>
      !isAboveFold(c.config, c.section!.id) &&
      (c.section!.settings.motion?.entrance ?? c.section!.settings.scrollAnimation ?? "none") !== "none",
    probe: { with: { "motion.entrance": "fade-in" } },
  },
  {
    path: "visibility",
    label: "Show on",
    type: "choice",
    options: opts(["both", "Everywhere"], ["desktop", "Computers"], ["mobile", "Phones"]),
    def: "both",
    group: "Movement and visibility",
  },
];

const COLUMNS = (from: number, to: number, def: number): Field => ({
  path: "columns",
  label: "Columns on a computer",
  type: "choice",
  options: numbers(from, to),
  def,
});

const CARD_STYLE = opts(
  ["minimal", "Plain"],
  ["bordered", "Outline"],
  ["shadowed", "Shadow"],
  ["elevated", "Raised"],
  ["outlined-hover", "Outline on hover"],
  ["filled", "Filled"],
  ["polaroid", "Polaroid"],
  ["overlay", "Name on photo"],
);
const PHOTO_SHAPE = opts(["square", "Square"], ["portrait", "Portrait"], ["landscape", "Landscape"], ["tall", "Tall"]);
const PRODUCT_COUNT: Field = { path: "productLimit", label: "How many products", type: "slider", min: 1, max: 50, def: 8 };

/** A setting of a part inside the product card (its name or its price). */
function cardPart(part: string, f: Field): Field {
  const find = (c: Ctx) => c.section?.blocks.find((x) => x.type === "product_card")?.blocks?.find((x) => x.type === part);
  return {
    ...f,
    path: `${part}.${f.path}`,
    when: (c) => !!find(c)?.visible,
    read: (c) => getPath(find(c)?.settings, f.path),
    write: (c, v) => {
      const at = find(c);
      return at && c.section ? writeAt({ ...c, block: at }, { kind: "block", container: c.section.id, id: at.id }, f.path, v) : c.config;
    },
  };
}

/** The parts of a product card a shop can switch on and off, in the order they show. */
export const CARD_PARTS = [
  { type: "product_media", label: "Photo" },
  { type: "product_vendor", label: "Brand" },
  { type: "product_title", label: "Name" },
  { type: "product_price", label: "Price" },
  { type: "product_stock", label: "Stock" },
];
const CARD_PARTS_ALWAYS = ["product_media", "product_title", "product_price"];

/** The types that show now. A section without card parts shows the photo, the name and the price. */
function cardPartsShown(c: Ctx): string[] {
  const inside = c.section?.blocks.find((x) => x.type === "product_card" && x.visible)?.blocks ?? [];
  return inside.length ? inside.filter((x) => x.visible).map((x) => x.type) : CARD_PARTS_ALWAYS;
}

function writeCardParts(c: Ctx, value: unknown): ThemeConfig {
  const wanted = value as string[];
  const sec = c.section;
  if (!sec) return c.config;
  const card = sec.blocks.find((x) => x.type === "product_card");
  const had = card?.blocks ?? [];
  const parts = CARD_PARTS.filter((p) => wanted.includes(p.type) || CARD_PARTS_ALWAYS.includes(p.type) || had.some((x) => x.type === p.type)).map((p, order) => {
    const old = had.find((x) => x.type === p.type);
    return { ...(old ?? { id: `${sec.id}-${p.type}`, type: p.type, settings: {} }), visible: wanted.includes(p.type), order } as ThemeBlock;
  });
  const next: ThemeBlock = { ...(card ?? { id: `${sec.id}-card`, type: "product_card", order: 0, settings: {} }), visible: true, blocks: parts } as ThemeBlock;
  const blocks = card ? sec.blocks.map((x) => (x.id === card.id ? next : x)) : [next, ...sec.blocks];
  return { ...c.config, sections: c.config.sections.map((x) => (x.id === sec.id ? { ...x, blocks } : x)) };
}

export const SECTION_FIELDS: Record<ThemeSectionType, Field[]> = {
  announcement_bar: [
    { path: "scrolling", label: "Keep moving", help: "The text runs across the strip.", type: "toggle", def: false },
    { path: "marqueeSpeed", label: "Speed", type: "slider", min: 10, max: 200, def: 40, suffix: "px/s", when: (c) => s(c).scrolling === true, probe: { with: { scrolling: true } } },
    {
      path: "speed",
      label: "Change message every",
      type: "choice",
      options: opts(["fast", "2 seconds"], ["medium", "4 seconds"], ["slow", "6 seconds"]),
      def: "medium",
      when: (c) => s(c).scrolling !== true && (c.section?.blocks.filter((x) => x.visible).length ?? 0) > 1,
      probe: { manual: "only changes how long a message stays; covered by storefront/lib/announcement-rotation.test.ts" },
    },
  ],
  hero: [
    {
      path: "bannerImages",
      label: "Photos",
      help: "One photo, or several that change by themselves. Wide photos work best, at least 1600 pixels.",
      type: "slides",
    },
    {
      path: "artwork",
      label: "Without a photo, show",
      type: "choice",
      options: opts([null, "Plain colour"], ["petals", "Petals"], ["glow", "Soft glow"]),
      when: (c) => !hasPhotos(c),
      probe: { with: { bannerImages: undefined } },
    },
    { path: "contentPosition", label: "Where the words sit", type: "spot", def: "center-center" },
    {
      path: "height",
      label: "Height",
      type: "choice",
      options: opts(["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["full", "Whole screen"]),
      def: "medium",
      when: (c) => (hasPhotos(c) || hasArtwork(c)) && s(c).heightPx === undefined && s(c).mobileHeightPx === undefined,
    },
    {
      path: "textTone",
      label: "Words on the photo",
      type: "choice",
      options: opts([null, "Automatic"], ["light", "White"], ["dark", "Dark"]),
      when: (c) => hasPhotos(c),
    },
    { path: "overlay", label: "Darken the photo", help: "Makes the words easier to read.", type: "slider", min: 0, max: 80, step: 5, suffix: "%", def: 0, when: (c) => hasPhotos(c) },
    { path: "heroText", label: "Line under the photo", type: "rich", placeholder: "Leave empty for no line" },
    { path: "heroLayout", label: "Shape", type: "choice", options: opts(["full_bleed", "Edge to edge"], ["inset", "Framed"]), def: "full_bleed", group: "Shape and size" },
    { path: "cornerRadius", label: "Rounded corners", type: "slider", min: 0, max: 64, suffix: "px", def: 0, when: (c) => s(c).heroLayout === "inset", group: "Shape and size", probe: { with: { heroLayout: "inset" } } },
    { path: "heightPx", label: "Exact height on a computer", type: "slider", min: 120, max: 900, step: 10, suffix: "px", when: (c) => hasPhotos(c) || hasArtwork(c), group: "Shape and size" },
    { path: "mobileHeightPx", label: "Exact height on a phone", type: "slider", min: 120, max: 900, step: 10, suffix: "px", when: (c) => hasPhotos(c) || hasArtwork(c), group: "Shape and size", probe: { phone: true } },
    {
      path: "slideTransition",
      label: "Change of photo",
      type: "select",
      options: opts(["fade-in", "Fade"], ["slide-up", "Slide up"], ["slide-left", "Slide from the end"], ["slide-right", "Slide from the start"], ["none", "Straight away"]),
      def: "fade-in",
      when: manyPhotos,
      group: "Several photos",
      probe: { with: { bannerImages: "$photos", slideDuration: 20 } },
    },
    { path: "slideDuration", label: "Each photo stays", type: "slider", min: 2, max: 20, suffix: "s", def: 5, when: manyPhotos, group: "Several photos", probe: { with: { bannerImages: "$photos", indicatorStyle: "progress" } } },
    {
      path: "indicator",
      label: "Show which photo",
      type: "choice",
      options: opts(["none", "Nothing"], ["dots", "Dots"], ["progress", "Line"]),
      def: "none",
      when: manyPhotos,
      group: "Several photos",
      probe: { with: { bannerImages: "$photos", slideDuration: 20 } },
      read: (c) => (s(c).indicatorStyle === "progress" ? "progress" : s(c).showSlideIndicators === true ? "dots" : "none"),
      write: (c, v) =>
        writeAt({ ...c, config: writeAt(c, c.scope, "indicatorStyle", v === "progress" ? "progress" : undefined) }, c.scope, "showSlideIndicators", v === "dots"),
    },
    {
      path: "photoMotion",
      label: "Photo movement",
      type: "choice",
      options: opts(["none", "Still"], ["kenBurns", "Slow zoom"], ["parallax", "Drift on scroll"]),
      def: "none",
      help: "Drift on scroll shows on tablets and computers.",
      when: (c) => hasPhotos(c),
      group: "Movement and visibility",
      read: (c) => (s(c).parallax === true ? "parallax" : s(c).kenBurns === true ? "kenBurns" : "none"),
      write: (c, v) =>
        writeAt({ ...c, config: writeAt(c, c.scope, "kenBurns", v === "kenBurns" ? true : undefined) }, c.scope, "parallax", v === "parallax" ? true : undefined),
    },
  ],
  featured_collections: [
    { path: "collectionIds", label: "Collections", help: "Leave empty to show them all, in your own order.", type: "collections" },
    {
      path: "maxCollections",
      label: "Show at most",
      type: "slider",
      min: 1,
      max: 20,
      when: (c) => !Array.isArray(s(c).collectionIds) || (s(c).collectionIds as unknown[]).length === 0,
      probe: { values: [1] },
    },
    { path: "displayStyle", label: "Show as", type: "choice", options: opts([null, "Tiles"], ["quick_icons", "Row of circles"]) },
    { ...COLUMNS(2, 8, 4), when: (c) => s(c).displayStyle !== "quick_icons" },
    { path: "aspectRatio", label: "Photo shape", type: "choice", options: PHOTO_SHAPE.slice(0, 3), def: "square", when: (c) => s(c).displayStyle !== "quick_icons" },
    { path: "overlayText", label: "Name on the photo", type: "toggle", def: false, when: (c) => s(c).displayStyle !== "quick_icons" },
  ],
  product_grid: [
    { path: "sectionTitle", label: "Title", type: "rich", placeholder: "For example: New this week" },
    { path: "collectionId", label: "Products from", type: "collection", placeholder: "All products" },
    PRODUCT_COUNT,
    { path: "showViewAllButton", label: "Link to see them all", type: "toggle", def: true, when: (c) => s(c).collectionId != null, probe: { with: { collectionId: "$collection" } } },
    { path: "viewAllLabel", label: "Words of the link", type: "text", placeholder: "View all", when: (c) => s(c).collectionId != null && s(c).showViewAllButton !== false, probe: { with: { collectionId: "$collection" } } },
    {
      path: "viewAllStyle",
      label: "Link looks like",
      type: "choice",
      options: opts([null, "Text"], ["button", "Button"]),
      when: (c) => s(c).collectionId != null && s(c).showViewAllButton !== false,
      probe: { with: { collectionId: "$collection" } },
    },
    COLUMNS(2, 6, 3),
    { path: "mobileColumns", label: "Columns on a phone", type: "choice", options: opts([null, "Automatic"], [1, "1"], [2, "2"]), probe: { phone: true, with: { columns: 2 }, values: [2] } },
    { path: "cardParts", label: "What each product shows", type: "cardParts", read: cardPartsShown, write: writeCardParts, probe: { values: CARD_PARTS.map((p) => p.type) } },
    { path: "quickAddLabel", label: "Words of the add button", type: "text", placeholder: "Add", when: (c) => g(c).productCards.quickAdd || g(c).productCards.mobileQuickAdd, probe: { with: { "global:productCards.quickAdd": true } } },
    { path: "cardStyle", label: "Card style", help: "Automatic follows Design, Product cards.", type: "select", options: [{ value: null, label: "Automatic" }, ...CARD_STYLE], group: "Card look, this section only" },
    { path: "imageAspect", label: "Photo shape", type: "select", options: [{ value: null, label: "Automatic" }, ...PHOTO_SHAPE], group: "Card look, this section only" },
    cardPart("product_title", { path: "fontSize", label: "Name size", type: "slider", min: 10, max: 32, suffix: "px", group: "Card look, this section only" }),
    cardPart("product_title", { path: "color", label: "Name colour", type: "color", group: "Card look, this section only" }),
    cardPart("product_price", { path: "fontSize", label: "Price size", type: "slider", min: 10, max: 32, suffix: "px", group: "Card look, this section only" }),
    cardPart("product_price", { path: "color", label: "Price colour", type: "color", group: "Card look, this section only" }),
    cardPart("product_price", { path: "showCurrencyCode", label: "Show the currency", type: "toggle", def: true, group: "Card look, this section only" }),
  ],
  product_tabs: [
    { path: "sectionTitle", label: "Title", type: "text", placeholder: "Leave empty for no title" },
    { path: "tabs", label: "Tabs", help: "Each tab shows the products of one collection.", type: "tabs" },
    { ...PRODUCT_COUNT, label: "How many products in each tab" },
    COLUMNS(2, 6, 4),
  ],
  brands: [
    { path: "heading", label: "Title", type: "text", placeholder: "Leave empty for no title" },
    { path: "brandIds", label: "Brands", help: "Leave empty to show every brand with a logo.", type: "brands" },
    { path: "logosPerRow", label: "Logos in a row", type: "choice", options: numbers(3, 8), def: 5, when: (c) => s(c).scrolling !== true },
    { path: "linkBrands", label: "Open the brand when tapped", type: "toggle", def: false, probe: { manual: "links are switched off inside the preview; covered by storefront BrandsSection.test.tsx" } },
    { path: "scrolling", label: "Keep moving", help: "The logos run across the page.", type: "toggle", def: false },
  ],
  testimonials: [
    { path: "maxItems", label: "How many reviews", type: "slider", min: 1, max: 12, def: 6 },
    { path: "minRating", label: "Only reviews with at least", type: "choice", options: opts([null, "Any"], [3, "3 stars"], [4, "4 stars"], [5, "5 stars"]) },
  ],
  trust_bar: [
    {
      path: "ratingLayout",
      label: "Place of the rating",
      type: "choice",
      options: opts([null, "Underneath"], ["inline", "In the same row"]),
      when: (c) => !!c.section?.blocks.some((x) => x.type === "rating_badge" && x.visible) && !!c.section?.blocks.some((x) => x.type === "trust_item" && x.visible),
    },
  ],
  image_text: [{ path: "imagePosition", label: "Photo on", type: "choice", options: opts(["left", "Start"], ["right", "End"]), def: "left" }],
  rich_text: [
    {
      path: "contentWidth",
      label: "Width of the text",
      type: "choice",
      // Older themes hold "wide" or "full", which the shop has always drawn as "medium".
      read: (c) => (s(c).contentWidth === "narrow" ? "narrow" : "medium"),
      options: opts(["narrow", "Narrow, in the middle"], ["medium", "As wide as the page"]),
      def: "medium",
    },
  ],
  newsletter: [{ path: "successAnimation", label: "Celebrate a sign-up", help: "A small tick draws itself after someone joins.", type: "toggle", def: false, probe: { manual: "shows after a real sign-up; covered by storefront NewsletterSection.test.tsx" } }],
};

export const sectionFields = (type: ThemeSectionType): Field[] => [
  ...(SECTION_FIELDS[type] ?? []),
  ...SECTION_LOOK.filter((f) => f.path !== "motion.stagger" || STAGGERED.includes(type)),
];

// ---- blocks --------------------------------------------------------------------------------------

const ICON_BLOCK = (type: "search" | "cart" | "account"): Field[] => [
  POSITION,
  { path: "showLabel", label: "Show the word next to it", type: "toggle", def: false },
  { path: "size", label: "Icon size", type: "slider", min: 12, max: 40, suffix: "px" },
  { path: "color", label: "Icon colour", type: "color" },
  ...(type === "cart"
    ? [{ path: "cart.layout", at: "global", label: "Tapping the cart opens", type: "choice", options: opts(["drawer", "A side panel"], ["full_page", "The cart page"]), read: cartLayout } as Field]
    : []),
];

const LOGO_FIELDS: Field[] = [
  { path: "logo.defaultLogoUrl", at: "global", label: "Logo", help: "Without one, the name of your shop is shown.", type: "image" },
  {
    path: "logo.inverseLogoUrl",
    at: "global",
    label: "Logo on a dark photo",
    help: "Used while the header lies over the first photo and the words on that photo are white.",
    type: "image",
    when: (c) => headerScroll(h(c)) === "reveal-on-hero",
    probe: { with: { "header:scrollBehavior": "reveal-on-hero", "header:transparentOnHero": true, "header:overlayHero": true, "$hero:bannerImages": "$photos", "$hero:textTone": "light", "$hero:heroLayout": undefined } },
  },
  { path: "logo.desktopHeight", at: "global", label: "Height on a computer", type: "slider", min: 16, max: 120, suffix: "px", def: 32 },
  { path: "logo.mobileHeight", at: "global", label: "Height on a phone", type: "slider", min: 16, max: 80, suffix: "px", def: 28, probe: { phone: true } },
];

const PHOTO: Field[] = [
  { path: "imageUrl", label: "Photo", type: "image" },
  { path: "alt", label: "Describe the photo", help: "For people who cannot see it, and for Google.", type: "text" },
];

export const BLOCK_FIELDS: Record<string, Field[]> = {
  heading: [{ path: "text", label: "Words", type: "rich" }, ...textStyle()],
  subheading: [{ path: "text", label: "Words", type: "rich" }, ...textStyle({ size: [12, 48] })],
  text: [{ path: "text", label: "Text", type: "richBlock" }, ...textStyle({ size: [12, 48] })],
  cta: [
    { path: "label", label: "Words on the button", type: "text", placeholder: "Shop now" },
    { path: "linkUrl", label: "Opens", type: "link" },
    ...BUTTON_STYLE,
  ],
  image: [
    ...PHOTO,
    { path: "linkUrl", label: "Opens when tapped", type: "link", placeholder: "Nothing" },
    { path: "widthPercent", label: "Width", type: "slider", min: 10, max: 100, step: 5, suffix: "%", def: 100 },
    { path: "alignment", label: "Line up", type: "choice", options: opts(["left", "Start"], ["center", "Middle"], ["right", "End"]), def: "left", when: (c) => Number(b(c).widthPercent ?? 100) < 100, probe: { with: { widthPercent: 50 } } },
  ],
  announcement: [{ path: "text", label: "Message", type: "rich" }],
  collection_title: [{ path: "text", label: "Title", type: "rich", placeholder: "Featured Collections" }, ...textStyle()],
  view_all_button: [
    { path: "label", label: "Words", type: "text", placeholder: "View all" },
    { path: "linkUrl", label: "Opens", type: "link", placeholder: "The home page" },
    { path: "style", label: "Looks like", type: "choice", options: opts([null, "Text"], ["button", "Button"]) },
    ...BUTTON_STYLE,
  ],
  email_form: [{ path: "buttonLabel", label: "Words on the button", type: "text", placeholder: "Subscribe" }, ...BUTTON_STYLE.filter((f) => f.path !== "fullWidth")],
  trust_item: [
    { path: "text", label: "Words", help: "Only promise what you always do.", type: "text" },
    { path: "icon", label: "Icon", type: "choice", options: ICON_CHOICES, def: "check" },
  ],
  rating_badge: [
    { path: "$note", label: "The average of the ratings your customers gave their orders. It stays hidden until you have some.", type: "note" },
    { path: "url", label: "Opens when tapped", type: "link", placeholder: "Nothing" },
    { path: "countUp", label: "Count up when it appears", type: "toggle", def: false, probe: { manual: "a number that counts up for half a second; covered by storefront TrustBarSection.test.tsx" } },
  ],
  // header
  logo: [
    ...LOGO_FIELDS,
    POSITION,
    { path: "width", label: "Exact width", type: "slider", min: 20, max: 160, suffix: "px", group: "Logo shape" },
    { path: "borderRadius", label: "Rounded corners", type: "slider", min: 0, max: 64, suffix: "px", group: "Logo shape" },
    { path: "objectFit", label: "Fit", type: "choice", options: opts([null, "Whole logo"], ["cover", "Fill and crop"], ["fill", "Stretch"]), when: (c) => b(c).width !== undefined, group: "Logo shape", probe: { with: { width: 60 } } },
  ],
  nav_menu: [
    { path: "$menu", label: "Change the links", type: "menuLinks" },
    {
      path: "style",
      label: "Links look like",
      type: "select",
      options: opts(["pill", "Plain, tint on hover"], ["pill-solid", "Filled"], ["underline", "Underline on hover"], ["caps", "Spaced capitals"], ["bordered", "Outline"]),
      def: "pill",
    },
    {
      path: "align",
      label: "Line up",
      type: "choice",
      options: opts(["left", "Start"], ["center", "Middle"], ["right", "End"]),
      def: "left",
      when: (c) => !Array.isArray(h(c).rows) || (h(c).rows as unknown[]).length === 0,
      probe: { with: { "header:rows": undefined } },
    },
    { ...POSITION, when: (c) => Array.isArray(h(c).rows) && (h(c).rows as unknown[]).length > 0 && POSITION.when!(c), probe: { with: { "header:rows": "$zoneRow" } } },
    { path: "showOnMobile", label: "Show on phones", type: "toggle", def: true, when: (c) => (h(c).mobileNav ?? "scroll") === "scroll" || h(c).mobileNav === "bottom-bar", probe: { phone: true } },
    { path: "fontSize", label: "Size", type: "slider", min: 10, max: 24, suffix: "px", group: "Text style" },
    { path: "color", label: "Colour", type: "color", group: "Text style" },
    { path: "hoverColor", label: "Colour when pointed at", type: "color", group: "Text style", probe: { hover: "nav a:has-text('Guard menu')" } },
    { path: "fontWeight", label: "Thickness", type: "select", options: opts([null, "Automatic"], ["300", "Light"], ["400", "Normal"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"]), group: "Text style" },
    { path: "hoverAnimation", label: "Line under a link when pointed at", type: "toggle", def: true, group: "Text style", probe: { hover: "nav a:has-text('Guard menu')" } },
  ],
  search_icon: ICON_BLOCK("search").filter((f) => f.path !== "showLabel").concat([{ path: "showLabel", label: "Show the word next to it", type: "toggle", def: false }]),
  cart_icon: ICON_BLOCK("cart"),
  account_icon: ICON_BLOCK("account"),
  header_text: [
    { path: "text", label: "Words", type: "rich" },
    POSITION,
    { path: "positionRelativeToLogo", label: "Next to the logo", type: "choice", options: opts([null, "In order"], ["before", "Before"], ["after", "After"]), probe: { with: { zone: "$logoZone" }, values: ["before"] } },
    { path: "fontSize", label: "Size", type: "slider", min: 10, max: 48, suffix: "px", def: 15, group: "Text style" },
    { path: "color", label: "Colour", type: "color", group: "Text style" },
    { path: "fontFamily", label: "Font", type: "select", options: [...FONT_CHOICES, { value: "serif", label: "Classic serif" }, { value: "monospace", label: "Typewriter" }], group: "Text style" },
    { path: "fontWeight", label: "Thickness", type: "select", options: opts([null, "Normal"], ["300", "Light"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"]), group: "Text style" },
  ],
  contact_bar_item: [
    { path: "kind", label: "Kind", type: "choice", options: opts(["phone", "Phone"], ["whatsapp", "WhatsApp"], ["text", "Words"]), def: "text" },
    { path: "value", label: "Number or words", help: "Leave empty for the number in your shop details.", type: "text", probe: { with: { label: undefined, kind: "text" } } },
    { path: "label", label: "Show this instead of the number", type: "text", placeholder: "For example: Call us" },
    POSITION,
  ],
  social_row: [{ path: "links", label: "Links", type: "socials" }, POSITION],
  // footer
  footer_column: [
    { path: "title", label: "Title", type: "text" },
    { path: "links", label: "Links", type: "links" },
    ...textStyle({ size: [10, 40] }).map((f) => ({ ...f, group: "Title style" })),
  ],
  footer_social: [{ path: "$note", label: "Shows the social links from your shop details.", type: "note" }],
  footer_copyright: [{ path: "text", label: "Words", type: "rich", placeholder: "Your shop name and the year" }, ...textStyle({ size: [10, 32] })],
};

/** The fields of a block where it is used: a photo beside text has no width or link of its own. */
export function blockFields(type: string, container: string, section?: ThemeSection): Field[] {
  const fields = BLOCK_FIELDS[type] ?? [];
  if (type === "image" && container === HEADER_ID) return [...fields, POSITION];
  if (type === "image" && section?.type === "image_text") {
    return [
      ...PHOTO,
      { path: "objectFit", label: "Fit", type: "choice", options: opts([null, "Fill the space"], ["contain", "Whole photo"], ["fill", "Stretch"]) },
      { path: "borderRadius", label: "Rounded corners", type: "slider", min: 0, max: 64, suffix: "px" },
    ];
  }
  return fields;
}

// ---- header, footer, announcement ----------------------------------------------------------------

export const HEADER_FIELDS: Field[] = [
  { path: "$layout", label: "Layout", type: "headerLayout" },
  {
    path: "scroll",
    label: "When the page scrolls",
    type: "select",
    options: opts(
      ["static", "Scrolls away"],
      ["sticky", "Stays at the top"],
      ["shrink", "Stays, and gets smaller"],
      ["hide-on-scroll", "Hides, comes back when scrolling up"],
      ["reveal-on-hero", "Sits on the first photo, then turns solid"],
    ),
    read: (c) => headerScroll(h(c)),
    write: (c, v) =>
      headerSettings(c.config, {
        scrollBehavior: v,
        transparentOnHero: v === "reveal-on-hero",
        overlayHero: v === "reveal-on-hero" ? true : undefined,
      }),
    probe: { with: { "$hero:heroLayout": undefined } },
  },
  {
    path: "mobileNav",
    label: "Menu on a phone",
    type: "choice",
    options: opts(["scroll", "Row of links"], ["drawer", "Side panel"], ["fullscreen", "Full screen"], ["bottom-bar", "Bar at the bottom"]),
    def: "scroll",
    probe: { phone: true, open: "button[aria-label='Open menu'], button[aria-label='Menu']" },
  },
  { path: "height", label: "Height", type: "choice", options: opts(["compact", "Slim"], ["default", "Normal"], ["tall", "Tall"]), def: "default", probe: { with: { scroll: "sticky" } } },
  { path: "contentWidth", label: "Width", type: "choice", options: opts(["contained", "Same as the page"], ["full", "Edge to edge"]), def: "contained" },
  { path: "separator", label: "Line under the header", type: "choice", options: opts(["line", "Line"], ["shadow", "Shadow"], ["none", "None"]), def: "line" },
  {
    path: "background",
    label: "Background",
    type: "background",
    read: (c) => {
      const own = navBlock(c.config)?.settings.headerBackgroundColor;
      return typeof own === "string" && own ? { type: "solid", color: own } : h(c).background;
    },
    write: (c, v) => withoutNavSetting(headerSettings(c.config, { background: v }), "headerBackgroundColor"),
  },
  {
    path: "menuBarBackground",
    label: "Background of the menu row",
    help: "Automatic is the same as the header.",
    type: "color",
    read: (c) => navBlock(c.config)?.settings.navRowBackgroundColor ?? h(c).menuBarBackground,
    write: (c, v) => withoutNavSetting(headerSettings(c.config, { menuBarBackground: v }), "navRowBackgroundColor"),
    when: (c) => !Array.isArray(h(c).rows) || (h(c).rows as unknown[]).length === 0,
    probe: { with: { rows: undefined } },
  },
  { path: "menuAnimation", label: "Big menus open with", type: "choice", options: opts(["fade", "A fade"], ["slide", "A slide"], ["none", "No movement"]), def: "fade", group: "More" , probe: { hover: "[data-mega-trigger]", wait: 400 } },
];

export const FOOTER_FIELDS: Field[] = [
  { path: "background", label: "Background", type: "background" },
  { path: "columns", label: "Columns side by side", type: "choice", options: [{ value: null, label: "Automatic" }, ...numbers(1, 6)] },
  { path: "showPolicyLinks", label: "Links to your policies", help: "Only the ones you have written, under Settings.", type: "toggle", def: false },
  { path: "showPaymentIcons", label: "Payment card icons", help: "Only the ways to pay that your shop accepts.", type: "toggle", def: false },
  { path: "bottomBarSeparate", label: "Bottom line in its own bar", type: "toggle", def: false },
  { path: "waveEdge", label: "Wavy top edge", type: "toggle", def: false },
];

const bar = (c: Ctx) => (h(c).announcementBar ?? {}) as Obj;
const barOn = (c: Ctx) => bar(c).enabled === true;
/** The Arabic messages are a list beside the English one: a moved or deleted message takes its own along. */
function withArabicMessages(next: Obj, before: unknown, after: unknown): Obj {
  const arabic = getPath(next, "ar.messages");
  if (!Array.isArray(arabic) || !Array.isArray(before) || !Array.isArray(after)) return next;
  const moved = after.map((m, i) => {
    const from = before.indexOf(m);
    return arabic[from >= 0 ? from : before.length === after.length ? i : -1] ?? "";
  });
  return setPath(next, "ar.messages", moved);
}

const barField = (key: string, f: Omit<Field, "path">, when: (c: Ctx) => boolean = barOn): Field => ({
  ...f,
  path: `announcementBar.${key}`,
  at: "header",
  when,
  // Saving anything marks the bar as managed here, so the shop's older notification bar stays out of it.
  write: (c, v) => {
    let next = setPath({ enabled: false, messages: [], ...bar(c) }, key, v) as Obj;
    if (key === "messages") next = withArabicMessages(next, bar(c).messages, v);
    return headerSettings(c.config, { announcementBar: { ...next, managed: true } });
  },
});

export const ANNOUNCEMENT_FIELDS: Field[] = [
  barField("enabled", { label: "Show the bar", help: "A slim bar on every page of your shop.", type: "toggle", def: false, probe: { with: { "announcementBar.messages": ["Guard"] } } }, () => true),
  barField("messages", { label: "Messages", type: "messages" }),
  barField("scrolling", { label: "Keep moving", help: "The text runs across the bar.", type: "toggle", def: false }),
  barField("marqueeSpeed", { label: "Speed", type: "slider", min: 10, max: 200, def: 40, suffix: "px/s", probe: { with: { "announcementBar.scrolling": true } } }, (c) => barOn(c) && bar(c).scrolling === true),
  barField(
    "speed",
    { label: "Change message every", type: "choice", options: opts(["fast", "2 seconds"], ["medium", "4 seconds"], ["slow", "6 seconds"]), def: "medium", probe: { manual: "only changes how long a message stays; covered by storefront/lib/announcement-rotation.test.ts" } },
    (c) => barOn(c) && bar(c).scrolling !== true && Array.isArray(bar(c).messages) && (bar(c).messages as unknown[]).length > 1,
  ),
  { path: "announcementPosition", at: "header", label: "Place", type: "choice", options: opts(["above", "Above the header"], ["below", "Below the header"]), def: "above", when: barOn },
  barField("dismissible", { label: "Shoppers can close it", type: "toggle", def: false }),
  barField("background", { label: "Background", type: "color" }),
  barField("textColor", { label: "Text colour", type: "color" }),
];

// ---- design pages --------------------------------------------------------------------------------

export interface DesignPage {
  id: string;
  title: string;
  about: string;
  heading: string;
  /** Which shop page the preview shows while this is open. */
  page?: "collection" | "product" | "cart";
  fields: Field[];
}

const pairing = (c: Ctx) => g(c).typography.pairing;
const heading = (key: "h1" | "h2" | "h3", name: string): Field[] =>
  inGroup(name, [
    { path: `typography.${key}.font`, label: "Font", type: "choice", options: opts(["heading", "Heading font"], ["accent", "Accent font"]), probe: { with: { "typography.pairing": undefined, "typography.headingFont": "Inter", "typography.accentFont": "Caveat" } } },
    { path: `typography.${key}.size`, label: "Size", type: "slider", min: 14, max: 80, suffix: "px", when: (c) => !g(c).typography.scale, probe: { with: { "typography.scale": undefined } } },
    { path: `typography.${key}.lineHeight`, label: "Line spacing", type: "choice", options: opts(["tight", "Tight"], ["normal", "Normal"], ["loose", "Loose"]) },
    { path: `typography.${key}.letterSpacing`, label: "Letter spacing", type: "choice", options: opts(["tight", "Tight"], ["normal", "Normal"], ["wide", "Wide"]) },
    { path: `typography.${key}.case`, label: "Capital letters", type: "choice", options: opts(["default", "As typed"], ["uppercase", "ALL CAPS"]) },
  ]);

const outlined = (c: Ctx) => c.config.sections.some((x) => x.type === "featured_collections" || (x.type === "product_grid" && x.settings.viewAllStyle === "button"));

export const DESIGN_PAGES: DesignPage[] = [
  {
    id: "logo",
    title: "Logo",
    about: "Logo, size and the small browser icon",
    heading: "Your brand",
    fields: [
      ...LOGO_FIELDS,
      { path: "logo.faviconUrl", at: "global", label: "Browser icon", help: "The small square picture on a browser tab.", type: "image", probe: { page: "head" } },
    ],
  },
  {
    id: "colours",
    title: "Colours",
    about: "Colour sets for the shop and its sections",
    heading: "Your brand",
    fields: [{ path: "colorSchemes", label: "Colour sets", help: "The first one is the whole shop. A section can use another one.", type: "schemes" }],
  },
  {
    id: "fonts",
    title: "Fonts",
    about: "Heading and text fonts, and their sizes",
    heading: "Your brand",
    fields: [
      {
        path: "typography.pairing",
        label: "Fonts that go together",
        type: "select",
        options: opts(
          [null, "My own choice"],
          ["modern-sans", "Modern: Inter"],
          ["editorial-serif", "Editorial: Fraunces and Inter"],
          ["warm-humanist", "Warm: Fraunces and Nunito Sans"],
          ["grotesque", "Geometric: Space Grotesk and IBM Plex Sans"],
          ["classic", "Classic: Cormorant Garamond and Lato"],
          ["bold-display", "Bold: Archivo Black and Inter"],
          ["handwritten-accent", "Friendly: Inter with Caveat"],
        ),
        probe: { with: { "typography.h2.font": "accent" } },
      },
      { path: "typography.headingFont", label: "Heading font", type: "font", when: (c) => !pairing(c), probe: { with: { "typography.pairing": undefined } } },
      { path: "typography.bodyFont", label: "Text font", type: "font", when: (c) => !pairing(c), probe: { with: { "typography.pairing": undefined } } },
      {
        path: "typography.accentFont",
        label: "Accent font",
        help: "For badges, buttons or headings that you set to it.",
        type: "font",
        when: (c) => !pairing(c),
        probe: { with: { "typography.pairing": undefined, "typography.h2.font": "accent" } },
      },
      { path: "typography.scale", label: "Size of the titles", type: "select", options: opts([null, "My own sizes"], ["compact", "Small"], ["default", "Normal"], ["spacious", "Large"], ["dramatic", "Very large"]) },
      {
        path: "typography.textSize",
        label: "Size of the text",
        type: "slider",
        min: 12,
        max: 24,
        suffix: "px",
        read: (c) => g(c).typography.baseFontSize ?? g(c).typography.paragraph?.size,
        write: (c, v) => writeAt({ ...c, config: writeAt(c, { kind: "global" }, "typography.baseFontSize", undefined) }, { kind: "global" }, "typography.paragraph.size", v),
      },
      { path: "typography.paragraph.lineHeight", label: "Line spacing of the text", type: "choice", options: opts(["tight", "Tight"], ["normal", "Normal"], ["loose", "Loose"]) },
      ...heading("h1", "Biggest title (first section)"),
      ...heading("h2", "Section titles"),
      ...heading("h3", "Small titles"),
    ],
  },
  {
    id: "shapes",
    title: "Corners and buttons",
    about: "Round or square, filled or outline",
    heading: "Shapes and spacing",
    fields: [
      {
        path: "radius.preset",
        label: "Corners of photos and cards",
        type: "choice",
        options: opts([null, "Automatic"], ["sharp", "Square"], ["subtle", "Slight"], ["rounded", "Rounded"], ["soft", "Soft"], ["pill", "Very round"]),
        write: (c, v) => writeAt(c, { kind: "global" }, "radius", v ? { ...g(c).radius, preset: v, applyToButtons: true } : undefined),
      },
      { path: "buttons.shape", label: "Corners of buttons", type: "choice", read: (c) => g(c).buttons.shape ?? c.older?.buttonRadius ?? "rounded", options: opts(["sharp", "Square"], ["rounded", "Rounded"], ["pill", "Round"]) },
      { path: "buttons.fill", label: "Buttons are", type: "choice", read: buttonFill, options: opts(["solid", "Filled"], ["outline", "Outline"]) },
      { path: "buttons.primary.borderThickness", label: "Outline of filled buttons", type: "slider", min: 0, max: 6, suffix: "px", when: (c) => buttonFill(c) !== "outline", probe: { with: { "buttons.fill": "solid" } } },
      { path: "buttons.primary.case", label: "Button words", type: "choice", options: opts(["default", "As typed"], ["uppercase", "ALL CAPS"]) },
      { path: "buttons.primary.font", label: "Button font", type: "choice", options: opts(["body", "Text font"], ["accent", "Accent font"]), probe: { with: { "typography.pairing": undefined, "typography.bodyFont": "Inter", "typography.accentFont": "Caveat" } } },
      {
        path: "buttons.primary.hoverEffect",
        label: "When pointed at",
        type: "select",
        options: opts(["none", "Nothing"], ["sweep", "Colour sweep"], ["shine", "Shine"], ["border-fill", "Outline fills in"], ["icon-nudge", "Arrow moves"]),
        def: "none",
      },
      { path: "buttons.primary.pressEffect", label: "Sink a little when tapped", type: "toggle", def: false },
      ...inGroup("Outline buttons, like View all", [
        { path: "buttons.secondary.borderThickness", label: "Line", type: "slider", min: 0, max: 6, suffix: "px", when: outlined, probe: { with: { "$viewAll:style": "button" } } },
        { path: "buttons.secondary.cornerRadius", label: "Roundness", type: "slider", min: 0, max: 48, suffix: "px", when: outlined, probe: { with: { "$viewAll:style": "button" } } },
        { path: "buttons.secondary.case", label: "Words", type: "choice", options: opts(["default", "As typed"], ["uppercase", "ALL CAPS"]), when: outlined, probe: { with: { "$viewAll:style": "button" } } },
      ] as Field[]),
    ],
  },
  {
    id: "spacing",
    title: "Spacing and width",
    about: "Room between things, width of the page",
    heading: "Shapes and spacing",
    fields: [
      { path: "density.preset", label: "Room between sections", type: "choice", options: opts([null, "Automatic"], ["compact", "Tight"], ["cozy", "Cosy"], ["comfortable", "Roomy"], ["spacious", "Very roomy"]) },
      { path: "pageLayout.width", label: "Width of the page", type: "choice", options: opts(["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"]), def: "normal" },
    ],
  },
  {
    id: "icons",
    title: "Icons",
    about: "Search, cart and account icons",
    heading: "Shapes and spacing",
    fields: [
      { path: "icons.style", label: "Style", type: "choice", read: iconStyle, options: opts(["outline", "Lines"], ["solid", "Filled"]) },
      { path: "icons.stroke", label: "Thickness", type: "choice", options: opts(["thin", "Thin"], ["default", "Normal"], ["heavy", "Thick"]), when: (c) => iconStyle(c) !== "solid", probe: { with: { "icons.style": "outline" } } },
      { path: "icons.corners", label: "Line ends", type: "choice", options: opts(["rounded", "Round"], ["sharp", "Sharp"]), def: "rounded" },
    ],
  },
  {
    id: "menu",
    title: "Menu links",
    about: "What is in your menu, and in which order",
    heading: "Shop pages",
    fields: [{ path: "$menuLinks", label: "Menu links", type: "menuLinks" }],
  },
  {
    id: "cards",
    title: "Product cards",
    about: "How a product looks in every list",
    heading: "Shop pages",
    page: "collection",
    fields: [
      { path: "productCards.cardStyle", label: "Card style", type: "select", options: CARD_STYLE, def: "minimal", probe: { page: "collection" } },
      { path: "productCards.imageAspect", label: "Photo shape", type: "choice", options: PHOTO_SHAPE, def: "square", probe: { page: "collection" } },
      { path: "productCards.textAlign", label: "Line up the words", type: "choice", options: opts(["left", "Start"], ["center", "Middle"]), def: "left", probe: { page: "collection" } },
      { path: "productCards.density", label: "Room inside", type: "choice", options: opts(["comfortable", "Roomy"], ["compact", "Tight"]), def: "comfortable", probe: { page: "collection" } },
      { path: "animations.cardHoverEffect", label: "When pointed at", type: "select", options: opts(["none", "Nothing"], ["zoom", "Photo zooms"], ["rise", "Card lifts"], ["swap", "Second photo"], ["desaturate", "Grey to colour"], ["quick-add-slide", "Add button slides up"], ["overlay", "Colour wash"], ["shadow", "Shadow"], ["tilt", "Tilt"]),
        // Playing all the photos wins over showing the second one, so choosing one switches the other off.
        write: (c, v) => {
          const next = writeAt(c, c.scope, "animations.cardHoverEffect", v);
          return v === "swap" ? writeAt(makeCtx(next, c.scope, c.older), c.scope, "productCards.showCarousel", false) : next;
        },
        probe: { with: { "productCards.quickAdd": true }, hover: ".theme-product-card:has-text('Guard bouquet')" } },
      { path: "productCards.showCarousel", label: "Play the photos when pointed at", help: "Shows each photo of the product in turn.", type: "toggle", def: false, when: (c) => g(c).animations.cardHoverEffect !== "swap" || g(c).productCards.showCarousel === true, probe: { page: "collection", hover: ".theme-product-card:has-text('Guard bouquet')", wait: 750 } },
      { path: "productCards.showProductDescriptions", label: "Show the description", type: "toggle", def: false, probe: { page: "collection" } },
      { path: "productCards.showWishlist", label: "Heart to save a product", type: "toggle", def: false, probe: { page: "collection" } },
      { path: "productCards.wishlistAnimation", label: "When the heart is tapped", type: "choice", options: opts(["none", "Nothing"], ["pop", "Pop"], ["burst", "Burst"]), def: "none", when: (c) => g(c).productCards.showWishlist === true, probe: { manual: "a one-off animation after a tap; covered by storefront WishlistButton.test.tsx" } },
      ...inGroup("Add button on the home page", [
        { path: "productCards.quickAdd", label: "Show on computers", type: "toggle", def: false },
        { path: "productCards.mobileQuickAdd", label: "Show on phones", type: "toggle", def: false, probe: { phone: true } },
        { path: "productCards.quickAddBackground", label: "Button colour", type: "color", when: (c) => g(c).productCards.quickAdd || g(c).productCards.mobileQuickAdd, probe: { with: { "productCards.quickAdd": true } } },
        { path: "productCards.quickAddText", label: "Text colour", type: "color", when: (c) => g(c).productCards.quickAdd || g(c).productCards.mobileQuickAdd, probe: { with: { "productCards.quickAdd": true } } },
      ] as Field[]),
      ...inGroup("Product name", [
        { path: "productCards.productNameFontSize", label: "Size", type: "slider", min: 10, max: 32, suffix: "px", probe: { page: "collection" } },
        { path: "productCards.productNameFontWeight", label: "Thickness", type: "choice", options: opts(["regular", "Normal"], ["medium", "Medium"], ["bold", "Bold"]), probe: { page: "collection" } },
        { path: "productCards.productNameColor", label: "Colour", type: "color", probe: { page: "collection" } },
      ] as Field[]),
    ],
  },
  {
    id: "badges",
    title: "Badges and prices",
    about: "Sale, new and sold out, and the sale price",
    heading: "Shop pages",
    page: "collection",
    fields: [
      { path: "badges.style", label: "Shape", type: "choice", options: opts(["rectangle", "Box"], ["pill", "Round"], ["circle", "Circle"], ["tag", "Tag"], ["ribbon", "Ribbon"]), def: "rectangle", probe: { page: "collection" } },
      { path: "badges.position", label: "Corner", type: "choice", options: opts(["top_left", "Top left"], ["top_right", "Top right"], ["bottom_left", "Bottom left"], ["bottom_right", "Bottom right"]), probe: { page: "collection" } },
      { path: "badges.cornerRadius", label: "Rounded corners", type: "slider", min: 0, max: 24, suffix: "px", when: (c) => (g(c).badges.style ?? "rectangle") === "rectangle", probe: { page: "collection", with: { "badges.style": "rectangle" } } },
      { path: "badges.ribbonColor", label: "Ribbon colour", type: "color", when: (c) => g(c).badges.style === "ribbon", probe: { page: "collection", with: { "badges.style": "ribbon" } } },
      { path: "badges.saleSchemeId", label: "Colours of Sale", type: "scheme", when: (c) => g(c).badges.style !== "ribbon", probe: { page: "collection" } },
      { path: "badges.newSchemeId", label: "Colours of New", type: "scheme", when: (c) => g(c).badges.style !== "ribbon", probe: { page: "collection" } },
      { path: "badges.soldOutSchemeId", label: "Colours of Sold out", type: "scheme", when: (c) => g(c).badges.style !== "ribbon", probe: { page: "collection" } },
      { path: "badges.saleLabel", label: "Words of Sale", help: "{percent} becomes the discount.", type: "text", placeholder: "-{percent}%", probe: { page: "collection" } },
      { path: "badges.newLabel", label: "Words of New", type: "text", placeholder: "NEW", probe: { page: "collection" } },
      { path: "badges.case", label: "Capital letters", type: "choice", options: opts(["default", "As typed"], ["uppercase", "ALL CAPS"]), probe: { page: "collection", with: { "badges.saleLabel": "Sale now" } } },
      { path: "badges.font", label: "Font", type: "choice", options: opts(["body", "Text font"], ["accent", "Accent font"]), probe: { page: "collection", with: { "typography.pairing": undefined, "typography.bodyFont": "Inter", "typography.accentFont": "Caveat" } } },
      { path: "badges.entranceAnimation", label: "Pop when it appears", type: "toggle", def: false, when: (c) => g(c).badges.style !== "ribbon", probe: { page: "collection" } },
      { path: "prices.showCompareAt", label: "Old price crossed out", help: "On product cards, for a product that has a compare at price.", type: "toggle", def: false, probe: { page: "collection" } },
      { path: "prices.salePriceStyle", label: "Sale price", type: "choice", options: opts(["color", "In colour"], ["strikethrough-only", "Old price crossed out only"]), def: "color", probe: { page: "collection" } },
      { path: "prices.salePriceColor", label: "Colour of the sale price", type: "color", when: (c) => g(c).prices.salePriceStyle !== "strikethrough-only", probe: { page: "collection" } },
    ],
  },
  {
    id: "collection",
    title: "Collection page",
    about: "Columns, banner and words",
    heading: "Shop pages",
    page: "collection",
    fields: [
      { path: "collectionPage.columns", label: "Columns on a computer", type: "choice", options: numbers(2, 6), def: 3, probe: { page: "collection" } },
      { path: "collectionPage.mobileColumns", label: "Columns on a phone", type: "choice", options: opts([null, "Automatic"], [1, "1"], [2, "2"]), probe: { page: "collection", phone: true, with: { "collectionPage.columns": 2 }, values: [2] } },
      { path: "collectionPage.loadMoreStyle", label: "More products", type: "choice", options: opts(["infinite", "Load while scrolling"], ["pagination", "Page numbers"]), def: "infinite", probe: { page: "long" } },
      { path: "collectionPage.showDeliveryEstimate", label: "Earliest delivery on each product", help: "From the same-day time in your shop settings.", type: "toggle", def: false, probe: { page: "collection" } },
      ...inGroup("Words", [
        { path: "collectionPage.textAboveProducts", label: "Above the products", type: "html", probe: { page: "collection" } },
        { path: "collectionPage.textBelowProducts", label: "Below the products", type: "html", probe: { page: "collection" } },
        { path: "collectionPage.fontFamily", label: "Font", type: "choice", options: opts(["", "Automatic"], ["serif", "Classic serif"], ["monospace", "Typewriter"]), when: hasPageText, probe: { page: "collection", with: { "collectionPage.textAboveProducts": "Guard", "collectionPage.fontFamily": "" } } },
        { path: "collectionPage.fontSize", label: "Size", type: "slider", min: 10, max: 32, suffix: "px", when: hasPageText, probe: { page: "collection", with: { "collectionPage.textAboveProducts": "Guard" } } },
        { path: "collectionPage.textColor", label: "Colour", type: "color", when: hasPageText, probe: { page: "collection", with: { "collectionPage.textAboveProducts": "Guard" } } },
      ] as Field[]),
      ...inGroup("Collections with a banner photo", [
        { path: "collectionPage.bannerHeight", label: "Height on a computer", type: "slider", min: 120, max: 900, step: 10, suffix: "px", probe: { page: "collection" } },
        { path: "collectionPage.bannerMobileHeight", label: "Height on a phone", type: "slider", min: 120, max: 900, step: 10, suffix: "px", probe: { page: "collection", phone: true } },
      ] as Field[]),
      ...inGroup("Collections without a banner photo", [
        { path: "collectionPage.noBannerTitleAlign", label: "Place of the title", type: "choice", options: opts(["start", "Start"], ["center", "Middle"], ["end", "End"]), def: "start", probe: { page: "long" } },
        { path: "collectionPage.noBannerTitleSpacingTop", label: "Space above the title", type: "slider", min: 0, max: 200, suffix: "px", def: 24, probe: { page: "long" } },
        { path: "collectionPage.noBannerTitleSpacingBottom", label: "Space below the title", type: "slider", min: 0, max: 200, suffix: "px", def: 16, probe: { page: "long" } },
      ] as Field[]),
    ],
  },
  {
    id: "product",
    title: "Product page",
    about: "Photos, stock and delivery lines",
    heading: "Shop pages",
    page: "product",
    fields: [
      { path: "productPage.layout", label: "Photos", type: "choice", read: (c) => g(c).productPage.layout ?? c.older?.pdpLayout ?? "gallery_left", options: opts(["gallery_left", "Beside the details"], ["gallery_top", "Above the details"]), probe: { page: "product" } },
      { path: "productPage.optionStyle", label: "Choices show as", help: "Set a colour for each choice under Variants on the product. A choice with its own photo shows that photo.", type: "choice", options: opts(["text", "Buttons with words"], ["swatch", "Colours and photos"]), def: "text", probe: { page: "choices" } },
      { path: "productPage.showStockIndicator", label: "In stock line", type: "toggle", probe: { page: "product" } },
      { path: "productPage.showDeliveryIndicator", label: "Delivery line", type: "toggle", probe: { page: "product" } },
      { path: "productPage.showPickupIndicator", label: "Pickup line", type: "toggle", probe: { page: "product" } },
      { path: "productPage.showEarliestDelivery", label: "Earliest delivery", help: "From the same-day time in your shop settings.", type: "toggle", def: false, probe: { page: "product" } },
      { path: "productPage.showBnplWidget", label: "Pay in parts banner", help: "Shows when Tabby or Tamara is connected.", type: "toggle", probe: { manual: "needs a connected pay-later account; covered by storefront BnplWidgetCard tests" } },
      ...inGroup("Colours of these lines", [
        { path: "productPage.inStockColor", label: "In stock", type: "color", when: (c: Ctx) => g(c).productPage.showStockIndicator, probe: { page: "product", with: { "productPage.showStockIndicator": true } } },
        { path: "productPage.outOfStockColor", label: "Sold out", type: "color", when: (c: Ctx) => g(c).productPage.showStockIndicator, probe: { page: "soldOut", with: { "productPage.showStockIndicator": true } } },
        { path: "productPage.fulfillmentTextColor", label: "Delivery and pickup", type: "color", when: (c: Ctx) => g(c).productPage.showDeliveryIndicator || g(c).productPage.showPickupIndicator, probe: { page: "product", with: { "productPage.showDeliveryIndicator": true } } },
      ] as Field[]),
    ],
  },
  {
    id: "cart",
    title: "Cart",
    about: "Side panel or page, and how it moves",
    heading: "Shop pages",
    page: "cart",
    fields: [
      { path: "cart.layout", label: "The cart opens as", help: "Tap the cart at the top of the preview to see it.", type: "choice", read: cartLayout, options: opts(["drawer", "A side panel"], ["full_page", "Its own page"]) },
      { path: "cart.orderNote", label: "Customers can write a note", help: "The note shows on the order, the packing slip and the order email.", type: "toggle", def: false, probe: { page: "cart" } },
      { path: "cart.itemAnimation", label: "Products slide in and out", type: "toggle", def: false, probe: { page: "cart" } },
      { path: "cart.subtotalAnimation", label: "When the total changes", type: "choice", options: opts(["none", "Nothing"], ["flash", "Flash"], ["count", "Count"]), def: "none", when: drawerCart, probe: { with: { "cart.layout": "drawer" }, manual: "a half-second effect after a change; covered by storefront CartDrawer.test.tsx" } },
      ...inGroup("Side panel look", [
        { path: "drawers.schemeId", label: "Colours", type: "scheme", when: drawerCart, probe: { with: { "cart.layout": "drawer" }, open: "[data-fly-to-cart-target]" } },
        { path: "drawers.bordersStyle", label: "Edge line", type: "choice", options: opts(["none", "None"], ["solid", "Line"]), when: drawerCart, probe: { with: { "cart.layout": "drawer" }, open: "[data-fly-to-cart-target]" } },
        { path: "drawers.dropShadow", label: "Shadow", type: "toggle", when: drawerCart, probe: { with: { "cart.layout": "drawer" }, open: "[data-fly-to-cart-target]" } },
        { path: "drawers.animation", label: "Opens with", type: "choice", options: opts(["slide", "A slide"], ["slide-fade", "Slide and fade"], ["scale", "Grow"], ["none", "No movement"]), def: "slide", when: drawerCart, probe: { with: { "cart.layout": "drawer" }, open: "[data-fly-to-cart-target]" } },
      ] as Field[]),
    ],
  },
  {
    id: "motion",
    title: "Movement",
    about: "How lively the shop feels",
    heading: "Extras",
    fields: [
      { path: "motion.intensity", label: "How much movement", type: "choice", options: opts([null, "Automatic"], ["none", "None"], ["subtle", "A little"], ["standard", "Normal"], ["expressive", "Lively"]) },
      { path: "motion.speed", label: "Slower or faster", help: "Higher is slower.", type: "slider", min: 0.5, max: 2, step: 0.1, suffix: "x", def: 1, when: movement, probe: { with: { "motion.intensity": "standard" } } },
      { path: "motion.easing", label: "Feel", type: "select", options: opts(["standard", "Normal"], ["gentle", "Gentle"], ["snappy", "Snappy"], ["overshoot", "Bouncy"], ["linear", "Even"]), def: "standard", when: movement, probe: { with: { "motion.intensity": "expressive" } } },
      { path: "animations.pageTransition", label: "Fade between pages", type: "toggle", probe: { page: "home" } },
      { path: "animations.productCardTransition", label: "Smooth product cards", type: "toggle", probe: { page: "collection" } },
      { path: "animations.imageLoad", label: "Product photos fade in", type: "choice", options: opts(["none", "No"], ["fade", "Yes"]), def: "none", probe: { page: "collection" } },
      {
        path: "animations.flyToCart",
        label: "Product flies into the cart",
        type: "toggle",
        def: false,
        read: (c) => g(c).animations.addToCart === true && g(c).animations.addToCartStyle === "fly",
        write: (c, v) => {
          const next = writeAt(c, { kind: "global" }, "animations.addToCartStyle", v ? "fly" : "none");
          return v ? writeAt({ ...c, config: next }, { kind: "global" }, "animations.addToCart", true) : next;
        },
        probe: { manual: "plays after a product is added; covered by storefront/lib/fly-to-cart.test.tsx" },
      },
      { path: "motion.smoothScroll", label: "Glide when a link jumps down the page", type: "toggle", def: false },
      { path: "motion.scrollProgressBar", label: "Thin line that shows how far you scrolled", type: "toggle", def: false },
      { path: "motion.decorativeParallax", label: "Soft shapes that drift behind the page", type: "toggle", def: false, when: (c) => g(c).motion?.intensity !== "none" },
    ],
  },
  {
    id: "floating",
    title: "Floating buttons",
    about: "WhatsApp, back to top and your own",
    heading: "Extras",
    fields: [
      { path: "floatingElements.whatsapp.enabled", label: "WhatsApp button", help: "Uses the WhatsApp number in your shop details.", type: "toggle", write: (c, v) => writeFloating(c, "whatsapp.enabled", v) },
      { path: "floatingElements.whatsapp.position", label: "Side", type: "choice", options: opts(["bottom_right", "End"], ["bottom_left", "Start"]), def: "bottom_right", when: (c) => g(c).floatingElements?.whatsapp?.enabled === true, write: (c, v) => writeFloating(c, "whatsapp.position", v), probe: { with: { "floatingElements.whatsapp.enabled": true } } },
      { path: "floatingElements.backToTop.enabled", label: "Back to top", type: "toggle", def: false, write: (c, v) => writeFloating(c, "backToTop.enabled", v), probe: { open: "$scroll" } },
      { path: "floatingElements.customButtons", label: "Your own buttons", type: "floatingButtons", write: (c, v) => writeFloating(c, "customButtons", v) },
    ],
  },
  {
    id: "forms",
    title: "Menus and forms",
    about: "Drop-down menus and the sign-up box",
    heading: "Extras",
    fields: [
      { path: "popovers.schemeId", label: "Colours of drop-down menus", type: "scheme", probe: { hover: "[data-menu-row-item]:has-text('Guard more') > *", wait: 400 } },
      { path: "inputFields.focusAnimation", label: "Email box in the newsletter", type: "choice", options: opts(["none", "Plain"], ["float-label", "Label floats up"]), def: "none", when: (c) => c.config.sections.some((x) => x.type === "newsletter") },
    ],
  },
  {
    id: "css",
    title: "Custom CSS",
    about: "For a developer",
    heading: "Extras",
    fields: [{ path: "customCss.css", label: "CSS", type: "css", help: "Added to every page of your shop after the theme." }],
  },
];

function hasPageText(c: Ctx): boolean {
  return !!(g(c).collectionPage.textAboveProducts || g(c).collectionPage.textBelowProducts);
}
function drawerCart(c: Ctx): boolean {
  return cartLayout(c) === "drawer";
}
function cartLayout(c: Ctx): unknown {
  return g(c).cart.layout ?? c.older?.cartLayout ?? "full_page";
}
function buttonFill(c: Ctx): unknown {
  return g(c).buttons.fill ?? c.older?.buttonFill ?? "solid";
}
function iconStyle(c: Ctx): unknown {
  return g(c).icons.style ?? c.older?.iconStyle ?? "outline";
}
function movement(c: Ctx): boolean {
  const i = g(c).motion?.intensity;
  return !!i && i !== "none";
}
function writeFloating(c: Ctx, path: string, value: unknown): ThemeConfig {
  const current = { whatsapp: { enabled: false }, customButtons: [], ...g(c).floatingElements };
  return writeAt(c, { kind: "global" }, "floatingElements", setPath(current, path, value));
}

export const designPage = (id: string | null | undefined): DesignPage | undefined => DESIGN_PAGES.find((p) => p.id === id);

/** The colours a colour set really drives. `backgroundGradient` and `shadow` have no reader. */
export const SCHEME_COLOURS: { key: keyof ColorScheme; label: string }[] = [
  { key: "background", label: "Background" },
  { key: "text", label: "Text" },
  { key: "button", label: "Buttons" },
  { key: "buttonLabel", label: "Words on buttons" },
  { key: "secondaryButtonLabel", label: "Words on outline buttons" },
];
