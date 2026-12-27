"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { billing } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { bannerText, PLAN_PAGE, type BillingMessage } from "@/lib/billing";
import { useIsApp } from "@/lib/useIsApp";
import { useNoticeSource } from "@/lib/notices";

// One line above every page when the shop's own plan needs somebody: the trial is ending, a
// payment failed. The server decides what to say and says nothing while Requital does not
// charge. Never in the phone app, where Apple does not allow it.
export default function BillingBanner() {
  const { user } = useAuth();
  const inApp = useIsApp();
  const pathname = usePathname();
  const [message, setMessage] = useState<BillingMessage | null>(null);
  const ask = user?.role === "admin" && !inApp;
  // The page itself says the same, and what happens there changes the message.
  const onPlanPage = pathname === PLAN_PAGE;

  useEffect(() => {
    if (!ask || onPlanPage) return;
    let live = true;
    billing
      .banner()
      .then((b) => live && setMessage(b.open ? b.message : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ask, onPlanPage]);

  const words = ask && !onPlanPage && message ? bannerText(message) : null;
  useNoticeSource("billing", words ? [{ id: "plan", text: words.text, action: { label: words.action, href: PLAN_PAGE } }] : []);
  if (!words) return null;

  const urgent = message!.kind === "payment_failed" || message!.kind === "trial_over";
  return (
    <div
      role={urgent ? "alert" : "status"}
      className="flex max-md:hidden items-center justify-between gap-4 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
    >
      <span>{words.text}</span>
      <Link href={PLAN_PAGE} className="shrink-0 rounded-lg border border-amber-300 px-3 py-1 text-xs font-medium hover:opacity-80 dark:border-amber-800">
        {words.action}
      </Link>
    </div>
  );
}
