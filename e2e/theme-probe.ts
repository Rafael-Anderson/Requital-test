import type { Frame, Page } from '@playwright/test';
import {
  makeCtx, readField, sectionsInOrder, setPath, withContainerBlocks, writeAt, writeField,
  type Ctx, type Field, type Scope,
} from '../admin/lib/theme/schema';
import { applyHeaderLayout, HEADER_LAYOUTS } from '../admin/lib/theme/sections';
import type { ThemeConfig, ThemeSection } from '../admin/lib/types';

// How the settings guard looks at the shop. It drives the real storefront in an iframe of the admin's
// address, the way the builder does, and turns what a shopper would see into one string: sizes, places,
// colours, fonts, words, pictures, links and movement. Class names and data attributes are left out on
// purpose: a setting that only changes those changes nothing for a shopper.

export interface ProbeData {
  collectionId: number;
  otherCollectionId: number;
  brandIds: number[];
}

/** Runs inside the shop. */
export function look(): string {
  const PROPS = [
    'display', 'visibility', 'opacity', 'color', 'background-color', 'background-image', 'background-size', 'background-position',
    'border-top-width', 'border-top-color', 'border-top-style', 'border-bottom-width', 'border-bottom-color', 'border-bottom-style', 'border-left-width',
    'border-top-left-radius', 'border-bottom-right-radius', 'box-shadow', 'outline-width', 'font-family', 'font-size', 'font-weight', 'font-style',
    'letter-spacing', 'line-height', 'text-align', 'text-transform', 'text-decoration-line', 'text-shadow', 'transform', 'translate', 'scale', 'rotate',
    'filter', 'backdrop-filter', 'clip-path', 'mask-image', 'mix-blend-mode', 'object-fit', 'object-position', 'aspect-ratio', 'position', 'z-index',
    'overflow-x', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'transition-duration', 'transition-delay', 'transition-timing-function',
    'transition-property', 'animation-name', 'animation-duration', 'animation-delay', 'animation-timing-function',
  ];
  const ATTRS = ['src', 'href', 'alt', 'placeholder', 'target', 'aria-label', 'aria-hidden', 'open'];
  const IN = ['opacity', 'transform', 'filter', 'clip-path'];
  // Movement ends at its last picture; one that never ends is held at its first.
  for (const a of document.getAnimations()) {
    try {
      if (a.effect?.getComputedTiming().endTime === Infinity) {
        a.pause();
        a.currentTime = 0;
      } else a.finish();
    } catch {
      /* already gone */
    }
  }
  const out: string[] = [getComputedStyle(document.documentElement).scrollBehavior];
  const visit = (el: Element) => {
    if (['SCRIPT', 'STYLE', 'NEXTJS-PORTAL', 'NOSCRIPT', 'NEXT-ROUTE-ANNOUNCER'].includes(el.tagName) || el.closest('[data-preview-chrome],[data-testid="preview-section-outline"],[data-testid="preview-section-chip"],[aria-label="Drag to reorder section"],[data-product-card-link]')) return;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const row = [el.tagName, Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)].join(' ');
    if (style.display === 'none') {
      out.push(`${el.tagName} none`);
      return;
    }
    const pseudo = ['::before', '::after'].map((p) => {
      const s = getComputedStyle(el, p);
      return s.content === 'none' || s.content === 'normal' ? '' : `${s.content}${s.backgroundImage}${s.backgroundColor}${s.width}${s.height}${s.transform}${s.opacity}${s.animationName}${s.clipPath}`;
    });
    const words = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent?.trim()).join('');
    out.push([row, PROPS.map((p) => (p === 'position' && el.hasAttribute('data-requital-toplevel-section') ? 'static' : style.getPropertyValue(p))).join(';'), ATTRS.map((a) => el.getAttribute(a) ?? '').join('|'), pseudo.join(), words].join('~'));
    for (const child of el.children) visit(child);
  };
  visit(document.body);
  // What a section looks like before it moves in.
  for (const el of document.querySelectorAll<HTMLElement>('.theme-anim-visible')) {
    const t = el.style.transition;
    el.style.transition = 'none';
    el.classList.remove('theme-anim-visible');
    const s = getComputedStyle(el);
    out.push(`in ${IN.map((p) => s.getPropertyValue(p)).join(';')}`);
    el.classList.add('theme-anim-visible');
    void getComputedStyle(el).opacity;
    el.style.transition = t;
  }
  return out.join('\n');
}

const isOwnKind = (key: string) => /^(global|header|\$hero|\$viewAll):/.test(key);

