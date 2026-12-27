"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CloudAlert, ExternalLink, History, Languages, Loader2, Monitor, MoreHorizontal, Pencil, RotateCcw, Redo2, Search, Smartphone, Tablet, Undo2 } from "lucide-react";
import Button from "@/components/ui/Button";
import DropdownMenu from "@/components/ui/DropdownMenu";
import Tooltip from "@/components/ui/Tooltip";
import { storefrontUrlFor } from "@/lib/api";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import type { Shop } from "@/lib/types";
import type { DevicePreview, ThemeEditorState } from "@/lib/useThemeEditor";
import BuilderSearch from "./BuilderSearch";
import { PreviewPageSelector } from "./PreviewFrame";
import LanguageChoice from "./LanguageChoice";
import Versions from "./Versions";
import { ICON_BUTTON } from "./fields/styles";

const DEVICES: { value: DevicePreview; label: string; Icon: typeof Monitor }[] = [
  { value: "desktop", label: "Computer", Icon: Monitor },
  { value: "tablet", label: "Tablet", Icon: Tablet },
  { value: "mobile", label: "Phone", Icon: Smartphone },
];

/** Where your work is, in words: being saved, saved as a draft, or on the live shop. */
function State({ editor }: { editor: ThemeEditorState }) {
  const { saveState, unpublished } = editor;
  const view =
    saveState === "error"
      ? { text: "Not saved", Icon: CloudAlert, tone: "text-danger-text", spin: false }
      : saveState === "conflict"
        ? { text: "Changed elsewhere", Icon: CloudAlert, tone: "text-danger-text", spin: false }
        : saveState === "saving"
          ? { text: "Saving", Icon: Loader2, tone: "text-text-muted", spin: true }
          : saveState === "unsaved"
            ? { text: "Not saved yet", Icon: Loader2, tone: "text-text-muted", spin: false }
            : unpublished
              ? { text: "Draft saved", Icon: Check, tone: "text-text-muted", spin: false }
              : { text: "Published", Icon: Check, tone: "text-success", spin: false };
  return (
    <span role="status" data-testid="save-state" data-state={saveState === "saved" && !unpublished ? "published" : saveState} className={`flex min-w-0 items-center gap-1 text-xs font-medium ${view.tone}`}>
      <view.Icon className={`size-3.5 shrink-0 ${view.spin ? "animate-spin" : ""}`} aria-hidden />
      <span className="truncate">{view.text}</span>
      {saveState === "error" && (
        <button type="button" onClick={() => void editor.save()} className="ms-1 shrink-0 cursor-pointer font-semibold underline max-md:py-3">
          Try again
        </button>
      )}
    </span>
  );
}

