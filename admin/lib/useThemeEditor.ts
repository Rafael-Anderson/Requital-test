"use client";

// All state of the theme builder: the draft, its undo history, saving, publishing and what is open.
// The panels and the preview only read from here and call these functions.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  API_URL,
  ApiError,
  getStaffCsrfToken,
  getTheme,
  getThemeBuilder,
  getThemeVersion,
  previewThemeTemplate,
  publishTheme,
  updateThemeDraft,
} from "@/lib/api";
import { adoptLegacyAnnouncement } from "@/lib/announcement-adopt";
import { confirmDialog } from "@/lib/dialogs";
import {
  ANNOUNCEMENT_ID,
  FOOTER_ID,
  HEADER_ID,
  containerBlocks,
  designPage,
  findBlock,
  mapBlock,
  sectionsInOrder,
  withContainerBlocks,
  type OlderLook,
} from "@/lib/theme/schema";
import { addPart, applyHeaderLayout, arrangeParts, dropPart, kindOf, movePart, newId, newSection } from "@/lib/theme/sections";
import type { AnnouncementBarConfig, Theme, ThemeBlock, ThemeConfig, ThemeSection, ThemeSectionType, ThemeSettings } from "@/lib/types";
import { useToast } from "@/components/ui/Toast";

export type DevicePreview = "desktop" | "tablet" | "mobile";
export type BuilderTab = "sections" | "design";
/** saved: the draft on the server is what you see. conflict: another window saved first. */
export type SaveState = "saved" | "unsaved" | "saving" | "error" | "conflict";

export interface OpenView {
  tab: BuilderTab;
  /** Sections: a section id or a header / footer / announcement id. */
  node: string | null;
  /** The part of that section that is unfolded. */
  part: string | null;
  /** Design: the open page. */
  page: string | null;
}

/** A look that is shown but not used yet: a template, or an earlier published version. */
export interface Proposal {
  kind: "template" | "version";
  key: string;
  title: string;
  config: ThemeConfig;
}

const SAVE_AFTER_MS = 1200;
const STEP_MS = 900;
const OWN_BACK_MS = 2000;
const MAX_STEPS = 100;
/** Browsers drop a "keepalive" request above 64 KB, so a bigger draft asks before the page closes. */
const KEEPALIVE_LIMIT = 60_000;
const CLOSED: OpenView = { tab: "sections", node: null, part: null, page: null };

/** Text of a value that does not depend on key order (MySQL reorders the keys of saved JSON). */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * What the shop had before this builder, carried into the draft when it is opened: the notification
 * bar, and for a theme that was never live the old homepage photos. Kept out of the undo history and
 * only saved with the first real change.
 */
export function carryOver(theme: Theme, older: ThemeSettings | null): ThemeConfig {
  let config = theme.config;
  if (!older) return config;
  const bar = adoptLegacyAnnouncement(config.header.settings.announcementBar as AnnouncementBarConfig | undefined, older);
  if (bar) config = { ...config, header: { ...config.header, settings: { ...config.header.settings, announcementBar: bar } } };
  const hero = config.sections.find((s) => s.type === "hero");
  if (!theme.isPublished && !theme.publishedConfig && hero && hero.settings.bannerImages === undefined && (older.images?.length || older.heroText)) {
    const settings = { ...hero.settings, bannerImages: older.images ?? [], ...(older.heroText ? { heroText: older.heroText } : {}) };
    config = { ...config, sections: config.sections.map((s) => (s.id === hero.id ? { ...s, settings } : s)) };
  }
  return config;
}

/** Finds what an id belongs to: a section, one of the fixed rows, or a part inside one of them. */
export function locate(config: ThemeConfig, id: string): { node: string; part: string | null } | null {
  if ([HEADER_ID, FOOTER_ID, ANNOUNCEMENT_ID].includes(id) || config.sections.some((s) => s.id === id)) return { node: id, part: null };
  for (const container of [HEADER_ID, FOOTER_ID, ...config.sections.map((s) => s.id)]) {
    if (findBlock(containerBlocks(config, container), id)) return { node: container, part: id };
  }
  return null;
}

export function viewFromQuery(params: URLSearchParams, config: ThemeConfig): OpenView {
  if (params.get("panel") !== "sections" && (params.get("panel") === "design" || params.get("open"))) {
    return { ...CLOSED, tab: "design", page: designPage(params.get("open"))?.id ?? null };
  }
  const at = params.get("node") ? locate(config, params.get("node")!) : null;
  return { ...CLOSED, node: at?.node ?? null, part: at?.part ?? null };
}

