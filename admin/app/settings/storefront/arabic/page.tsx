"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { getShop, getTranslationSummary } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import type { TranslationSummary } from "@/lib/types";
import ArabicSwitches, { type ArabicSettings } from "@/components/arabic/ArabicSwitches";
import ArabicTexts from "@/components/arabic/ArabicTexts";
import Card from "@/components/ui/Card";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

export default function ArabicPage() {
  const { user } = useAuth();
  // The switches are the owner's. A store manager writes the texts.
  const owner = user?.role === "admin";
  const [settings, setSettings] = useState<ArabicSettings | null>(null);
  const [summary, setSummary] = useState<TranslationSummary | null>(null);
  const [failed, setFailed] = useState({ settings: false, summary: false });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!owner) return;
    let live = true;
    getShop()
      .then((s) => {
        if (!live) return;
        setSettings({ arabicEnabled: !!s.arabicEnabled, arabicFirst: !!s.arabicFirst, invoiceBilingual: !!s.invoiceBilingual });
        setFailed((f) => ({ ...f, settings: false }));
      })
      .catch(() => live && setFailed((f) => ({ ...f, settings: true })));
    return () => {
      live = false;
    };
  }, [owner, reloadKey]);

  useEffect(() => {
    let live = true;
    getTranslationSummary()
      .then((s) => {
        if (!live) return;
        setSummary(s);
        setFailed((f) => ({ ...f, summary: false }));
      })
      .catch(() => live && setFailed((f) => ({ ...f, summary: true })));
    return () => {
      live = false;
    };
  }, [reloadKey]);

  const retry = () => setReloadKey((k) => k + 1);

  return (
    <PageShell variant="wide">
      <div className="space-y-4">
        {owner &&
          (settings ? (
            <ArabicSwitches
              value={settings}
              approved={summary?.approved ?? null}
              mayTurnOn={summary?.mayTurnOn ?? null}
              missing={summary ? summary.groups.reduce((n, g) => n + g.missing, 0) : null}
              onChange={setSettings}
            />
          ) : failed.settings ? (
            <SettingsLoadFailed onRetry={retry} />
          ) : (
            <SettingsContentSkeleton cards={1} fieldsPerCard={1} />
          ))}

        {canOpen(user, "/theme") && (
          <Card className="!p-0">
            <Link href="/theme" className="flex min-h-14 items-center justify-between gap-3 px-6 py-3 text-sm max-md:px-4">
              <span>
                <span className="font-medium text-text-primary dark:text-zinc-100">Texts in your theme</span>
                <span className="block text-xs text-text-faint max-md:text-sm">
                  Headings and buttons on your pages. Open your theme and choose{" "}
                  {summary?.enabled === false ? "Write Arabic texts in its menu" : "Arabic above the preview"}.
                </span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />
            </Link>
          </Card>
        )}

        {summary ? (
          <ArabicTexts summary={summary} onSaved={retry} />
        ) : failed.summary ? (
          <LoadFailed what="your texts" onRetry={retry} />
        ) : (
          <SettingsContentSkeleton cards={1} fieldsPerCard={6} />
        )}
      </div>
    </PageShell>
  );
}