export default function BuilderTopBar({ editor, shop }: { editor: ThemeEditorState; shop: Shop }) {
  const router = useRouter();
  const [searching, setSearching] = useState(false);
  const [versions, setVersions] = useState(false);
  const { theme, device, setDevice, saveState, unpublished, publishing, undo, redo, canUndo, canRedo, proposal } = editor;

  // Ctrl+K finds a setting. (Ctrl+Z is in useThemeEditor.)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      setSearching(true);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (!theme) return null;

  // Leaving saves by itself. Only when that is not possible does it need a question.
  async function leave() {
    if (saveState !== "saved" && !(await editor.save())) {
      const go = await confirmDialog({
        title: "Leave without your last changes?",
        message: "Your last changes could not be saved. If you leave now, they are lost.",
        confirmLabel: "Leave",
        cancelLabel: "Stay",
        destructive: true,
      });
      if (!go) return;
    }
    router.push("/theme");
  }

  async function publish() {
    if (!theme!.isPublished) {
      const ok = await confirmDialog({
        title: `Publish ${theme!.name}?`,
        message: "It replaces the look that shoppers see now. Your present look is kept in the theme list, so you can go back.",
        confirmLabel: "Publish",
      });
      if (!ok) return;
    }
    await editor.publish();
  }

  async function rename() {
    const name = (await promptDialog({ title: "Rename this theme", message: "Only you and your team see this name.", defaultValue: theme!.name, confirmLabel: "Save" }))?.trim();
    if (name && name !== theme!.name) await editor.rename(name);
  }

  const menu = [
    { label: "Find a setting", Icon: Search, run: () => setSearching(true) },
    // On a phone only Undo fits in the bar.
    { label: "Redo", Icon: Redo2, run: redo, off: !canRedo, only: "md:hidden" },
    { label: "Earlier versions", Icon: History, run: () => setVersions(true) },
    { label: theme.publishedConfig ? "Go back to the published version" : "Undo everything", Icon: RotateCcw, run: () => void editor.discard(), off: !unpublished || (!theme.publishedConfig && !canUndo) },
    // With Arabic off the owner can still write it here, so it is ready when it goes on.
    ...(shop.arabicEnabled ? [] : [{ label: editor.arabic ? "Back to English" : "Write Arabic texts", Icon: Languages, run: () => editor.setArabic(!editor.arabic) }]),
    { label: "Rename this theme", Icon: Pencil, run: () => void rename() },
    { label: "Open my live shop", Icon: ExternalLink, run: () => window.open(storefrontUrlFor(shop), "_blank", "noopener") },
  ];

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-2 dark:border-white/10 dark:bg-zinc-900 sm:px-3">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button type="button" onClick={() => void leave()} aria-label="Back to themes" className={ICON_BUTTON}>
          <ArrowLeft className="size-4.5 rtl:rotate-180" />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold leading-tight max-md:text-[15px]" title={theme.name}>
            {theme.name}
          </p>
          <div className="mt-0.5 flex items-center gap-1.5">
            <State editor={editor} />
          </div>
        </div>
      </div>

      <div className="hidden shrink-0 items-center gap-2 md:flex">
        <PreviewPageSelector previewPath={editor.previewPath} setPreviewPath={editor.setPreviewPath} />
        {(shop.arabicEnabled || editor.arabic) && <LanguageChoice editor={editor} />}
        <div role="group" aria-label="Preview size" className="flex shrink-0 rounded-lg bg-border-light p-0.5 dark:bg-white/10">
          {DEVICES.map(({ value, label, Icon }) => (
            <Tooltip key={value} label={label}>
              <button
                type="button"
                onClick={() => setDevice(value)}
                aria-pressed={device === value}
                aria-label={label}
                className={`flex h-7 w-8 cursor-pointer items-center justify-center rounded-md transition-colors ${device === value ? "bg-surface text-text-primary shadow-sm dark:bg-zinc-700 dark:text-white" : "text-text-muted hover:text-text-primary dark:hover:text-white"}`}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            </Tooltip>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-1 md:flex-1">
        <button type="button" onClick={undo} disabled={!canUndo || !!proposal} aria-label="Undo" title="Undo (Ctrl+Z)" className={`${ICON_BUTTON} max-md:!w-10`}>
          <Undo2 className="size-4 max-md:size-5" />
        </button>
        <button type="button" onClick={redo} disabled={!canRedo || !!proposal} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" className={`${ICON_BUTTON} max-md:hidden`}>
          <Redo2 className="size-4" />
        </button>
        <button type="button" onClick={() => setSearching(true)} aria-label="Find a setting" title="Find a setting (Ctrl+K)" className={`${ICON_BUTTON} max-lg:hidden`}>
          <Search className="size-4" />
        </button>
        <button type="button" onClick={() => setVersions(true)} aria-label="Earlier versions" title="Earlier versions" className={`${ICON_BUTTON} max-lg:hidden`}>
          <History className="size-4" />
        </button>
        <DropdownMenu
          title={theme.name}
          panelClassName="w-64"
          trigger={({ toggle }) => (
            <button type="button" onClick={toggle} aria-label="More" className={`${ICON_BUTTON} max-md:!w-10`}>
              <MoreHorizontal className="size-4 max-md:size-5" aria-hidden />
            </button>
          )}
        >
          {(close) =>
            menu.map(({ label, Icon, run, off, only }) => (
                <button
                  key={label}
                  type="button"
                  disabled={off}
                  onClick={() => {
                    close();
                    run();
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-start text-sm hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/10 ${only ?? ""}`}
                >
                  <Icon className="size-4 shrink-0 text-text-muted" aria-hidden />
                  {label}
                </button>
            ))
          }
        </DropdownMenu>
        <Button variant="primary" size="sm" className="ms-1 max-md:h-11 max-md:px-4 max-md:text-[15px]" loading={publishing} disabled={!unpublished || saveState === "conflict" || !!proposal} onClick={() => void publish()}>
          Publish
        </Button>
      </div>

      {searching && <BuilderSearch editor={editor} onClose={() => setSearching(false)} />}
      {versions && <Versions editor={editor} onClose={() => setVersions(false)} />}
    </header>
  );
}
