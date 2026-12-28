"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Palette, Plus, Trash2 } from "lucide-react";
import { getTheme, resolveImageUrl, listThemes, listThemeTemplates, createTheme, deleteTheme } from "@/lib/api";
import type { ThemeSettings, ThemeListItem, ThemeTemplateMeta } from "@/lib/types";
import { TemplateDrawing } from "@/components/theme-builder/TemplateCard";
import StarterClaimsCard from "@/components/StarterClaimsCard";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import BackButton from "@/components/ui/BackButton";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import PageShell from "@/components/ui/PageShell";
import { useToast } from "@/components/ui/Toast";
import { useGettingReady } from "@/lib/useGettingReady";
import PageTitle from "@/components/ui/PageTitle";
import { confirmDialog } from "@/lib/dialogs";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const H2 = "text-[17px] font-extrabold text-text-primary dark:text-zinc-50";

function Chip({ children, quiet }: { children: React.ReactNode; quiet?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${
        quiet ? "bg-warning-bg text-warning-text dark:bg-amber-400/15 dark:text-amber-300" : "bg-accent-tint text-accent-text dark:bg-accent/15 dark:text-accent"
      }`}
    >
      {children}
    </span>
  );
}

// A shop shows its published theme. A shop that never published one still shows the classic look, whose
// settings have their own pages (/theme/edit): "Edit" always opens whatever shoppers see right now.
export default function ThemeLibraryPage() {
  const router = useRouter();
  const toast = useToast();
  const [classic, setClassic] = useState<ThemeSettings | null>(null);
  const [themes, setThemes] = useState<ThemeListItem[] | null>(null);
  const [templates, setTemplates] = useState<ThemeTemplateMeta[]>([]);
  const [creating, setCreating] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  function load() {
    setFailed(false);
    Promise.all([getTheme(), listThemes()])
      .then(([t, list]) => {
        setClassic(t);
        setThemes(list);
      })
      .catch(() => setFailed(true));
  }

  useEffect(() => {
    load();
    listThemeTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, []);

  async function createAndOpen(slot: string, data: { name: string; fromTemplate?: string }) {
    setCreating(slot);
    try {
      const created = await createTheme(data);
      router.push(`/theme/${created.id}/builder`);
    } catch {
      toast("The theme could not be made. Try again.", "error");
      setCreating(null);
    }
  }

  async function remove(t: ThemeListItem) {
    const ok = await confirmDialog({
      title: `Delete ${t.name}?`,
      message: t.isPublished
        ? "This theme is live. Your shop goes back to its classic look straight away. This cannot be undone."
        : "Your live shop does not change. This cannot be undone.",
      confirmLabel: "Delete theme",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteTheme(t.id);
      toast("Theme deleted", "success");
      load();
    } catch {
      toast("The theme could not be deleted. Try again.", "error");
    }
  }

  const live = themes?.find((t) => t.isPublished);
  // A new shop picks its first look: the plain one it starts with is not a choice to show.
  const gettingReady = useGettingReady();
  const others = themes?.filter((t) => !t.isPublished) ?? [];
  const logo = resolveImageUrl(classic?.logoUrl);

  return (
    <PageShell variant="wide">
      <BackButton href="/" />
      <PageTitle className="mb-1.5 text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Theme</PageTitle>
      <p className="mb-6 text-sm text-text-muted">How your shop looks to your customers.</p>

      {failed ? (
        <SettingsLoadFailed what="your themes" onRetry={load} />
      ) : !themes || !classic ? (
        <CardSkeleton />
      ) : gettingReady && !themes.length ? null : (
        <Card data-testid="live-theme" className="mb-8 flex flex-col items-start gap-[18px] sm:flex-row sm:items-center">
          <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent-tint dark:bg-accent/15">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="max-h-full max-w-full object-contain p-2" />
            ) : (
              <Palette className="size-[26px] text-accent-text dark:text-accent" aria-hidden />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-text-primary dark:text-zinc-50">{live ? live.name : "Classic look"}</h2>
              <Chip>Live</Chip>
              {!!live?.hasUnpublishedChanges && <Chip quiet>Changes not published</Chip>}
            </div>
            <p className="text-sm text-text-muted">
              {live ? (live.publishedAt ? `Published ${day(live.publishedAt)}` : "What your customers see now") : "What your customers see now. Pick a template below for a newer look."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
            <Link href={live ? `/theme/${live.id}/builder` : "/theme/edit"} className="max-sm:flex-1">
              <Button variant="primary" className="max-sm:w-full">
                Edit theme
              </Button>
            </Link>
            {live && <DeleteButton name={live.name} onClick={() => void remove(live)} />}
          </div>
        </Card>
      )}

      {!!live && <StarterClaimsCard key={live.id} onChanged={load} />}

      {templates.length > 0 && (
        <section className="mb-8">
          <h2 className={H2}>Start a new look</h2>
          <p className="mb-4 mt-1 text-sm text-text-muted">Pick one and make it yours. Your live shop does not change until you publish.</p>
          <div className="grid grid-cols-2 gap-4 max-md:gap-3 lg:grid-cols-4">
            {templates.map((tpl) => (
              <button
                key={tpl.key}
                type="button"
                disabled={creating !== null}
                onClick={() => void createAndOpen(tpl.key, { name: tpl.name, fromTemplate: tpl.key })}
                className="group relative flex cursor-pointer flex-col justify-start rounded-2xl border border-border bg-surface p-2.5 text-start transition-colors hover:border-accent disabled:cursor-wait dark:border-white/15 dark:bg-white/5"
              >
                <TemplateDrawing template={tpl} className="h-36 w-full max-md:h-28" />
                <span className="block px-1 pb-1 pt-2.5">
                  <span className="block text-[15px] font-bold text-text-primary dark:text-zinc-50">{tpl.name}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-text-muted max-md:text-sm">{tpl.blurb}</span>
                </span>
                {creating === tpl.key && (
                  <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-white/70 dark:bg-black/50">
                    <Loader2 className="size-6 animate-spin text-accent" aria-label="Making your theme" />
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {themes && !failed && (
        <section>
          <h2 className={H2}>{live || others.length ? "Your other themes" : "Your themes"}</h2>
          <p className="mb-4 mt-1 text-sm text-text-muted">Your customers do not see these. Publish one to make it live.</p>
          <div className="grid grid-cols-1 gap-4 max-md:gap-3 sm:grid-cols-2">
            {others.map((t) => (
              <Card key={t.id} className="flex items-center gap-3.5 p-[18px]">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[15px] font-bold text-text-primary dark:text-zinc-50">{t.name}</h3>
                  <p className="mt-0.5 text-[13px] text-text-muted max-md:text-sm">Changed {day(t.updatedAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Link href={`/theme/${t.id}/builder`}>
                    <Button variant="secondary" size="sm" className="max-md:h-11 max-md:px-4">
                      Edit
                    </Button>
                  </Link>
                  <DeleteButton name={t.name} onClick={() => void remove(t)} />
                </div>
              </Card>
            ))}
            <button
              type="button"
              onClick={() => void createAndOpen("blank", { name: `Theme ${themes.length + 1}` })}
              disabled={creating !== null}
              className="flex min-h-20 cursor-pointer items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-border p-[18px] text-sm font-semibold text-text-muted transition-colors hover:border-accent-mid hover:text-accent-text disabled:cursor-wait disabled:opacity-50 dark:border-white/15 dark:hover:text-zinc-200"
            >
              {creating === "blank" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Plus className="size-5" aria-hidden />}
              Start from an empty page
            </button>
          </div>
          {live && (
            <p className="mt-6 text-sm text-text-muted">
              Your shop name, phone number and email are not part of a theme.{" "}
              <Link href="/theme/edit/site-settings" className="font-semibold text-accent-text underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center dark:text-accent">
                Change them here
              </Link>
            </p>
          )}
        </section>
      )}
    </PageShell>
  );
}

function DeleteButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Delete ${name}`}
      className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text dark:hover:bg-red-950 dark:hover:text-red-300 max-md:size-11"
    >
      <Trash2 className="size-4" aria-hidden />
    </button>
  );
}
