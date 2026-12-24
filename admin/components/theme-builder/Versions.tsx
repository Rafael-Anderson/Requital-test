"use client";

import { useCallback, useEffect, useState } from "react";
import { History } from "lucide-react";
import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";
import { listThemeVersions } from "@/lib/api";
import type { ThemeVersionItem } from "@/lib/types";
import type { ThemeEditorState } from "@/lib/useThemeEditor";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Every time this theme was published. Look at one first, then bring it back into the draft. */
export default function Versions({ editor, onClose }: { editor: ThemeEditorState; onClose: () => void }) {
  const [rows, setRows] = useState<ThemeVersionItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const id = editor.theme?.id;

  const load = useCallback(() => {
    if (!id) return;
    setFailed(false);
    listThemeVersions(id).then(setRows).catch(() => setFailed(true));
  }, [id]);
  useEffect(load, [load]);

  return (
    <Modal onClose={onClose} title="Earlier versions" size="sm">
      {(close) => (
        <div>
          <p className="mb-3 text-sm text-text-muted">Each time you publish, that version is kept here, up to the last 20. Look at one, then decide if you want it back.</p>
          {failed && (
            <div className="rounded-xl bg-page p-4 text-sm dark:bg-white/5">
              <p className="mb-3">The versions could not be loaded.</p>
              <Button size="sm" onClick={load}>
                Try again
              </Button>
            </div>
          )}
          {!failed && rows === null && <div className="h-24 animate-pulse rounded-xl bg-page dark:bg-white/5" aria-label="Loading" />}
          {rows?.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-page px-4 py-8 text-center dark:bg-white/5">
              <History className="size-6 text-accent" aria-hidden />
              <p className="text-sm font-medium">No versions yet</p>
              <p className="text-sm text-text-muted">The first one appears after you publish this theme.</p>
            </div>
          )}
          <ul className="space-y-2">
            {rows?.map((v, i) => (
              <li key={v.id} className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-3 dark:border-white/10">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{when(v.publishedAt)}</span>
                  <span className="block truncate text-[13px] text-text-muted max-md:text-sm">
                    {i === 0 && editor.theme?.isPublished ? "Live now" : "Published"}
                    {v.publishedByName ? ` by ${v.publishedByName}` : ""}
                  </span>
                </span>
                <Button
                  size="sm"
                  onClick={async () => {
                    await editor.showVersion(v.id, when(v.publishedAt));
                    close();
                  }}
                >
                  Look at it
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
