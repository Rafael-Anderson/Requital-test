"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { CARD, MAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, chosen } from "@/components/pos/parts";
import { Page } from "@/components/pos/TillPages";
import { useToast } from "@/components/ui/Toast";
import { homeFor } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import { GUIDES, GUIDE_ROLES, guideHtml, type GuideRole } from "@/lib/pos-guides";
import { printHtml } from "@/lib/print-html";

/** How each role works with the point of sale, to read here or to print on one page. */
export default function GuidePage() {
  const { user } = useAuth();
  const toast = useToast();
  const own = GUIDE_ROLES.find((r) => r === user?.role);
  const [picked, setPicked] = useState<GuideRole | null>(null);
  const role = picked ?? own ?? "owner";
  const guide = GUIDES[role];
  const print = () => void printHtml(guideHtml(role, window.location.origin), "guide").catch(() => toast("The page could not be printed. Try again.", "error"));
  return (
    <Page title="Guides" back={own === "kitchen" ? { label: "Back to the kitchen screen", href: homeFor(user!) } : { label: "Back to the till", href: "/pos" }}>
      <div role="radiogroup" aria-label="Guide for" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {GUIDE_ROLES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={r === role} onClick={() => setPicked(r)} className={`${CHOICE} ${chosen(r === role)}`}>
            {GUIDES[r].title}
          </button>
        ))}
      </div>
      <h2 className={`mt-5 text-2xl font-bold ${TITLE}`}>{guide.title}</h2>
      <p className={`mt-1 text-base ${SOFT}`}>{guide.about}</p>
      <button type="button" onClick={print} className={`${MAIN} mt-4`}>
        <Printer className="size-5" aria-hidden="true" />
        Print this page
      </button>
      <ol className="mt-5 space-y-4">
        {guide.steps.map((s, i) => (
          <li key={s.title} className={`${CARD} overflow-hidden`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/guides/${s.picture}.webp`} alt="" width={960} height={558} loading="lazy" decoding="async" className="aspect-[1.72] h-auto w-full border-b border-border dark:border-white/10" />
            <div className="flex gap-3 p-4">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-base font-bold text-white">{i + 1}</span>
              <div className="min-w-0">
                <h3 className={`text-lg font-bold leading-8 ${TITLE}`}>{s.title}</h3>
                <p className={`text-base ${SOFT}`}>{s.text}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <dl className={`${CARD} mt-4 space-y-3 p-4`}>
        {guide.trouble.map((t) => (
          <div key={t.when}>
            <dt className={`text-base font-bold ${TITLE}`}>{t.when}</dt>
            <dd className={`text-base ${SOFT}`}>{t.then}</dd>
          </div>
        ))}
      </dl>
    </Page>
  );
}