/** The value a probe asks for, with its placeholders filled in. */
function given(value: unknown, data: ProbeData, config: ThemeConfig, blockId?: string): unknown {
  if (value === '$collection') return data.collectionId;
  if (value === '$photos') return PHOTOS;
  if (value === '$logoZone') return config.header.blocks.find((b) => b.type === 'logo')?.settings.zone ?? 'left';
  if (value === '$zoneRow') return [{ id: 'guard', align: 'zones', blockIds: config.header.blocks.map((b) => b.id).concat(blockId ?? []) }];
  return value;
}

export const PHOTOS = [{ url: '/uploads/guard-1.png' }, { url: '/uploads/guard-2.png' }];

function patchSections(config: ThemeConfig, match: (s: ThemeSection) => boolean, fn: (s: ThemeSection) => ThemeSection): ThemeConfig {
  return { ...config, sections: config.sections.map((s) => (match(s) ? fn(s) : s)) };
}

/** `config` with everything in place that this setting needs before it can show. */
export function prepared(config: ThemeConfig, field: Field, scope: Scope, siblings: Field[], data: ProbeData): ThemeConfig {
  let next = config;
  const blockId = scope.kind === 'block' ? scope.id : undefined;
  for (const [key, raw] of Object.entries(field.probe?.with ?? {})) {
    const value = given(raw, data, next, blockId);
    const path = key.slice(key.indexOf(':') + 1);
    if (key.startsWith('global:')) next = writeAt(makeCtx(next, scope), { kind: 'global' }, path, value);
    else if (key.startsWith('header:')) next = writeAt(makeCtx(next, scope), { kind: 'header' }, path, value);
    else if (key.startsWith('$hero:')) next = patchSections(next, (s) => s.type === 'hero', (s) => ({ ...s, settings: setPath(s.settings, path, value) }));
    else if (key.startsWith('$viewAll:')) {
      const dress = (blocks: ThemeSection['blocks']): ThemeSection['blocks'] =>
        blocks.map((b) => (b.type === 'view_all_button' ? { ...b, settings: setPath(b.settings, path, value) } : b.blocks ? { ...b, blocks: dress(b.blocks) } : b));
      next = patchSections(next, (s) => s.type === 'featured_collections', (s) => ({ ...s, blocks: dress(s.blocks) }));
    } else {
      const sibling = siblings.find((f) => f.path === key);
      const ctx = makeCtx(next, scope);
      next = sibling ? writeField(sibling, ctx, value) : writeAt(ctx, field.at ? { kind: field.at } : scope, key, value);
    }
  }
  return next;
}

/** Every value the panel offers for this setting (two far apart ones where there is no end to them). */
export function valuesFor(field: Field, ctx: Ctx, data: ProbeData): unknown[] {
  if (field.probe?.values) return field.probe.values;
  switch (field.type) {
    case 'toggle':
      return [false, true];
    case 'choice':
    case 'select':
      return (field.options ?? []).filter((o) => o.value !== null).map((o) => o.value);
    case 'slider':
      return [field.min, field.max];
    case 'color':
      return ['#ff00aa', '#00aa55'];
    case 'font':
      return ['Lora', 'Oswald'];
    case 'text':
      return ['Guard one', 'Guard two'];
    case 'rich':
    case 'richBlock':
    case 'html':
      return ['<p>Guard <strong>one</strong></p>', '<p>Guard two</p>'];
    case 'image':
      return ['/uploads/guard-1.png', '/uploads/guard-2.png'];
    case 'scheme':
      return ctx.config.globalSettings.colorSchemes.map((s) => s.id);
    case 'background':
      return [
        { type: 'solid', color: '#ffeecc' },
        { type: 'gradient', gradientFrom: '#ffeecc', gradientTo: '#ccddff' },
        { type: 'image', imageUrl: '/uploads/guard-1.png' },
      ];
    case 'spot':
      return ['top', 'center', 'bottom'].flatMap((v) => ['left', 'center', 'right'].map((x) => `${v}-${x}`));
    case 'collection':
      return [data.collectionId, data.otherCollectionId];
    case 'collections':
      return [[data.collectionId], [data.otherCollectionId]].map((ids) => ids.map(String));
    case 'brands':
      return data.brandIds.slice(0, 2).map((id) => [String(id)]);
    case 'tabs':
      return [
        [{ id: 'a', label: 'One', collectionId: data.collectionId }],
        [{ id: 'a', label: 'One', collectionId: data.collectionId }, { id: 'b', label: 'Two', collectionId: data.otherCollectionId }],
      ];
    case 'link':
      return ['/collections/guard', 'https://example.com/guard'];
    case 'links':
      return [[{ label: 'Guard', url: '/one' }], [{ label: 'Guard', url: '/two' }, { label: 'More', url: '/three' }]];
    case 'socials':
      return [[{ platform: 'instagram', url: 'https://instagram.com/guard' }], [{ platform: 'tiktok', url: 'https://tiktok.com/@guard' }]];
    case 'messages':
      return [['Guard one'], ['Guard two']];
    case 'slides':
      return [[], PHOTOS.slice(0, 1), PHOTOS];
    case 'headerLayout':
      return HEADER_LAYOUTS.map((l) => l.key);
    case 'floatingButtons':
      return [
        [{ id: 'g1', label: 'Guard', url: '/one', position: 'bottom_right' }],
        [{ id: 'g1', label: 'Guard', url: '/one', position: 'bottom_left' }],
      ];
    case 'css':
      return ['body{outline:3px solid red}', 'body{letter-spacing:3px}'];
    default:
      return [];
  }
}

