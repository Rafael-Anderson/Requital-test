import { applyTemplateToConfig } from './apply-template';
import { cloneConfigWithFreshIds } from './clone-config';
import { DEFAULT_THEME_CONFIG } from './constants';
import { TEMPLATE_KEYS, THEME_TEMPLATES } from './templates';
import type { ThemeBlock, ThemeConfig } from './theme-config.types';

const block = (id: string, type: string, settings: Record<string, unknown> = {}): ThemeBlock => ({
  id,
  type,
  visible: true,
  order: 0,
  settings,
});

function myShop(): ThemeConfig {
  const c = cloneConfigWithFreshIds(DEFAULT_THEME_CONFIG);
  c.globalSettings.logo.defaultLogoUrl = '/uploads/logo.png';
  c.globalSettings.customCss = { css: '.x{}' };
  c.globalSettings.badges.saleLabel = 'Offer';
  Object.assign(c.globalSettings.badges, { ar: { saleLabel: 'عرض' } });
  c.header.settings.announcementBar = { enabled: true, messages: ['Open on Fridays'] };
  c.header.blocks.push(block('mine-contact', 'contact_bar_item', { kind: 'phone', value: '+971500000001', label: 'Shop' }));
  c.footer.blocks = [block('f1', 'footer_column', { title: 'About', links: [{ label: 'Us', url: '/about' }], color: '#f00' })];
  c.sections = [
    {
      id: 's-grid', type: 'product_grid', visible: true, order: 0,
      settings: { collectionId: 7, sectionTitle: 'Roses', columns: 6, cardStyle: 'filled', schemeId: 'gone' },
      blocks: [],
    },
    {
      id: 's-hero', type: 'hero', visible: true, order: 1,
      settings: { bannerImages: [{ url: '/uploads/a.jpg', linkUrl: '/x' }], height: 'small', background: { type: 'solid', color: '#123456' } },
      blocks: [block('h', 'heading', { text: 'Hello', color: '#ffffff' })],
    },
    {
      id: 's-text', type: 'rich_text', visible: false, order: 2,
      settings: { background: { type: 'image', imageUrl: '/uploads/b.jpg' } },
      blocks: [block('t', 'text', { text: '<p>Our words</p>', color: '#00ff00', fontSize: 30 })],
    },
  ];
  return c;
}

describe.each([...TEMPLATE_KEYS])('applyTemplateToConfig: %s', (key) => {
  const before = myShop();
  const frozen = JSON.stringify(before);
  const result = applyTemplateToConfig(before, THEME_TEMPLATES[key]);
  const byId = (id: string) => result.sections.find((s) => s.id === id)!;

  it('keeps every section, in order, with its visibility, photos, products and words', () => {
    expect(result.sections.map((s) => [s.id, s.type, s.visible, s.order])).toEqual(
      before.sections.map((s) => [s.id, s.type, s.visible, s.order]),
    );
    expect(byId('s-grid').settings).toMatchObject({ collectionId: 7, sectionTitle: 'Roses' });
    expect(byId('s-hero').settings.bannerImages).toEqual([{ url: '/uploads/a.jpg', linkUrl: '/x' }]);
    expect(byId('s-hero').blocks[0].settings).toEqual({ text: 'Hello', color: '#ffffff' });
    expect(byId('s-text').blocks[0].settings).toEqual({ text: '<p>Our words</p>' });
    expect(byId('s-text').settings.background).toEqual({ type: 'image', imageUrl: '/uploads/b.jpg' });
  });

  it('keeps the logo, custom CSS, labels, announcement, contact number and footer links', () => {
    expect(result.globalSettings.logo.defaultLogoUrl).toBe('/uploads/logo.png');
    expect(result.globalSettings.customCss).toEqual(before.globalSettings.customCss);
    expect(result.globalSettings.badges.saleLabel).toBe('Offer');
    expect(result.globalSettings.badges).toHaveProperty('ar.saleLabel', 'عرض');
    expect(result.header.settings.announcementBar).toEqual({ enabled: true, messages: ['Open on Fridays'] });
    expect(result.header.blocks.find((b) => b.id === 'mine-contact')?.settings.value).toBe('+971500000001');
    expect(result.footer.blocks).toHaveLength(1);
    expect(result.footer.blocks[0].settings).toEqual({ title: 'About', links: [{ label: 'Us', url: '/about' }] });
  });

  it("takes the template's look", () => {
    const t = THEME_TEMPLATES[key].globalSettings;
    expect(result.globalSettings.radius).toEqual(t.radius);
    expect(result.globalSettings.buttons).toEqual(t.buttons);
    expect(result.globalSettings.colorSchemes.map((s) => s.button)).toEqual(t.colorSchemes.map((s) => s.button));
    const grid = THEME_TEMPLATES[key].sections.find((s) => s.type === 'product_grid')!;
    expect(byId('s-grid').settings.columns).toBe(grid.settings.columns);
    expect(byId('s-hero').settings.background).toBeUndefined();
  });

  it('leaves no reference to a scheme or a header block that is not there', () => {
    const schemes = new Set(result.globalSettings.colorSchemes.map((s) => s.id));
    for (const s of result.sections) if (s.settings.schemeId) expect(schemes).toContain(s.settings.schemeId);
    const g = result.globalSettings;
    for (const id of [g.badges.saleSchemeId, g.badges.soldOutSchemeId, g.drawers.schemeId, g.popovers.schemeId]) {
      if (THEME_TEMPLATES[key].globalSettings.colorSchemes.some((s) => s.id === 'scheme-1')) expect(schemes).toContain(id);
    }
    const ids = new Set(result.header.blocks.map((b) => b.id));
    expect(ids.size).toBe(result.header.blocks.length);
    for (const row of (result.header.settings.rows as { blockIds: string[] }[] | undefined) ?? []) {
      for (const id of row.blockIds) expect(ids).toContain(id);
    }
  });

  it('does not change what it was given, and applying it twice changes nothing more', () => {
    expect(JSON.stringify(before)).toBe(frozen);
    const strip = (c: ThemeConfig) => JSON.stringify(c).replace(/(scheme|blk|sec|row|tpl)-[\w-]+/g, 'id');
    expect(strip(applyTemplateToConfig(result, THEME_TEMPLATES[key]))).toBe(strip(result));
  });

  it("gives an empty homepage the template's own sections", () => {
    const empty = { ...myShop(), sections: [] };
    expect(applyTemplateToConfig(empty, THEME_TEMPLATES[key]).sections.map((s) => s.type)).toEqual(
      THEME_TEMPLATES[key].sections.map((s) => s.type),
    );
  });
});
