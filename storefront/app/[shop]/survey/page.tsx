"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { lookupSurvey, submitSurvey, withdrawSurveyConsent } from "@/lib/api";
import type { SurveyLookupResult } from "@/lib/types";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { AUTH_CARD_CLASS, AUTH_HEADING_CLASS, FIELD_CLASS, BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS } from "@/lib/form-styles";
import { useT } from "@/lib/i18n";

function SurveyContent() {
  const t = useT();
  const { shop } = useShop();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [survey, setSurvey] = useState<SurveyLookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  // Unchecked by default: sharing the feedback publicly is opt-in.
  const [publishConsent, setPublishConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  async function runLookup() {
    if (!token) {
      setError(t("This survey link is missing its token."));
      setLoading(false);
      return;
    }
    try {
      setSurvey(await lookupSurvey(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't find that survey"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runLookup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitSurvey(token, { rating, comment: comment.trim() || undefined, publishConsent });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't submit your survey"));
    } finally {
      setSubmitting(false);
    }
  }

  // Withdrawal is token-only and one-way: there is no control to agree again
  // once the survey is answered.
  async function handleWithdraw() {
    setWithdrawing(true);
    setWithdrawError(null);
    try {
      await withdrawSurveyConsent(token);
      setWithdrawn(true);
    } catch (err) {
      setWithdrawError(err instanceof Error ? err.message : t("Couldn't withdraw your consent. Please try again."));
    } finally {
      setWithdrawing(false);
    }
  }

  const alreadyResponded = !!survey?.respondedAt;
  const displayRating = submitted ? rating : (survey?.rating ?? 0);
  // What the customer agreed to: what they just ticked, or what the server has.
  const consentGiven = submitted ? publishConsent : survey?.publishConsent === true;
  const consentDeclined = submitted ? !publishConsent : survey?.publishConsent === false;

  return (
    <StorefrontPageShell variant="narrow">
      <div className={AUTH_CARD_CLASS}>
        <h1 className={`${AUTH_HEADING_CLASS} mb-2`}>{t("How was your order?")}</h1>

        {loading && <p className="text-sm text-zinc-500">{t("Loading…")}</p>}

        {!loading && error && <p className="text-sm text-red-600">{error}</p>}

        {!loading && survey && (alreadyResponded || submitted) && (
          <div>
            <p className="text-sm text-zinc-500 mb-3">
              {shop?.name ? t("Thanks for your feedback. {name} appreciates it!", { name: shop.name }) : t("Thanks for your feedback!")}
            </p>
            {displayRating > 0 && <p className="text-sm">{t("Rating: {displayRating}/5", { displayRating })}</p>}
            {withdrawn ? (
              <p role="status" className="mt-4 text-sm">
                {t("Your feedback will no longer be shown on the store's website.")}
              </p>
            ) : consentGiven ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm">
                  {t("You agreed that {shopName} may show your feedback on its website, with your first name and last initial. You can withdraw that at any time.", { shopName: survey.shopName })}
                </p>
                <button type="button" onClick={handleWithdraw} disabled={withdrawing}
                  className={`min-h-11 px-4 rounded-lg font-medium hover:opacity-80 transition-opacity disabled:opacity-50 cursor-pointer ${BUTTON_OUTLINE_CLASS}`}
                >
                  {withdrawing ? t("Withdrawing…") : t("Withdraw my consent")}
                </button>
                {withdrawError && <p className="text-sm text-red-600">{withdrawError}</p>}
              </div>
            ) : consentDeclined ? (
              <p className="mt-4 text-sm text-zinc-500">{t("Your feedback is not shown on the store's website.")}</p>
            ) : null}
          </div>
        )}

        {!loading && survey && !alreadyResponded && !submitted && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-zinc-500 mb-2">
              {t("We'd love to know how your experience with {shopName} went.", { shopName: survey.shopName })}
            </p>
            <div>
              <p className="text-sm font-medium mb-2">{t("Rating")}</p>
              <div className="flex gap-2 max-[374px]:gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={rating === n}
                    onClick={() => setRating(n)}
                    className={`size-10 max-md:size-11 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                      rating >= n ? "border-accent bg-accent/10 text-accent-text" : "border-stroke hover:border-black/30"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="survey-comment" className="text-sm font-medium block mb-1.5">
                {t("Comment (optional)")}
              </label>
              <textarea
                id="survey-comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                className={FIELD_CLASS}
              />
            </div>
            <label htmlFor="survey-publish-consent" className="flex items-start gap-2 text-sm cursor-pointer">
              <input
                id="survey-publish-consent"
                type="checkbox"
                checked={publishConsent}
                onChange={(e) => setPublishConsent(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
              <span>{t("You may show my feedback on the store's website.")}</span>
            </label>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={submitting || rating < 1} className={BUTTON_PRIMARY_CLASS}>
              {submitting ? t("Submitting…") : t("Submit")}
            </button>
          </form>
        )}
      </div>
    </StorefrontPageShell>
  );
}

export default function SurveyPage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-zinc-500">{t("Loading…")}</p>}>
      <SurveyContent />
    </Suspense>
  );
}
