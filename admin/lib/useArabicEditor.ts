"use client";

import { useCallback, useEffect, useState } from "react";
import { getEntityTranslations, saveTranslations } from "@/lib/api";
import type { TranslatedType, TranslationItem } from "@/lib/types";

const NONE: { owner: string; items: TranslationItem[] } = { owner: "", items: [] };

// The Arabic of one product, collection, page or group, saved together with its English.
// Nothing shows for a shop that does not sell in Arabic, or before the thing exists.
export function useArabicEditor(type: TranslatedType, id: number | null) {
  const owner = id ? `${type}:${id}` : "";
  const [loaded, setLoaded] = useState(NONE);
  const [edits, setEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!id) return;
    let live = true;
    getEntityTranslations(type, id)
      .then((r) => live && setLoaded({ owner: `${type}:${id}`, items: r.items }))
      // A role that may not write Arabic just sees none.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [type, id]);

  const items = loaded.owner === owner ? loaded.items : NONE.items;
  const set = useCallback((key: string, ar: string) => setEdits((e) => ({ ...e, [key]: ar })), []);

  // After the English, so the Arabic counts as written for the English just saved.
  const save = useCallback(async () => {
    const changed = items.filter((i) => edits[i.key] !== undefined && edits[i.key].trim() !== i.ar);
    if (!changed.length) return;
    await saveTranslations(changed.map((i) => ({ key: i.key, ar: edits[i.key] })));
    setLoaded({
      owner,
      items: items.map((i) => (changed.includes(i) ? { ...i, ar: edits[i.key].trim(), outdated: false } : i)),
    });
    setEdits({});
  }, [items, edits, owner]);

  return { items, edits, set, save };
}

export type ArabicEditor = ReturnType<typeof useArabicEditor>;
