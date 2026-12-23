"use client";

import { useEffect, useSyncExternalStore } from "react";

// Things that need the merchant's attention. A desktop shows each as its own strip. On a
// phone those strips pushed the first order off the screen, so they collect here instead:
// one line under the top bar (components/phone/NoticeLine.tsx) that opens the full list.
export interface Notice {
  id: string;
  text: string;
  action?: { label: string; href?: string; run?: () => void };
  dismiss?: () => void;
}

let notices: Notice[] = [];
const listeners = new Set<() => void>();
const NONE: Notice[] = [];

function change(next: Notice[]) {
  notices = next;
  listeners.forEach((l) => l());
}

export function useNotices(): Notice[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => notices,
    () => NONE,
  );
}

// `list` is everything this source has to say right now; an empty list clears it.
export function useNoticeSource(source: string, list: Notice[]) {
  const key = list.map((n) => `${n.id}|${n.text}`).join("\n");
  useEffect(() => {
    const mine = (n: Notice) => n.id.startsWith(`${source}:`);
    change([...notices.filter((n) => !mine(n)), ...list.map((n) => ({ ...n, id: `${source}:${n.id}` }))]);
    return () => change(notices.filter((n) => !mine(n)));
    // `list` is rebuilt every render; its words are what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key]);
}
