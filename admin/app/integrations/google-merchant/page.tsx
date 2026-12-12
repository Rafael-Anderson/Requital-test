"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Info } from "lucide-react";
import { getMerchantFeed, setMerchantFeedToken, validateMerchantFeed } from "@/lib/api";
import type { MerchantFeedStatus, MerchantFeedValidation } from "@/lib/types";
import Card from "@/components/ui/Card";
import CardGrid, { CARD_SPAN_FULL } from "@/components/ui/CardGrid";
import Button from "@/components/ui/Button";
import Toggle from "@/components/ui/Toggle";
import Modal from "@/components/ui/Modal";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { MERCHANT_CENTER_STEPS } from "@/lib/merchant-center-guide";


// Integrations > Google Merchant Center: the shop's product feed for Google
// Shopping and free listings, which Google fetches on a schedule.
export default function GoogleMerchantPage() {
  const toast = useToast();
  const [status, setStatus] = useState<MerchantFeedStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<MerchantFeedValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [savingToken, setSavingToken] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const latest = useRef(0);

  function load() {
    const req = ++latest.current;
    getMerchantFeed()
      .then((s) => {
        if (req === latest.current) setStatus(s);
      })
      .catch((err: unknown) => {
        if (req === latest.current) setError(err instanceof Error ? err.message : "Could not load the feed");
      });
  }

  function refresh() {
    setError(null);
    load();
  }

  useEffect(() => {
    load();
  }, []);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Feed URL copied");
    } catch {
      toast("Could not copy", "error");
    }
  }

  async function handleValidate() {
    setValidating(true);
    try {
      setValidation(await validateMerchantFeed());
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not validate the feed", "error");
    } finally {
      setValidating(false);
    }
  }

  async function handleToken(next: boolean) {
    const ok = await confirmDialog({
      message: next
        ? "Require a secret token in the feed URL? The URL changes: update it in Merchant Center."
        : "Make the feed URL public again? The current token stops working: update the URL in Merchant Center.",
      confirmLabel: next ? "Require token" : "Make public",
    });
    if (!ok) return;
    setSavingToken(true);
    try {
      setStatus(await setMerchantFeedToken(next));
      toast(next ? "Token required. Copy the new feed URL." : "The feed URL is public again.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not change the token", "error");
    } finally {
      setSavingToken(false);
    }
  }

  if (!status) {
    return (
      <PageShell variant="wide">
        {error ? (
          <Card>
            <LoadFailed what="the Google Merchant Center feed" onRetry={refresh} />
          </Card>
        ) : (
          <CardSkeleton />
        )}
      </PageShell>
    );
  }

  return (
    <PageShell variant="wide">
      <CardGrid>
        <Card className={`space-y-4 ${CARD_SPAN_FULL}`} data-testid="merchant-feed-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Google Merchant Center</h3>
              <p className="text-xs text-text-faint mt-1">
                Your products as a feed Google fetches every day for Shopping ads and free listings.
              </p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setGuideOpen(true)}>
              <Info className="size-3.5" aria-hidden="true" />
              How to add it to Merchant Center
            </Button>
          </div>

          {!status.published && (
            <p role="note" className="text-xs text-amber-800 dark:text-amber-300">
              Your store is not published, so Google cannot fetch the feed yet.
            </p>
          )}

          <div>
            <p className="text-[13px] font-semibold text-text-secondary dark:text-zinc-400 mb-1.5">Feed URL</p>
            <div className="flex items-center gap-2">
              <code
                dir="ltr"
                title={status.feedUrl}
                data-testid="merchant-feed-url"
                className="min-w-0 flex-1 truncate text-xs rounded border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 px-2 py-1.5"
              >
                {status.feedUrl}
              </code>
              <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={() => copy(status.feedUrl)}>
                <Copy className="size-3.5" aria-hidden="true" />
                Copy
              </Button>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Items in the feed</dt>
              <dd className="font-medium" data-testid="merchant-feed-count">{status.itemCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Last generated</dt>
              <dd className="font-medium">{new Date(status.lastGeneratedAt).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Excluded products</dt>
              <dd className="font-medium">{status.excluded.length}</dd>
            </div>
          </dl>

          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-text-secondary dark:text-zinc-300">Require a secret token</p>
              <p className="text-xs text-text-faint mt-0.5">
                Off: anyone with the URL can read the feed (the same products your store shows). On: only the URL
                with the token works.
              </p>
            </div>
            <Toggle
              checked={status.tokenRequired}
              onChange={handleToken}
              disabled={savingToken}
              label="Require a secret token"
            />
          </div>

          <div className="flex justify-end">
            <Button variant="primary" onClick={handleValidate} disabled={validating} loading={validating}>
              {validating ? "Validating…" : "Validate feed"}
            </Button>
          </div>

          {validation && (
            <div
              role="status"
              data-testid="merchant-feed-validation"
              className={`rounded-lg border px-3 py-2 text-sm ${validation.ok ? "border-green-200 bg-green-50 text-green-800 dark:border-green-900/50 dark:bg-green-950/30 dark:text-green-300" : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"}`}
            >
              {validation.ok ? (
                <p>All {validation.itemCount} items have every attribute Google requires.</p>
              ) : (
                <>
                  {validation.shopProblems.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                  {validation.problems.length > 0 && (
                    <ul className="mt-1 list-disc ps-5 space-y-0.5">
                      {validation.problems.slice(0, 50).map((p) => (
                        <li key={p.id}>
                          Item {p.id}: {p.problems.join(", ")}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}
        </Card>

        {status.excluded.length > 0 && (
          <Card className={`space-y-2 ${CARD_SPAN_FULL}`}>
            <h3 className="text-sm font-semibold">Not in the feed</h3>
            <ul className="divide-y divide-gray-100 dark:divide-white/10 text-sm" data-testid="merchant-feed-excluded">
              {status.excluded.map((e) => (
                <li key={`${e.productId}-${e.name}`} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">{e.name}</span>
                  <span className="text-text-muted">{e.reason}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </CardGrid>

      {guideOpen && (
        <Modal
          size="md"
          title="Add your feed to Google Merchant Center"
          onClose={() => setGuideOpen(false)}
          footer={(requestClose) => (
            <div className="flex justify-end">
              <Button type="button" variant="primary" onClick={requestClose}>
                Close
              </Button>
            </div>
          )}
        >
          <ol className="list-decimal space-y-2 ps-5 text-sm text-text-secondary dark:text-zinc-300" data-testid="merchant-feed-guide">
            {MERCHANT_CENTER_STEPS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </Modal>
      )}
    </PageShell>
  );
}
