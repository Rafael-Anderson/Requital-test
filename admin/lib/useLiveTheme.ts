"use client";

import { useEffect, useState } from "react";
import { listThemes } from "@/lib/api";
import type { ThemeListItem } from "@/lib/types";

/** The published theme: null when the shop still shows the classic look, undefined until known. */
export function useLiveTheme(): ThemeListItem | null | undefined {
  const [live, setLive] = useState<ThemeListItem | null | undefined>(undefined);
  useEffect(() => {
    let here = true;
    listThemes()
      .then((all) => here && setLive(all.find((t) => t.isPublished) ?? null))
      // Not known: show everything rather than hide a setting someone needs.
      .catch(() => here && setLive(null));
    return () => {
      here = false;
    };
  }, []);
  return live;
}
