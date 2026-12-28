"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { answerStarterClaim, getStarterClaims, type StarterClaims } from "@/lib/api";

// Promises an earlier template put in the live theme, which nobody checked with the owner:
// change it, take it off, or say it is true. Shows nothing when there are none.
export default function StarterClaimsCard({ onChanged }: { onChanged?: () => void }) {
  const toast = useToast();
  const [found, setFound] = useState<StarterClaims | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getStarterClaims()
      .then((r) => live && setFound(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!found?.themeId || !found.claims.length) return null;
  const { themeId, claims } = found;

  async function answer(part: string, text: string, what: "remove" | "keep") {
    setBusy(part);
    try {
      setFound(await answerStarterClaim(themeId!, part, what));
      toast(
        what === "remove"
          ? `"${text}" is off your shop. The version before it is under Versions in the theme editor.`
          : `"${text}" stays.`,
      );
      onChanged?.();
    } catch {
      toast("That did not work. Try again.", "error");
      getStarterClaims().then(setFound).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-testid="starter-claims" className="mb-8">
      <h2 className="text-base font-bold text-text-primary dark:text-zinc-50">Are these true for your shop?</h2>
      <p className="mt-1 text-sm text-text-muted">
        These sentences came with your template and your customers can see them now. Change or remove the ones you do not offer.
      </p>
      <ul className="mt-3 divide-y divide-border dark:divide-white/10">
        {claims.map((c) => (
          <li key={c.id} className="flex flex-col gap-3 py-3 last:pb-0 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere] dark:text-zinc-50">{c.text}</p>
              <p className="text-sm text-text-muted">In the {c.where}</p>
            </div>
            <div className="flex shrink-0 gap-2 max-md:grid max-md:grid-cols-3">
              <Link href={`/theme/${themeId}/builder?panel=sections&node=${encodeURIComponent(c.id)}`} aria-label={`Edit: ${c.text}`} className="inline-flex items-center justify-center rounded-[10px] border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-text-primary hover:bg-page dark:border-white/15 dark:bg-transparent dark:text-inherit dark:hover:bg-white/10 max-md:min-h-11">
                Edit
              </Link>
              <Button
                variant="secondary"
                className="max-md:w-full"
                aria-label={`Remove: ${c.text}`}
                loading={busy === c.id}
                disabled={busy !== null}
                onClick={() => void answer(c.id, c.text, "remove")}
              >
                Remove
              </Button>
              <Button
                variant="secondary"
                className="max-md:w-full"
                aria-label={`It is true: ${c.text}`}
                disabled={busy !== null}
                onClick={() => void answer(c.id, c.text, "keep")}
              >
                It is true
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