export function useThemeEditor(themeId: number) {
  const toast = useToast();
  const [theme, setTheme] = useState<Theme | null>(null);
  const [config, setConfig] = useState<ThemeConfig | null>(null);
  const [older, setOlder] = useState<ThemeSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<OpenView>(CLOSED);
  const [device, setDevice] = useState<DevicePreview>("desktop");
  const [previewPath, setPreviewPath] = useState("");
  // The preview in Arabic, with the Arabic texts in the panel.
  const [arabic, setArabic] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [publishing, setPublishing] = useState(false);
  // Remounts the preview, so it reads what is saved instead of what was sent to it.
  const [previewKey, setPreviewKey] = useState(0);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const proposalRef = useRef(proposal);
  useEffect(() => {
    proposalRef.current = proposal;
  }, [proposal]);
  // While something is dragged in the panel, the preview must not catch the pointer.
  const [isDragging, setIsDragging] = useState(false);
  // "Show me this setting": the search asks the open panel to scroll to a field.
  const [spotlight, setSpotlight] = useState<{ path: string; nonce: number } | null>(null);

  const themeRef = useRef<Theme | null>(null);
  const configRef = useRef<ThemeConfig | null>(null);
  const savedRef = useRef<ThemeConfig | null>(null); // the exact object last written
  const stateRef = useRef<SaveState>("saved");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const steps = useRef<ThemeConfig[]>([]);
  const at = useRef(0);
  const lastStep = useRef<{ key: string; time: number } | null>(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });

  const mark = useCallback((next: SaveState) => {
    stateRef.current = next;
    setSaveState(next);
  }, []);

  const takeTheme = useCallback((t: Theme) => {
    themeRef.current = t;
    setTheme(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [t, legacy] = await Promise.all([getThemeBuilder(themeId), getTheme().catch(() => null)]);
      const start = carryOver(t, legacy);
      takeTheme(t);
      setOlder(legacy);
      configRef.current = start;
      savedRef.current = start;
      steps.current = [start];
      at.current = 0;
      lastStep.current = null;
      setHistory({ canUndo: false, canRedo: false });
      setConfig(start);
      setProposal(null);
      mark("saved");
      setView(viewFromQuery(new URLSearchParams(window.location.search), start));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [themeId, takeTheme, mark]);

  useEffect(() => {
    void load();
  }, [load]);

  // --- saving ---

  /** One request at a time: each one says which revision it started from. */
  const send = useCallback(
    <T,>(run: (baseRevision: number) => Promise<T>): Promise<T> => {
      const next = queue.current.then(() => run(themeRef.current!.revision));
      queue.current = next.catch(() => {});
      return next;
    },
    [],
  );

  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    if (stateRef.current === "conflict") return false;
    try {
      while (configRef.current && configRef.current !== savedRef.current) {
        const sent = configRef.current;
        mark("saving");
        const updated = await send((baseRevision) => updateThemeDraft(themeId, { config: sent, baseRevision }));
        savedRef.current = sent;
        takeTheme(updated);
      }
      mark("saved");
      return true;
    } catch (err) {
      mark(err instanceof ApiError && err.status === 409 ? "conflict" : "error");
      if (!(err instanceof ApiError && err.status === 409)) {
        toast(err instanceof Error && err.message ? `Not saved: ${err.message}` : "Not saved. Check your connection and try again.", "error");
      }
      return false;
    }
  }, [themeId, mark, send, takeTheme, toast]);

  const apply = useCallback(
    (next: ThemeConfig) => {
      configRef.current = next;
      setConfig(next);
      if (stateRef.current === "conflict") return;
      if (stateRef.current !== "saving") mark("unsaved");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
    },
    [mark, save],
  );

  const refreshHistory = useCallback(() => {
    setHistory({ canUndo: at.current > 0, canRedo: at.current < steps.current.length - 1 });
  }, []);

  /**
   * Every change goes through here. Changes with the same `key` in quick succession (typing, moving a
   * slider) are one step to undo.
   */
  const change = useCallback(
    (next: ThemeConfig, key?: string) => {
      if (!configRef.current || next === configRef.current) return;
      const now = Date.now();
      const joins = !!key && lastStep.current?.key === key && now - lastStep.current.time < STEP_MS && at.current > 0;
      const kept = steps.current.slice(0, at.current + (joins ? 0 : 1));
      kept.push(next);
      steps.current = kept.slice(-MAX_STEPS);
      at.current = steps.current.length - 1;
      lastStep.current = key ? { key, time: now } : null;
      refreshHistory();
      apply(next);
    },
    [apply, refreshHistory],
  );

  const travel = useCallback(
    (delta: -1 | 1) => {
      const to = at.current + delta;
      if (to < 0 || to >= steps.current.length) return;
      at.current = to;
      lastStep.current = null;
      refreshHistory();
      const next = steps.current[to];
      apply(next);
      // Stay where you are, unless that section or part is gone.
      setView((v) => {
        if (!v.node) return v;
        if (!locate(next, v.node)) return { ...v, node: null, part: null };
        return v.part && !locate(next, v.part) ? { ...v, part: null } : v;
      });
    },
    [apply, refreshHistory],
  );
  const undo = useCallback(() => travel(-1), [travel]);
  const redo = useCallback(() => travel(1), [travel]);

  // Ctrl+Z and friends, except inside a text box, where the browser's own undo belongs.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || proposal) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range"))) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo();
      else undo();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [undo, redo, proposal]);

  // Leaving: inside the admin the last change is saved on the way out. A closing tab gets one more
  // request; when that cannot work (too big, or the last save failed) the browser asks first.
  useEffect(() => {
    const pending = () => configRef.current && themeRef.current && configRef.current !== savedRef.current;
    function onHide() {
      if (!pending() || stateRef.current === "conflict") return;
      fetch(`${API_URL}/themes/${themeId}`, {
        method: "PATCH",
        keepalive: true,
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": getStaffCsrfToken() ?? "" },
        body: JSON.stringify({ config: configRef.current }),
      }).catch(() => {});
    }
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!pending()) return;
      const stuck = stateRef.current === "error" || stateRef.current === "conflict";
      if (stuck || JSON.stringify(configRef.current).length > KEEPALIVE_LIMIT) e.preventDefault();
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onHide);
      if (timer.current) clearTimeout(timer.current);
      if (pending() && stateRef.current !== "conflict") {
        const last = configRef.current!;
        void send((baseRevision) => updateThemeDraft(themeId, { config: last, baseRevision })).catch(() => {});
        savedRef.current = last;
      }
    };
  }, [themeId, send]);

  /** Another window saved first: keep what is on this screen and save it over that version. */
  const keepMine = useCallback(async () => {
    try {
      const latest = await getThemeBuilder(themeId);
      themeRef.current = latest;
      savedRef.current = null;
      mark("unsaved");
      await save();
    } catch {
      toast("Could not reach the server. Try again.", "error");
    }
  }, [themeId, mark, save, toast]);

  const rename = useCallback(
    async (name: string) => {
      try {
        takeTheme(await send((baseRevision) => updateThemeDraft(themeId, { name, baseRevision })));
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) mark("conflict");
        else toast("The name was not saved. Try again.", "error");
      }
    },
    [themeId, send, takeTheme, mark, toast],
  );

  const publish = useCallback(async () => {
    setPublishing(true);
    try {
      if (!(await save())) return;
      // A draft that only carries the older bar or photos over has not been written yet.
      if (themeRef.current && stable(configRef.current) !== stable(themeRef.current.config)) {
        const sent = configRef.current!;
        takeTheme(await send((baseRevision) => updateThemeDraft(themeId, { config: sent, baseRevision })));
      }
      takeTheme(await send((baseRevision) => publishTheme(themeId, baseRevision)));
      setPreviewKey((v) => v + 1);
      toast("Published. Your shop is up to date.", "success");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) mark("conflict");
      else toast(err instanceof Error && err.message ? `Not published: ${err.message}` : "Not published. Try again.", "error");
    } finally {
      setPublishing(false);
    }
  }, [themeId, save, send, takeTheme, mark, toast]);

  // --- going back ---

  const published = theme?.publishedConfig ?? null;
  const publishedText = useMemo(() => (published ? stable(published) : null), [published]);
  /** The draft differs from the live shop (always, for a theme that was never published). */
  const unpublished = useMemo(() => !theme?.isPublished || !config || stable(config) !== publishedText, [theme?.isPublished, config, publishedText]);

  const discard = useCallback(async () => {
    const back = themeRef.current?.publishedConfig ?? steps.current[0];
    const live = !!themeRef.current?.publishedConfig;
    const ok = await confirmDialog({
      title: live ? "Go back to the published version?" : "Undo everything?",
      message: live
        ? "Your draft becomes the same as the version you last published. Undo brings your changes back while this page is open."
        : "Your draft goes back to how it was when you opened it. Undo brings your changes back while this page is open.",
      confirmLabel: "Go back",
      destructive: true,
    });
    if (ok) change(back);
  }, [change]);

  const showTemplate = useCallback(
    async (key: string, title: string) => {
      try {
        const res = await previewThemeTemplate(themeId, key, configRef.current!);
        // The home page is where a look shows best.
        if (!proposalRef.current) setPreviewPath("");
        setProposal({ kind: "template", key, title, config: res.config });
      } catch {
        toast("The template could not be shown. Try again.", "error");
      }
    },
    [themeId, toast],
  );

  const showVersion = useCallback(
    async (versionId: number, title: string) => {
      try {
        const res = await getThemeVersion(themeId, versionId);
        setProposal({ kind: "version", key: String(versionId), title, config: res.config });
      } catch {
        toast("That version could not be opened. Try again.", "error");
      }
    },
    [themeId, toast],
  );

  const acceptProposal = useCallback(() => {
    if (!proposal) return;
    setProposal(null);
    setView(CLOSED);
    change(proposal.config);
    toast(proposal.kind === "template" ? `${proposal.title} is now your draft. Publish when you are happy with it.` : "That version is now your draft. Publish to put it live.", "success");
  }, [proposal, change, toast]);

  // --- what is open, mirrored in the address so a link and the browser's back button work ---

  const pushed = useRef(false);
  const leftAt = useRef(0);
  const open = view.tab === "sections" ? view.node : view.page;
  useEffect(() => {
    if (loading || !configRef.current) return;
    const url = new URL(window.location.href);
    const before = url.searchParams.get("node") || url.searchParams.get("open");
    for (const k of ["panel", "node", "open"]) url.searchParams.delete(k);
    if (view.tab === "design") url.searchParams.set("panel", "design");
    else if (view.node) url.searchParams.set("panel", "sections");
    if (view.tab === "sections" && view.node) url.searchParams.set("node", view.part ?? view.node);
    if (view.tab === "design" && view.page) url.searchParams.set("open", view.page);
    if (url.href === window.location.href) return;
    if (open && !before) {
      window.history.pushState(null, "", url);
      pushed.current = true;
    } else {
      window.history.replaceState(null, "", url);
      if (!open) pushed.current = false;
    }
  }, [view, open, loading]);

  useEffect(() => {
    function onPop() {
      if (!configRef.current) return;
      pushed.current = false;
      // Our own Back button, arriving late: something else may be open by now. Keep that, and only
      // write it into the address again.
      if (Date.now() - leftAt.current < OWN_BACK_MS) {
        leftAt.current = 0;
        setView((v) => ({ ...v }));
        return;
      }
      setView(viewFromQuery(new URLSearchParams(window.location.search), configRef.current));
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const select = useCallback((id: string | null) => {
    if (!id) return setView((v) => ({ ...v, node: null, part: null }));
    const found = configRef.current && locate(configRef.current, id);
    if (found) setView({ ...CLOSED, ...found });
  }, []);
  const openPart = useCallback((part: string | null) => setView((v) => (v.part === part ? v : { ...v, part })), []);
  const openTab = useCallback((tab: BuilderTab) => setView({ ...CLOSED, tab }), []);
  const openPage = useCallback((page: string | null) => setView({ ...CLOSED, tab: "design", page }), []);
  const back = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      leftAt.current = Date.now();
      window.history.back();
    }
    // Close now, not when the browser gets there: it can be slow, and a link followed inside the
    // preview is a step of its own, so the browser's Back may not reach us at all.
    setView((v) => ({ ...CLOSED, tab: v.tab }));
  }, []);
  const pointAt = useCallback((path: string) => setSpotlight((s) => ({ path, nonce: (s?.nonce ?? 0) + 1 })), []);

  // --- sections ---

  const edit = useCallback(
    (fn: (c: ThemeConfig) => ThemeConfig, key?: string) => {
      if (configRef.current) change(fn(configRef.current), key);
      return configRef.current;
    },
    [change],
  );

  const setSections = useCallback(
    (fn: (list: ThemeSection[]) => ThemeSection[]) =>
      edit((c) => ({ ...c, sections: fn(sectionsInOrder(c)).map((s, order) => (s.order === order ? s : { ...s, order })) })),
    [edit],
  );

  const addSection = useCallback(
    (type: ThemeSectionType, index?: number) => {
      const section = newSection(type);
      setSections((list) => {
        const next = [...list];
        next.splice(index ?? next.length, 0, section);
        return next;
      });
      setView({ ...CLOSED, node: section.id });
    },
    [setSections],
  );

  const removeSection = useCallback(
    (id: string) => {
      setSections((list) => list.filter((s) => s.id !== id));
      setView((v) => (v.node === id ? { ...v, node: null, part: null } : v));
      toast("Section deleted. Undo brings it back.", "success");
    },
    [setSections, toast],
  );

  const duplicateSection = useCallback(
    (id: string) => {
      const fresh = (blocks: ThemeBlock[]): ThemeBlock[] =>
        blocks.map((b) => ({ ...structuredClone(b), id: newId("blk"), ...(b.blocks ? { blocks: fresh(b.blocks) } : {}) }));
      const copyId = newId("sec");
      setSections((list) => {
        const i = list.findIndex((s) => s.id === id);
        if (i < 0) return list;
        const copy = { ...structuredClone(list[i]), id: copyId, blocks: fresh(list[i].blocks) };
        return [...list.slice(0, i + 1), copy, ...list.slice(i + 1)];
      });
      setView({ ...CLOSED, node: copyId });
    },
    [setSections],
  );

  const orderSections = useCallback(
    (ids: string[]) => setSections((list) => [...ids.map((id) => list.find((s) => s.id === id)!).filter(Boolean), ...list.filter((s) => !ids.includes(s.id))]),
    [setSections],
  );

  const moveSection = useCallback(
    (id: string, delta: -1 | 1) => {
      if (!configRef.current) return;
      const ids = sectionsInOrder(configRef.current).map((s) => s.id);
      const i = ids.indexOf(id);
      const to = i + delta;
      if (i < 0 || to < 0 || to >= ids.length) return;
      ids.splice(i, 1);
      ids.splice(to, 0, id);
      orderSections(ids);
    },
    [orderSections],
  );

  const toggleSection = useCallback(
    (id: string) => setSections((list) => list.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s))),
    [setSections],
  );

  // --- the parts inside a section, the header or the footer ---

  const editBlocks = useCallback(
    (container: string, fn: (blocks: ThemeBlock[]) => ThemeBlock[]) => edit((c) => withContainerBlocks(c, container, fn(containerBlocks(c, container)))),
    [edit],
  );

  const kind = useCallback((container: string) => kindOf(container, configRef.current?.sections.find((s) => s.id === container)), []);

  const createPart = useCallback(
    (container: string, type: string) => {
      let id = "";
      editBlocks(container, (blocks) => {
        const added = addPart(kind(container), blocks, type);
        id = added.id;
        return added.blocks;
      });
      setView({ ...CLOSED, node: container, part: id });
    },
    [editBlocks, kind],
  );

  const removePart = useCallback(
    (container: string, id: string) => {
      editBlocks(container, (blocks) => dropPart(blocks, id));
      setView((v) => (v.part === id ? { ...v, part: null } : v));
    },
    [editBlocks],
  );

  const togglePart = useCallback(
    (container: string, id: string) =>
      editBlocks(container, (blocks) =>
        // Showing a part whose group is hidden (older themes could hide the group) shows the group too.
        mapBlock(blocks, id, (b) => ({ ...b, visible: !b.visible })).map((b) =>
          !b.visible && b.blocks?.some((x) => x.id === id && x.visible) ? { ...b, visible: true } : b,
        ),
      ),
    [editBlocks],
  );

  const shiftPart = useCallback(
    (container: string, id: string, delta: -1 | 1, among: string[]) => editBlocks(container, (blocks) => movePart(blocks, id, delta, among)),
    [editBlocks],
  );

  const orderParts = useCallback((container: string, ids: string[]) => editBlocks(container, (blocks) => arrangeParts(blocks, ids)), [editBlocks]);

  const setHeaderLayout = useCallback((key: string) => void edit((c) => applyHeaderLayout(c, key)), [edit]);

  const look: OlderLook | undefined = older ?? undefined;

  return {
    theme,
    config,
    /** The draft at this moment, for a handler that must not use an older copy. */
    current: () => configRef.current,
    /** What the preview shows: the draft, or a look being tried. */
    shown: proposal?.config ?? config,
    older: look,
    loading,
    failed,
    reload: load,
    view,
    select,
    openPart,
    openTab,
    openPage,
    back,
    spotlight,
    pointAt,
    device,
    setDevice,
    previewPath,
    setPreviewPath,
    arabic,
    setArabic,
    previewKey,
    refreshPreview: () => setPreviewKey((v) => v + 1),
    isDragging,
    setIsDragging,
    saveState,
    save,
    keepMine,
    publishing,
    publish,
    unpublished,
    discard,
    rename,
    undo,
    redo,
    ...history,
    change,
    addSection,
    removeSection,
    duplicateSection,
    orderSections,
    moveSection,
    toggleSection,
    createPart,
    removePart,
    togglePart,
    shiftPart,
    orderParts,
    setHeaderLayout,
    proposal,
    showTemplate,
    showVersion,
    acceptProposal,
    cancelProposal: () => setProposal(null),
  };
}

export type ThemeEditorState = ReturnType<typeof useThemeEditor>;
