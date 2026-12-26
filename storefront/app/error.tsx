"use client";

import { useEffect } from "react";
import { getPageLanguage, say } from "@/lib/i18n/text";

// Same rationale as admin/app/error.tsx — see that file's comment. No shop
// theming (CSS vars from ShopProvider) is relied on here deliberately: a
// ChunkLoadError can fire before ShopProvider ever finishes loading, so this
// fallback only uses plain, always-available Tailwind classes.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Outside the shop's own providers, so the language comes from the tab.
  const t = say(getPageLanguage());
  useEffect(() => {
    if (error.name === "ChunkLoadError" || error.message.includes("Loading chunk")) {
      window.location.reload();
    }
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-white">
      <div className="text-center">
        <p className="text-sm text-gray-500">{t("Something went wrong. Refreshing…")}</p>
        <button type="button" onClick={reset} className="mt-4 text-sm text-teal-600 underline">
          {t("Try again")}
        </button>
      </div>
    </div>
  );
}
