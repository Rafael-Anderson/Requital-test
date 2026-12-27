"use client";

import { usePathname } from "next/navigation";
import { SETTINGS_ABOUT } from "@/lib/settings-about";

export default function SettingsAbout() {
  const about = SETTINGS_ABOUT[usePathname()];
  if (!about) return null;
  return <p className="mb-4 max-w-2xl text-sm leading-snug text-text-muted max-md:px-1 max-md:text-[15px] dark:text-zinc-400">{about}</p>;
}
