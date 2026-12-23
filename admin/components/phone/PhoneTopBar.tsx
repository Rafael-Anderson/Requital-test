"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, ChevronDown, ChevronLeft, Store } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import UserMenu from "@/components/UserMenu";
import SectionSheet from "@/components/phone/SectionSheet";
import FilterButton from "@/components/phone/FilterButton";
import NoticeSheet from "@/components/phone/NoticeSheet";
import { useAuth } from "@/lib/auth-context";
import { useNotices } from "@/lib/notices";
import { barItems, phoneBackFor, usePhoneChrome } from "@/lib/phone-chrome";

export const HEADER_ACTIONS_ID = "phone-header-actions";
const ICON = "flex size-11 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors active:bg-border-light dark:text-zinc-200 dark:active:bg-white/10";

// The phone's top bar. The five main screens show the wordmark; every other page shows a
// back arrow and its own title, which opens the section's other pages when it has some.
export default function PhoneTopBar({ storeUrl }: { storeUrl: string | null }) {
  const { user } = useAuth();
  const path = usePathname();
  const { title, subtitle, back, tabs, waiting } = usePhoneChrome();
  const notices = useNotices();
  const [sheet, setSheet] = useState<"section" | "alerts" | null>(null);
  const main = barItems(user).some((i) => i.href === path);
  const inTabs = tabs.length > 1 && tabs.some((t) => t.href === path);
  // A section's own heading names the section; its tab names the page.
  const shown = (inTabs && tabs.find((t) => t.href === path)?.label) || title;
  const alerts = notices.length + (waiting > 0 ? 1 : 0);

  return (
    <div className="flex h-16 items-center gap-1 ps-2 pe-3 md:hidden">
      {main ? (
        <Link href="/" aria-label="Requital home" className="me-auto flex h-11 items-center ps-3 pe-2">
          <RequitalLogo variant="wordmark-r" title="" className="h-[21px] w-auto" />
        </Link>
      ) : (
        <>
          <Link href={phoneBackFor(path, back, tabs, user)} aria-label="Back" className={`${ICON} shrink-0`}>
            <ChevronLeft className="size-6 text-text-primary rtl:rotate-180 dark:text-zinc-50" aria-hidden="true" />
          </Link>
          {inTabs ? (
            <button type="button" onClick={() => setSheet("section")} aria-haspopup="dialog" className="me-auto flex min-h-11 min-w-0 cursor-pointer items-center gap-1 rounded-xl pe-1 text-start text-lg font-bold text-text-primary dark:text-zinc-50">
              <span className="truncate">{shown}</span>
              <ChevronDown className="size-5 shrink-0 text-text-muted dark:text-zinc-400" aria-hidden="true" />
            </button>
          ) : (
            <span className="me-auto min-w-0" aria-hidden="true">
              <span className="block truncate text-lg font-bold leading-tight text-text-primary dark:text-zinc-50">{shown}</span>
              {subtitle && <span className="block truncate text-[13px] leading-tight text-text-muted dark:text-zinc-400">{subtitle}</span>}
            </span>
          )}
        </>
      )}
      {!main && <FilterButton />}
      <div id={HEADER_ACTIONS_ID} className="flex shrink-0 items-center gap-1" />
      {main && (
        <>
          {storeUrl && (
            <a href={storeUrl} target="_blank" rel="noopener noreferrer" aria-label="View store" className={ICON}>
              <Store className="size-[21px]" strokeWidth={1.8} aria-hidden="true" />
            </a>
          )}
          <button type="button" onClick={() => setSheet("alerts")} aria-label={alerts ? `Alerts, ${alerts} new` : "Alerts"} aria-haspopup="dialog" className={`${ICON} relative`}>
            <Bell className="size-[21px]" strokeWidth={1.8} aria-hidden="true" />
            {alerts > 0 && <span className="absolute end-[9px] top-[8px] size-[11px] rounded-full border-2 border-white bg-accent dark:border-zinc-950 dark:bg-brand-mint" />}
          </button>
          <UserMenu />
        </>
      )}
      {sheet === "section" && <SectionSheet onClose={() => setSheet(null)} />}
      {sheet === "alerts" && <NoticeSheet onClose={() => setSheet(null)} />}
    </div>
  );
}
