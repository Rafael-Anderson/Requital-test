import type { ColorScheme, GlobalThemeSettings, ThemeBlock, ThemeConfig, ThemeSection } from './theme-config.types';

function generateId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Recursive — a block's own `blocks` (sub-blocks, e.g. Product card ->
// Media/Title/Price) get fresh ids too, at every depth.
function cloneBlock(block: ThemeBlock): ThemeBlock {
  return {
    ...block,
    id: generateId('blk'),
    settings: { ...block.settings },
    blocks: block.blocks?.map(cloneBlock),
  };
}

function cloneSectionShell(section: ThemeSection): ThemeSection {
  return {
    ...section,
    id: generateId('sec'),
    settings: { ...section.settings },
    blocks: section.blocks.map(cloneBlock),
  };
}

// Color scheme ids are referenced from several places (a section's own
// settings.schemeId, badges' saleSchemeId/soldOutSchemeId, drawers'/
// popovers' schemeId) — a naive fresh-id pass on colorSchemes alone would
// silently break every one of those references in the clone (they'd keep
// pointing at the SOURCE theme's scheme ids, which no longer exist in the
// clone). Build an old-id -> new-id map first, then rewrite every
// reference against it in a second pass, so a duplicated theme's "Edit
// scheme" links always point at its own cloned scheme.
function cloneColorSchemesWithRemap(schemes: ColorScheme[]): {
  clonedSchemes: ColorScheme[];
  idMap: Map<string, string>;
} {
  const idMap = new Map<string, string>();
  const clonedSchemes = schemes.map((scheme) => {
    const newId = generateId('scheme');
    idMap.set(scheme.id, newId);
    return { ...scheme, id: newId };
  });
  return { clonedSchemes, idMap };
}

// Unknown id (shouldn't happen against a well-formed config) passes
// through unchanged rather than silently vanishing the reference.
function remapSchemeId(id: string, idMap: Map<string, string>): string {
  return idMap.get(id) ?? id;
}

// C1 — same "map old id -> new id, then rewrite references" shape as
// cloneColorSchemesWithRemap above, for header.settings.rows[].blockIds
// (theme-builder-expansion Phase 3). Found via the C1/C2 scratch-shop pass:
// cloneBlock gives every header block a fresh id, but a row's blockIds keep
// referencing the SOURCE theme's ids — resolveHeaderRows then finds no
// match for any of them, and the "leftover" fallback dumps every block into
// the last row, silently collapsing a multi-row header preset/template into
// one row on every clone (fromTemplate creation and duplicateFromId both go
// through this same function). Only header blocks are top-level enough to
// be row-referenced — footer has no rows-equivalent concept, and neither
// header nor footer blocks nest sub-blocks with their own ids that a row
// could reference.
function cloneBlocksWithIdMap(blocks: ThemeBlock[]): { cloned: ThemeBlock[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const cloned = blocks.map((block) => {
    const newBlock = cloneBlock(block);
    idMap.set(block.id, newBlock.id);
    return newBlock;
  });
  return { cloned, idMap };
}

function remapHeaderRowBlockIds(settings: Record<string, unknown>, idMap: Map<string, string>): Record<string, unknown> {
  // Array.isArray narrows `unknown` to `any[]`, not `unknown[]` (a known TS
  // quirk) — the explicit `unknown[]` re-annotation keeps the .map callback
  // below honest instead of silently working in `any`.
  const rows: unknown[] | undefined = Array.isArray(settings.rows) ? (settings.rows as unknown[]) : undefined;
  if (!rows) return settings;
  const remapped = rows.map((row): unknown => {
    if (!row || typeof row !== 'object' || !Array.isArray((row as { blockIds?: unknown }).blockIds)) return row;
    const r = row as { blockIds: unknown[] };
    return { ...r, blockIds: r.blockIds.map((id) => (typeof id === 'string' ? (idMap.get(id) ?? id) : id)) };
  });
  return { ...settings, rows: remapped };
}

// Fresh ids on clone (theme duplication and the DEFAULT_THEME_CONFIG
// starting point) so two themes never share a section/block/scheme id — the
// admin editor's selection state and the storefront's React keys both rely
// on ids being unique per theme. Exported (not just used internally) since
// it's a pure function directly unit-tested in themes.service.spec.ts —
// see that file for the scheme-reference-remap-on-clone case specifically.
export function cloneConfigWithFreshIds(source: ThemeConfig): ThemeConfig {
  const { clonedSchemes, idMap } = cloneColorSchemesWithRemap(source.globalSettings.colorSchemes);

  const globalSettings: GlobalThemeSettings = {
    ...source.globalSettings,
    colorSchemes: clonedSchemes,
    badges: {
      ...source.globalSettings.badges,
      saleSchemeId: remapSchemeId(source.globalSettings.badges.saleSchemeId, idMap),
      soldOutSchemeId: remapSchemeId(source.globalSettings.badges.soldOutSchemeId, idMap),
      ...(source.globalSettings.badges.newSchemeId
        ? { newSchemeId: remapSchemeId(source.globalSettings.badges.newSchemeId, idMap) }
        : {}),
    },
    drawers: {
      ...source.globalSettings.drawers,
      schemeId: remapSchemeId(source.globalSettings.drawers.schemeId, idMap),
    },
    popovers: {
      ...source.globalSettings.popovers,
      schemeId: remapSchemeId(source.globalSettings.popovers.schemeId, idMap),
    },
  };

  const cloneSection = (section: ThemeSection): ThemeSection => {
    const cloned = cloneSectionShell(section);
    const schemeId = cloned.settings.schemeId;
    if (typeof schemeId === 'string') {
      cloned.settings = { ...cloned.settings, schemeId: remapSchemeId(schemeId, idMap) };
    }
    return cloned;
  };

  const { cloned: headerBlocks, idMap: headerIdMap } = cloneBlocksWithIdMap(source.header.blocks);

  return {
    globalSettings,
    header: { settings: remapHeaderRowBlockIds(source.header.settings, headerIdMap), blocks: headerBlocks },
    footer: { ...source.footer, blocks: source.footer.blocks.map(cloneBlock) },
    sections: source.sections.map(cloneSection),
  };
}
