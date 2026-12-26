"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, MonitorX } from "lucide-react";
import DropdownMenu from "@/components/ui/DropdownMenu";
import { getThemePreviewToken } from "@/lib/api";
import { previewUrl } from "@/lib/theme/preview-url";
import { FOOTER_ID, HEADER_ID } from "@/lib/theme/schema";
import { sectionInfo } from "@/lib/theme/sections";
import { useCollections, useProducts } from "@/lib/theme/shop-data";
import type { Shop } from "@/lib/types";
import { SECTION_TYPE_LABELS, type ThemeConfig } from "@/lib/types";
import { usePhone } from "@/lib/usePhone";
import type { DevicePreview, ThemeEditorState } from "@/lib/useThemeEditor";

const DEVICE_WIDTH: Record<DevicePreview, number> = { desktop: 1280, tablet: 768, mobile: 390 };
/** Inner space around the preview card. */
const PAD = 16;

/**
 * Size of the preview for a stage: the page is laid out at the width of the chosen device and scaled
 * down to fit, so "Computer" on a small laptop still shows the computer version of the shop.
 */
export function previewGeometry(stage: { width: number; height: number }, device: DevicePreview, pad = PAD) {
  const width = Math.max(0, stage.width - pad * 2);
  const height = Math.max(0, stage.height - pad * 2);
  const frameWidth = device === "desktop" ? Math.max(DEVICE_WIDTH.desktop, width) : DEVICE_WIDTH[device];
  const scale = width > 0 ? Math.min(1, width / frameWidth) : 1;
  return { scale, frameWidth, frameHeight: height / scale, cardWidth: frameWidth * scale, cardHeight: height };
}

/** The preview gets a change at once, and at most this often while a slider moves. */
const POST_EVERY_MS = 40;

// Messages, mirrored by hand in the storefront: lib/preview-section-selection.ts, lib/shop-context.tsx
// and components/PreviewInteraction.tsx. Always sent to and accepted from the shop's exact origin.
export const PREVIEW_SELECT_SECTION = "preview-select-section";
export const PREVIEW_SELECTION_REQUEST = "preview-selection-request";
/** The product cards are not a part of one section: they open Design, Product cards. */
const PRODUCT_CARDS_ID = "__product-cards__";

function accent(): string {
  const v = typeof window === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : "#008080";
}

