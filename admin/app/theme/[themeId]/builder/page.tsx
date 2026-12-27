"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ChevronDown, ChevronUp, Eye, Languages, LayoutList, Palette } from "lucide-react";
import PageLoader from "@/components/ui/PageLoader";
import Button from "@/components/ui/Button";
import ArabicPanel from "@/components/theme-builder/ArabicPanel";
import BuilderPanel from "@/components/theme-builder/BuilderPanel";
import BuilderTopBar from "@/components/theme-builder/BuilderTopBar";
import LanguageChoice from "@/components/theme-builder/LanguageChoice";
import PreviewFrame, { PreviewPageSelector } from "@/components/theme-builder/PreviewFrame";
import { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import { getShop } from "@/lib/api";
import { designPage } from "@/lib/theme/schema";
import { useCollections, useProducts, useTemplates } from "@/lib/theme/shop-data";
import type { Shop } from "@/lib/types";
import { usePhone } from "@/lib/usePhone";
import { useThemeEditor, type ThemeEditorState } from "@/lib/useThemeEditor";

const PHONE_VIEWS = [
  { key: "preview", label: "Preview", Icon: Eye },
  { key: "sections", label: "Sections", Icon: LayoutList },
  { key: "design", label: "Design", Icon: Palette },
] as const;

// In Arabic there is one list: every text.
const ARABIC_VIEWS = [PHONE_VIEWS[0], { key: "sections", label: "Arabic texts", Icon: Languages }] as const;

/** The preview follows what is being edited: the product page while its settings are open, and so on. */
function useFollowPreview(editor: ThemeEditorState) {
  const collections = useCollections();
  const products = useProducts();
  const { view, setPreviewPath } = editor;
  // A collection that has something in it, so the settings have something to show on.
  const filled = products.flatMap((p) => p.collections ?? [])[0];
  const collection = collections.find((c) => c.id === filled?.id) ?? collections[0];
  const wants = view.tab === "design" ? designPage(view.page)?.page : view.node && !view.node.startsWith("__") ? "home" : undefined;
  const target =
    wants === "home" ? "" : wants === "cart" ? "/cart" : wants === "collection" ? collection && `/collections/${collection.slug}` : wants === "product" ? products[0] && `/products/${products[0].slug}` : undefined;
  useEffect(() => {
    if (target !== undefined) setPreviewPath(target);
  }, [target, wants, setPreviewPath]);
}

/** Shown while a template or an earlier version is only being looked at. */
function ProposalBar({ editor }: { editor: ThemeEditorState }) {
  const { proposal } = editor;
  const templates = useTemplates();
  if (!proposal) return null;
  return (
    <div role="status" className="z-40 flex shrink-0 items-center gap-3 border-t border-border bg-brand-ink px-4 py-3 text-white max-md:flex-col max-md:items-stretch max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <p className="min-w-0 flex-1 text-sm max-md:text-[15px]">
        <span className="font-semibold">{proposal.kind === "template" ? `This is your shop with ${proposal.title}.` : `This is the version of ${proposal.title}.`}</span>{" "}
        <span className="text-white/75">Nothing has changed yet.</span>
      </p>
      {/* On a phone the templates are behind the preview, so the others are one tap away here. */}
      {proposal.kind === "template" && (
        <div className="flex gap-2 overflow-x-auto max-[340px]:gap-1 md:hidden">
          {templates.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={t.key === proposal.key}
              onClick={() => void editor.showTemplate(t.key, t.name)}
              className={`h-11 shrink-0 flex-1 rounded-full border px-3 text-[15px] max-[340px]:px-1 max-[340px]:text-sm font-semibold ${t.key === proposal.key ? "border-white bg-white text-brand-ink" : "border-white/25 text-white"}`}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" className="flex-1 whitespace-nowrap !border-white/25 !bg-transparent !text-white hover:!bg-white/10 max-md:!h-12 max-md:!text-base" onClick={editor.cancelProposal}>
          Keep mine
        </Button>
        <Button variant="primary" size="sm" className="flex-1 whitespace-nowrap max-md:!h-12 max-md:!text-base" onClick={editor.acceptProposal}>
          {proposal.kind === "template" ? "Use this look" : "Bring it back"}
        </Button>
      </div>
    </div>
  );
}

function Conflict({ editor }: { editor: ThemeEditorState }) {
  if (editor.saveState !== "conflict") return null;
  return (
    <div role="alert" className="z-40 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-warning-bg px-4 py-2.5 text-sm text-warning-text">
      <p className="min-w-0 flex-1 basis-60">Somebody changed this theme in another window. Your last changes are not saved.</p>
      <div className="flex gap-2">
        <Button size="sm" className="max-md:h-11" onClick={() => void editor.reload()}>
          Show their version
        </Button>
        <Button size="sm" className="max-md:h-11" onClick={() => void editor.keepMine()}>
          Keep mine
        </Button>
      </div>
    </div>
  );
}

export default function ThemeBuilderPage() {
  const themeId = Number(useParams<{ themeId: string }>().themeId);
  const editor = useThemeEditor(themeId);
  const phone = usePhone();
  const [shop, setShop] = useState<Shop | null>(null);
  const [shopFailed, setShopFailed] = useState(false);
  // Phone only. The panel covers the screen for a list; for one section or design page it is the
  // lower half, so the change is visible above it.
  const [panel, setPanel] = useState(false);
  const [tall, setTall] = useState(false);
  useFollowPreview(editor);

  const loadShop = () => {
    setShopFailed(false);
    getShop().then(setShop).catch(() => setShopFailed(true));
  };
  useEffect(loadShop, []);

  const { view, proposal } = editor;
  const opened = view.tab === "sections" ? view.node : view.page;
  // Something was opened (from a list, the search or a tap in the preview): show it, half height.
  const openKey = `${view.tab}:${opened}:${view.part}`;
  const [lastOpen, setLastOpen] = useState(openKey);
  if (openKey !== lastOpen) {
    setLastOpen(openKey);
    if (opened) setPanel(true);
    else setTall(false);
  }

  if (editor.failed || shopFailed) {
    return (
      <div className="mx-auto w-full p-6 sm:w-[28rem]">
        <SettingsLoadFailed
          what="the theme"
          onRetry={() => {
            void editor.reload();
            loadShop();
          }}
        />
      </div>
    );
  }
  if (editor.loading || !editor.config || !shop) return <PageLoader />;

  const showPanel = panel && !proposal;
  const height = !showPanel ? "0%" : opened && !tall ? "58%" : "100%";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page">
      <BuilderTopBar editor={editor} shop={shop} />
      <Conflict editor={editor} />
      <div className="relative flex min-h-0 flex-1 md:flex-row">
        <aside
          aria-label="Theme settings"
          data-testid="builder-panel"
          inert={phone && !showPanel}
          className="max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:overflow-hidden max-md:bg-surface max-md:transition-[height] max-md:duration-300 max-md:ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none md:w-[340px] md:shrink-0 md:border-e md:border-border dark:max-md:bg-zinc-900 dark:md:border-white/10"
          style={phone ? { height } : undefined}
        >
          {phone && opened && (
            <button
              type="button"
              onClick={() => setTall((v) => !v)}
              aria-label={tall ? "Show the preview above" : "Make the settings bigger"}
              className="absolute end-1.5 top-1.5 z-10 flex size-11 items-center justify-center rounded-lg text-text-muted active:bg-black/5 dark:active:bg-white/10"
            >
              {tall ? <ChevronDown className="size-5" /> : <ChevronUp className="size-5" />}
            </button>
          )}
          {editor.arabic ? <ArabicPanel editor={editor} /> : <BuilderPanel editor={editor} />}
        </aside>
        <main
          className="min-w-0 max-md:absolute max-md:inset-x-0 max-md:top-0 max-md:flex max-md:flex-col md:flex-1"
          style={phone ? { height: showPanel && opened ? "42%" : "100%" } : undefined}
        >
          {phone && !(showPanel && opened) && (
            <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface px-3 py-1.5 dark:border-white/10 dark:bg-zinc-900">
              <PreviewPageSelector previewPath={editor.previewPath} setPreviewPath={editor.setPreviewPath} />
              {(shop.arabicEnabled || editor.arabic) && <LanguageChoice editor={editor} />}
              {!proposal && !shop.arabicEnabled && !editor.arabic && <span className="ms-3 truncate text-sm text-text-muted">Tap a part to change it</span>}
            </div>
          )}
          <div className="min-h-0 flex-1 md:h-full">
            <PreviewFrame editor={editor} shop={shop} />
          </div>
        </main>
      </div>
      {proposal ? (
        <ProposalBar editor={editor} />
      ) : (
        <nav aria-label="Theme builder" className="z-30 shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] dark:border-white/10 dark:bg-zinc-900 md:hidden">
          <div className="mx-auto flex h-[68px] items-center px-2">
            {(editor.arabic ? ARABIC_VIEWS : PHONE_VIEWS).map(({ key, label, Icon }) => {
              const on = showPanel ? editor.arabic ? key !== "preview" : view.tab === key : key === "preview";
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (key !== "preview") editor.openTab(key);
                    setPanel(key !== "preview");
                  }}
                  className={`flex h-[60px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 text-[12.5px] font-semibold ${on ? "text-accent-text dark:text-accent-mid" : "text-text-muted"}`}
                >
                  <span className={`flex h-[30px] w-[54px] items-center justify-center rounded-full transition-colors ${on ? "bg-accent-tint dark:bg-accent/25" : ""}`}>
                    <Icon className="size-[21px]" strokeWidth={1.9} aria-hidden />
                  </span>
                  {label}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
