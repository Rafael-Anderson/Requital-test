"use client";

import type { ReactNode } from "react";
import { usePhoneActionBar } from "@/lib/phone-chrome";

// A page's one main action. On a phone it is fixed above the bottom edge, in reach of a
// thumb, and takes the place of the menu bar; from md up it is a plain row wherever the
// page puts it (`desktop` are the classes that row always had).
export default function ActionBar({ children, desktop = "", on = true }: { children: ReactNode; desktop?: string; on?: boolean }) {
  usePhoneActionBar(on);
  return (
    <div
      className={`action-bar max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:flex max-md:gap-2.5 max-md:border-t max-md:border-border max-md:bg-white max-md:px-4 max-md:pt-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:max-md:border-white/10 dark:max-md:bg-zinc-900 max-md:[&>button]:min-h-[52px] max-md:[&>button]:flex-1 max-md:[&>button]:rounded-[14px] max-md:[&>button]:text-base ${desktop}`}
    >
      {children}
    </div>
  );
}