export function PreviewPageSelector({ previewPath, setPreviewPath }: { previewPath: string; setPreviewPath: (path: string) => void }) {
  const collections = useCollections();
  const products = useProducts();
  const groups = [
    { name: null, items: [{ path: "", label: "Home" }, { path: "/cart", label: "Cart" }] },
    { name: "Collections", items: collections.map((c) => ({ path: `/collections/${c.slug}`, label: c.name })) },
    { name: "Products", items: products.map((p) => ({ path: `/products/${p.slug}`, label: p.name })) },
  ];
  const label = groups.flatMap((g) => g.items).find((x) => x.path === previewPath)?.label ?? "Home";
  return (
    <DropdownMenu
      align="left"
      title="Page to look at"
      panelClassName="w-64 max-h-96 overflow-y-auto"
      trigger={({ toggle }) => (
        <button type="button" onClick={toggle} aria-label={`Page: ${label}`} className="flex h-8 max-w-52 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] max-md:h-11 max-md:max-w-[60vw] max-md:text-[15px] dark:border-white/15 dark:bg-zinc-900">
          <span className="truncate font-medium">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-text-faint" aria-hidden />
        </button>
      )}
    >
      {(close) =>
        groups.map((g) =>
          g.items.length === 0 ? null : (
            <div key={g.name ?? "pages"}>
              {g.name && <p className="px-3 pb-1 pt-3 text-xs font-medium text-text-muted">{g.name}</p>}
              {g.items.map((x) => (
                <button
                  key={x.path}
                  type="button"
                  onClick={() => {
                    setPreviewPath(x.path);
                    close();
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <span className="truncate">{x.label}</span>
                  {previewPath === x.path && <Check className="size-3.5 shrink-0 text-accent" aria-hidden />}
                </button>
              ))}
            </div>
          ),
        )
      }
    </DropdownMenu>
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full max-w-xl flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface p-6 text-center dark:border-white/15 dark:bg-zinc-900">
      <MonitorX className="size-6 text-text-faint" aria-hidden />
      <p className="text-sm font-medium">The preview cannot be shown</p>
      <p className="max-w-sm text-sm text-text-muted">{children}</p>
    </div>
  );
}

/** The real shop in a frame, showing the draft. Clicking or dragging in it edits the theme. */
export default function PreviewFrame({ editor, shop }: { editor: ThemeEditorState; shop: Shop }) {
  const phone = usePhone();
  const frame = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const { shown, view, device, previewKey, previewPath, isDragging, select, openPage, openPart } = editor;
  const themeId = editor.theme?.id;

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setStage({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A short-lived token of its own lets the preview read a shop that is not open yet. It is part of
  // the address, so the frame waits for it.
  const [token, setToken] = useState<{ value: string | null } | null>(null);
  useEffect(() => {
    if (!themeId) return;
    let gone = false;
    getThemePreviewToken(themeId)
      .then((r) => r.previewToken)
      .catch(() => null)
      .then((value) => !gone && setToken({ value }));
    return () => {
      gone = true;
    };
  }, [themeId]);

  const src = themeId && token ? previewUrl(shop, themeId, previewPath, token.value, editor.arabic) : null;
  const origin = useMemo(() => (src ? new URL(src).origin : null), [src]);

  // Until the new page has loaded, the frame still holds the old one, which must not get messages.
  const ready = useRef(false);
  useEffect(() => {
    ready.current = false;
  }, [src, previewKey]);

  // What to outline. Set by the panel: scroll to it. Set by a click in the preview: stay put.
  const clicked = useRef(false);
  // The logo and the menu are in the header, so their design pages show it.
  const node = view.tab === "sections" ? view.node : view.page === "logo" || view.page === "menu" ? HEADER_ID : null;
  const section = shown?.sections.find((s) => s.id === node);
  const outline = useRef<Record<string, unknown>>({ type: PREVIEW_SELECT_SECTION, sectionId: null });
  const outlined = section?.id ?? (node === HEADER_ID || node === FOOTER_ID ? node : null);
  const label = section ? (sectionInfo(section.type)?.name ?? SECTION_TYPE_LABELS[section.type] ?? "") : node === HEADER_ID ? "Header" : "Footer";

  const post = useRef<(message: unknown) => void>(() => {});
  useEffect(() => {
    post.current = (message) => {
      if (origin && ready.current) frame.current?.contentWindow?.postMessage(message, origin);
    };
  }, [origin]);

  // The draft goes to the preview: straight away, then at most every 40 ms, and always the last one.
  const last = useRef(0);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<ThemeConfig | null>(shown);
  useEffect(() => {
    latest.current = shown;
    if (!shown || waiting.current) return;
    const send = () => {
      waiting.current = null;
      last.current = Date.now();
      post.current({ type: "theme-config-update", config: latest.current });
    };
    const wait = POST_EVERY_MS - (Date.now() - last.current);
    if (wait <= 0) send();
    else waiting.current = setTimeout(send, wait);
  }, [shown]);
  useEffect(() => () => void (waiting.current && clearTimeout(waiting.current)), []);

  useEffect(() => {
    outline.current = outlined ? { type: PREVIEW_SELECT_SECTION, sectionId: outlined, label, color: accent(), reveal: !clicked.current } : { type: PREVIEW_SELECT_SECTION, sectionId: null };
    clicked.current = false;
    post.current(outline.current);
  }, [outlined, label]);

  // From the preview: what was clicked, and what was dragged where.
  const handlers = useRef(editor);
  useEffect(() => {
    handlers.current = editor;
  });
  useEffect(() => {
    if (!origin) return;
    function onMessage(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const d = event.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object") return;
      const now = handlers.current;
      if (d.type === PREVIEW_SELECTION_REQUEST) {
        // The page is listening now; what was sent when it loaded may have come too early.
        ready.current = true;
        if (latest.current) post.current({ type: "theme-config-update", config: latest.current });
        return post.current({ ...outline.current, reveal: false });
      }
      if (now.proposal) return; // only looking
      if (d.type === "theme-section-selected" && typeof d.sectionId === "string") {
        clicked.current = d.sectionId !== now.view.node;
        select(d.sectionId);
      } else if (d.type === "element-selected" && typeof d.elementId === "string") {
        if (d.elementId === PRODUCT_CARDS_ID) return openPage("cards");
        clicked.current = true;
        select(d.elementId);
      } else if (d.type === "element-deselected") {
        // Sent on every page load too, so it only folds the open part, never the section.
        openPart(null);
      } else if (d.type === "element-moved" && d.kind === "section") {
        const ids = [...(now.current()?.sections ?? [])].sort((a, b) => a.order - b.order).map((s) => s.id);
        const from = ids.indexOf(String(d.sectionId));
        if (from < 0) return;
        ids.splice(from, 1);
        const to = ids.indexOf(String(d.targetSectionId));
        if (to < 0) return;
        ids.splice(d.before ? to : to + 1, 0, String(d.sectionId));
        now.orderSections(ids);
      } else if (d.type === "element-moved" && typeof d.sectionId === "string" && Array.isArray(d.orderedIds)) {
        now.orderParts(d.sectionId, d.orderedIds.filter((x): x is string => typeof x === "string"));
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, select, openPage, openPart]);

  const geo = previewGeometry(stage, phone ? "mobile" : device, phone ? 0 : PAD);

  return (
    <div ref={stageRef} data-testid="preview-stage" className="flex size-full min-h-0 justify-center overflow-hidden bg-[#ECEFEF] dark:bg-zinc-950" style={{ padding: phone ? 0 : PAD }}>
      {src ? (
        <div
          dir="ltr"
          data-testid="preview-card"
          className="relative shrink-0 overflow-hidden rounded-xl bg-white shadow-[0_1px_3px_rgb(10_22_24/0.12),0_12px_32px_-12px_rgb(10_22_24/0.18)] transition-[width] duration-300 ease-out max-md:rounded-none max-md:shadow-none motion-reduce:transition-none"
          style={{ width: geo.cardWidth || undefined, height: geo.cardHeight || undefined }}
        >
          <iframe
            ref={frame}
            // A new frame per page: changing `src` on the same one would put a step in the browser's Back.
            key={`${themeId}-${previewKey}-${src}`}
            title="Your shop"
            src={src}
            onLoad={() => {
              // A page loaded in the frame starts from the saved draft; give it what is on this screen.
              ready.current = true;
              if (latest.current) post.current({ type: "theme-config-update", config: latest.current });
              post.current({ ...outline.current, reveal: true });
            }}
            style={{
              width: geo.frameWidth,
              height: geo.frameHeight || "100%",
              transform: geo.scale !== 1 ? `scale(${geo.scale})` : undefined,
              transformOrigin: "0 0",
              // A drag that starts in the panel must not end inside this other page.
              pointerEvents: isDragging ? "none" : undefined,
            }}
            className="block border-0 bg-white"
          />
        </div>
      ) : (
        token && <Unavailable>The address of your shop could not be worked out. Check your domain under Settings.</Unavailable>
      )}
    </div>
  );
}
