"use client";

import { useState, useSyncExternalStore } from "react";
import { ChevronRight, TriangleAlert, WifiOff } from "lucide-react";
import NoticeSheet from "@/components/phone/NoticeSheet";
import { useNotices } from "@/lib/notices";

function watchNetwork(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

// The strips a desktop stacks above the page, as one line.
export default function NoticeLine() {
  const notices = useNotices();
  const [open, setOpen] = useState(false);
  const offline = useSyncExternalStore(watchNetwork, () => !navigator.onLine, () => false);
  return (
    <>
      {offline && (
        <p role="status" className="flex min-h-11 items-center gap-2.5 bg-brand-ink px-5 text-sm font-medium text-white md:hidden">
          <WifiOff className="size-4 shrink-0 text-brand-mint" aria-hidden="true" />
          You are offline. This is the last update we have.
        </p>
      )}
      {notices.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 bg-warning-bg px-5 text-start text-sm font-medium text-warning-text md:hidden dark:bg-amber-950/60 dark:text-amber-200"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{notices.length === 1 ? notices[0].text : `${notices.length} things need your attention`}</span>
          <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
        </button>
      )}
      {open && <NoticeSheet onClose={() => setOpen(false)} />}
    </>
  );
}
