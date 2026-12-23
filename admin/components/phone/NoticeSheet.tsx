"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BellRing, ChevronRight, ClipboardList, TriangleAlert, X } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import { canOpen } from "@/lib/access";
import { staffPush } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useNotices } from "@/lib/notices";
import { usePhoneChrome } from "@/lib/phone-chrome";
import { SOFT, TILE, TITLE } from "@/components/phone/look";

const ACTION = "flex min-h-11 shrink-0 cursor-pointer items-center rounded-xl bg-border-light px-4 text-[15px] font-semibold text-text-primary active:bg-border dark:bg-white/10 dark:text-zinc-100";

// Everything waiting for the merchant, behind the bell and behind the one-line notice.
export default function NoticeSheet({ onClose }: { onClose: () => void }) {
  const notices = useNotices();
  const { waiting } = usePhoneChrome();
  const { user } = useAuth();
  const mayNotify = canOpen(user, "/settings/notifications");
  // Offered only once Requital can send them at all.
  const [push, setPush] = useState(false);
  useEffect(() => {
    if (!mayNotify) return;
    let live = true;
    staffPush.key().then((r) => live && setPush(!!r.key)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [mayNotify]);
  return (
    <Sheet title="Alerts" onClose={onClose}>
      <ul className="space-y-1 pb-5">
        {waiting > 0 && (
          <li>
            <Link href="/orders" onClick={onClose} className="flex min-h-[60px] items-center gap-3 rounded-2xl px-1 active:bg-border-light dark:active:bg-white/5">
              <span className={`${TILE} size-[42px] rounded-xl`}>
                <ClipboardList className="size-5" aria-hidden="true" />
              </span>
              <span className={`text-base font-bold ${TITLE}`}>
                {waiting} {waiting === 1 ? "order" : "orders"} to accept
              </span>
            </Link>
          </li>
        )}
        {notices.map((n) => (
          <li key={n.id} className="flex gap-3 rounded-2xl px-1 py-2.5">
            <span className="flex size-[42px] shrink-0 items-center justify-center rounded-xl bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              <TriangleAlert className="size-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[15px] leading-snug ${TITLE}`}>{n.text}</span>
              {n.action && (
                <span className="mt-2.5 flex">
                  {n.action.href ? (
                    <Link href={n.action.href} onClick={onClose} className={ACTION}>
                      {n.action.label}
                    </Link>
                  ) : (
                    <button type="button" onClick={n.action.run} className={ACTION}>
                      {n.action.label}
                    </button>
                  )}
                </span>
              )}
            </span>
            {n.dismiss && (
              <button type="button" onClick={n.dismiss} aria-label="Put this alert away" className={`-me-1 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full active:bg-border-light dark:active:bg-white/10 ${SOFT}`}>
                <X className="size-5" aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
        {!waiting && !notices.length && <li className={`px-1 pb-3 text-[15px] ${SOFT}`}>Nothing needs you right now. New orders and problems show here.</li>}
        {push && (
          <li className="border-t border-border-light pt-1 dark:border-white/10">
            <Link href="/settings/notifications" onClick={onClose} className="flex min-h-[60px] items-center gap-3 rounded-2xl px-1 active:bg-border-light dark:active:bg-white/5">
              <span className={`${TILE} size-[42px] rounded-xl`}>
                <BellRing className="size-5" aria-hidden="true" />
              </span>
              <span className={`min-w-0 flex-1 text-base font-bold ${TITLE}`}>New orders on this phone</span>
              <ChevronRight className={`size-5 shrink-0 rtl:rotate-180 ${SOFT}`} aria-hidden="true" />
            </Link>
          </li>
        )}
      </ul>
    </Sheet>
  );
}