export function written(field: Field, config: ThemeConfig, scope: Scope, value: unknown): ThemeConfig {
  const ctx = makeCtx(config, scope);
  if (field.type === 'headerLayout') return applyHeaderLayout(config, String(value));
  if (field.type === 'cardParts') {
    const now = readField(field, ctx) as string[];
    const part = String(value);
    return writeField(field, ctx, now.includes(part) ? now.filter((p) => p !== part) : [...now, part]);
  }
  return writeField(field, ctx, value);
}

/** The shop in a frame, held by a page on the admin's address, because it only listens to the admin. */
export class ShopFrame {
  private constructor(
    readonly page: Page,
    readonly frame: Frame,
    private readonly height: number,
  ) {}

  static async open(page: Page, adminUrl: string, src: string, size: { width: number; height: number }): Promise<ShopFrame> {
    await page.setViewportSize(size);
    // No photo service, no uploads: every picture is the same small one, whatever its address.
    await page.route(/\.(png|jpe?g|webp)(\?|$)|placehold\.co|\/_next\/image/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#9ab"/></svg>' }));
    // A real address of the admin: Chromium lets no made-up page open one on this computer.
    await page.goto(`${adminUrl}/robots.txt`);
    await page.evaluate((url) => {
      addEventListener('message', (e) => {
        if (e.data?.type === 'preview-selection-request') (window as unknown as { ready: boolean }).ready = true;
      });
      document.body.innerHTML = '<iframe style="border:0;width:100vw;height:100vh;display:block"></iframe>';
      document.body.style.margin = '0';
      document.querySelector('iframe')!.src = url;
    }, src);
    await page.waitForFunction('window.ready', null, { timeout: 90_000 });
    const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith(src.split('?')[0]));
    if (!frame) throw new Error(`the shop did not open: ${src}`);
    await frame.waitForLoadState('networkidle').catch(() => undefined);
    return new ShopFrame(page, frame, size.height);
  }

  async show(config: ThemeConfig): Promise<void> {
    await this.page.bringToFront(); // a tab behind another one draws once a second
    await this.page.evaluate((c) => document.querySelector('iframe')!.contentWindow!.postMessage({ type: 'theme-config-update', config: c }, '*'), config as unknown);
    await this.frame.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 20)))));
  }

  /** The look once it has stopped changing. */
  private async still(): Promise<string> {
    let before = await this.frame.evaluate(look);
    for (let i = 0; i < 25; i++) {
      await this.page.waitForTimeout(30);
      const now = await this.frame.evaluate(look);
      if (now === before) return now;
      before = now;
    }
    return before;
  }

  async see(probe: Field['probe']): Promise<string> {
    if (probe?.hover) {
      await this.frame.locator(probe.hover).first().hover({ force: true });
      if (probe.wait) await this.page.waitForTimeout(probe.wait);
      const over = await this.still();
      await this.page.mouse.move(0, 0);
      return over;
    }
    if (probe?.open === '$scroll') {
      const top = await this.still();
      await this.page.setViewportSize({ width: this.page.viewportSize()!.width, height: 600 });
      for (const y of [150, 400, 900]) {
        await this.frame.evaluate((to) => window.scrollTo(0, to), y);
        await this.page.waitForTimeout(80);
      }
      const down = await this.still();
      await this.frame.evaluate(() => window.scrollTo(0, 0));
      await this.page.setViewportSize({ width: this.page.viewportSize()!.width, height: this.height });
      return `${top}\n${down}`;
    }
    if (probe?.open) {
      const closed = await this.still();
      const button = this.frame.locator(probe.open).filter({ visible: true }).first();
      if (!(await button.count())) return closed;
      await button.click({ force: true });
      const open = await this.still();
      await this.page.keyboard.press('Escape');
      await this.page.mouse.move(0, 0);
      await this.still();
      return `${closed}\n${open}`;
    }
    return this.still();
  }
}
