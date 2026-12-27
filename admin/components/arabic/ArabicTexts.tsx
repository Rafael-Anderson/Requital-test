"use client";

import { useEffect, useState } from "react";
import { Check, Download, Upload } from "lucide-react";
import { downloadTranslations, listTranslations, saveTranslations } from "@/lib/api";
import type { TranslationGroup, TranslationList, TranslationSummary } from "@/lib/types";
import ArabicImportModal from "@/components/arabic/ArabicImportModal";
import ArabicText from "@/components/arabic/ArabicText";
import ActionBar from "@/components/phone/ActionBar";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Pagination from "@/components/ui/Pagination";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";

type Group = TranslationSummary["groups"][number];
const todo = (g: Group) => g.missing + g.outdated;

// The owner's own texts, kind by kind, with what is still missing. What was typed is kept
// while moving between kinds and pages, and saved together.
export default function ArabicTexts({ summary, onSaved }: { summary: TranslationSummary; onSaved: () => void }) {
  const groups = summary.groups.filter((g) => g.total > 0);
  const [group, setGroup] = useState<TranslationGroup>(() => (groups.find((g) => todo(g) > 0) ?? groups[0])?.key ?? "products");
  const [show, setShow] = useState<"todo" | "all">("todo");
  const [search, setSearch] = useState("");
  const [wanted, setWanted] = useState("");
  useEffect(() => {
    const later = setTimeout(() => setWanted(search.trim()), 300);
    return () => clearTimeout(later);
  }, [search]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [reloadKey, setReloadKey] = useState(0);
  const [result, setResult] = useState<{ query: string; list: TranslationList | null } | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "download" | null>(null);
  const [importing, setImporting] = useState(false);
  const toast = useToast();

  const query = [group, show, wanted, page, pageSize, reloadKey].join("|");
  useEffect(() => {
    let live = true;
    listTranslations({ group, missing: show === "todo", search: wanted || undefined, page, pageSize })
      .then((list) => live && setResult({ query, list }))
      .catch(() => live && setResult({ query, list: null }));
    return () => {
      live = false;
    };
  }, [query, group, show, wanted, page, pageSize]);

  const list = result?.list ?? null;
  const failed = result?.query === query && !result.list;
  const changed = Object.keys(edits).length;
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };

  function edit(key: string, saved: string, ar: string) {
    setEdits((e) => {
      const next = { ...e };
      if (ar.trim() === saved) delete next[key];
      else next[key] = ar;
      return next;
    });
  }

  function reload() {
    setPage(1);
    setReloadKey((k) => k + 1);
    onSaved();
  }

  async function save() {
    setBusy("save");
    try {
      const items = Object.entries(edits).map(([key, ar]) => ({ key, ar }));
      for (let i = 0; i < items.length; i += 200) await saveTranslations(items.slice(i, i + 200));
      setEdits({});
      toast(items.length === 1 ? "Arabic saved" : `${items.length} Arabic texts saved`);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the Arabic", "error");
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    setBusy("download");
    try {
      await downloadTranslations();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not download the file", "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-xl">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Your own texts</h3>
          <p className="mt-1 text-xs text-text-faint max-md:text-sm">Where Arabic is missing, shoppers see the English.</p>
        </div>
        <div className="flex gap-2 max-md:w-full max-md:[&>button]:flex-1">
          <Button variant="secondary" onClick={() => void download()} loading={busy === "download"} disabled={busy !== null}>
            <Download className="-mt-0.5 me-1 inline size-4" />
            Download
          </Button>
          <Button variant="secondary" onClick={() => setImporting(true)}>
            <Upload className="-mt-0.5 me-1 inline size-4" />
            Upload
          </Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState title="Nothing to translate yet" description="Add products and collections first." />
      ) : (
        <div className="gap-6 lg:grid lg:grid-cols-[230px_minmax(0,1fr)] lg:items-start">
          <div className="mb-4 lg:hidden">
            <Select label="What to translate" value={group} onChange={(e) => reset(() => setGroup(e.target.value as TranslationGroup))}>
              {groups.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label} ({todo(g) > 0 ? `${todo(g)} to do` : "done"})
                </option>
              ))}
            </Select>
          </div>
          <nav aria-label="What to translate" className="hidden space-y-0.5 lg:block">
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                aria-current={g.key === group ? "true" : undefined}
                onClick={() => reset(() => setGroup(g.key))}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-sm transition-colors ${
                  g.key === group ? "bg-accent/10 font-medium text-accent-text dark:text-accent" : "hover:bg-black/5 dark:hover:bg-white/10"
                }`}
              >
                <span className="min-w-0">{g.label}</span>
                {todo(g) > 0 ? (
                  <span className="shrink-0 text-xs text-text-muted">{todo(g)}</span>
                ) : (
                  <Check className="size-4 shrink-0 text-accent-text dark:text-accent" aria-label="Done" />
                )}
              </button>
            ))}
          </nav>

          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <SegmentedToggle
                value={show}
                onChange={(v) => reset(() => setShow(v))}
                options={[
                  { value: "todo", label: "To do" },
                  { value: "all", label: "All" },
                ]}
              />
              <Input
                label="Search"
                type="search"
                value={search}
                onChange={(e) => reset(() => setSearch(e.target.value))}
                placeholder="English or Arabic"
                wrapperClassName="flex-1 min-w-[180px]"
              />
            </div>

            {failed ? (
              <LoadFailed what="your texts" onRetry={() => setReloadKey((k) => k + 1)} />
            ) : !list ? (
              <TableSkeleton rows={5} />
            ) : list.total === 0 ? (
              <EmptyState
                title={wanted ? "Nothing found" : show === "todo" ? "Everything here has Arabic" : "Nothing here yet"}
                description={wanted ? "Try another word, or look under All." : undefined}
              />
            ) : (
              <>
                <ul className="divide-y divide-border dark:divide-white/10">
                  {list.data.map((item) => (
                    <li key={item.key} className="py-4 first:pt-0">
                      <ArabicText
                        item={item}
                        title={item.where === item.label || item.label === "Name" ? item.label : `${item.label} of ${item.where}`}
                        value={edits[item.key] ?? item.ar}
                        onChange={(ar) => edit(item.key, item.ar, ar)}
                      />
                    </li>
                  ))}
                </ul>
                <Pagination
                  page={page}
                  pageSize={pageSize}
                  total={list.total}
                  onPageChange={setPage}
                  onPageSizeChange={(n) => reset(() => setPageSize(n))}
                  noun="texts"
                />
              </>
            )}
          </div>
        </div>
      )}

      <ActionBar on={changed > 0} desktop={changed > 0 ? "md:sticky md:bottom-0 md:mt-4 md:flex md:justify-end md:bg-surface md:py-3 dark:md:bg-zinc-900" : "hidden"}>
        <Button variant="primary" onClick={() => void save()} loading={busy === "save"} disabled={busy !== null || changed === 0}>
          {changed === 1 ? "Save 1 text" : `Save ${changed} texts`}
        </Button>
      </ActionBar>

      {importing && <ArabicImportModal onClose={() => setImporting(false)} onImported={reload} />}
    </Card>
  );
}
