"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { HttpError, checkQuotePayment, getQuote, markQuoteSeen, priceQuote, quotePdfUrl } from "@/lib/api";
import type { QuoteBill, QuotePage } from "@/lib/company-sales";
import { localeFor, useLanguage, useT } from "@/lib/i18n";
import { formatDeliveryDate } from "@/lib/order-confirmation";
import { usePublishHeight } from "@/lib/use-publish-height";
import { BUTTON_PRIMARY_CLASS } from "@/lib/form-styles";
import { Backdrop, Money, PageNote, PageWait, QUIET_BUTTON_CLASS, SHEET_CLASS, ShopContact } from "@/components/company/Parts";
import { QuoteSheet, QuoteTotals } from "@/components/company/QuoteSheet";
import { AcceptQuote, DeclineQuote, PayQuote, QuoteTalk } from "@/components/company/QuoteActions";
import { usePaymentCheck } from "@/components/company/use-payment-check";

// The page of a quote a shop sent: read it, choose the extras, ask, accept with a signature,
// pay, or decline. The link carries a token that only the customer has, so no ad or pixel
// event fires here and nothing stores the address (lib/redact-token-url.ts).

export default function QuotePageRoute() {
  const t = useT();
  const language = useLanguage();
  const { shop: shopSlug, token } = useParams<{ shop: string; token: string }>();

  const [page, setPage] = useState<QuotePage | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const [extras, setExtras] = useState<string[]>([]);
  const [priced, setPriced] = useState<{ key: string; bill: QuoteBill } | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getQuote(shopSlug, token).then(
      (q) => {
        if (!live) return;
        setPage(q);
        setError(null);
        if (q.state === "sent") markQuoteSeen(shopSlug, token, q.version).catch(() => undefined);
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof HttpError && err.status === 404) setMissing(true);
        else setError(err instanceof Error ? err.message : t("Couldn't load this quote"));
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, token, reload]);

  const checking = usePaymentCheck(page !== null, () => checkQuotePayment(shopSlug, token), setPage);

  const open = page?.state === "sent" || page?.state === "seen";
  const key = [...extras].sort().join(",");
  const version = page?.version;

  // The server prices every choice; the page only shows the answer.
  useEffect(() => {
    if (!open || !key || version === undefined) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      priceQuote(shopSlug, token, { version, extras: key.split(",") }, stop.signal).then(
        (bill) => {
          setPriced({ key, bill });
          setPriceError(null);
        },
        (err: unknown) => {
          if (stop.signal.aborted) return;
          if (err instanceof HttpError && err.code) movedOn(err.message);
          else setPriceError(err instanceof Error ? err.message : t("Couldn't work out the price"));
        },
      );
    }, 250);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, version, shopSlug, token]);

  // The shop changed the quote while it was open here: show the new one and say so.
  function movedOn(message: string) {
    setNotice(message);
    setExtras([]);
    setPriced(null);
    setReload((n) => n + 1);
    window.scrollTo({ top: 0 });
  }

  const signRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [signInView, setSignInView] = useState(false);
  usePublishHeight(barRef, "--sticky-bar-h", open && !signInView);
  useEffect(() => {
    const el = signRef.current;
    if (!open || !el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(([e]) => setSignInView(e.isIntersecting));
    seen.observe(el);
    return () => seen.disconnect();
  }, [open]);

  if (missing) return <PageNote testId="quote-missing" title={t("Quote not found")} text={t("This link is not valid. Please check it, or contact the shop.")} />;
  if (!page) return <PageWait error={error} onRetry={() => setReload((n) => n + 1)} />;

  const { quote } = page;
  const bill = open && key ? (priced?.key === key ? priced.bill : null) : quote.bill;
  const shownBill = bill ?? priced?.bill ?? quote.bill;
  const day = (ymd: string) => formatDeliveryDate(ymd, localeFor(language));

  function accepted(next: QuotePage) {
    setPage(next);
    setNotice(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <Backdrop>
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6" data-testid={`quote-${page.state}`}>
        <div className="space-y-4 sm:space-y-6">
          {notice && (
            <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              {notice}
            </p>
          )}
          {page.accepted && (
            <div role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900" data-testid="quote-signed">
              <p className="text-base font-semibold">{t("You accepted this quote. Thank you.")}</p>
              <p className="mt-1">
                {t("Signed by {name} on {date}, version {version}.", {
                  name: page.accepted.name,
                  date: new Intl.DateTimeFormat(localeFor(language), { dateStyle: "long", timeStyle: "short" }).format(new Date(page.accepted.at)),
                  version: page.accepted.version,
                })}
              </p>
              {page.pay && <p className="mt-1">{t("Your order number is {number}.", { number: page.pay.orderNumber })}</p>}
            </div>
          )}
          {page.state === "declined" && <State text={t("You declined this quote. If you change your mind, ask the shop below.")} />}
          {page.state === "expired" && <State text={t("This quote was valid until {date}. Ask the shop below for a new one.", { date: day(quote.validUntil) ?? "" })} />}
          {page.state === "cancelled" && <State text={t("The shop cancelled this quote.")} />}

          <QuoteSheet
            page={page}
            bill={shownBill}
            waiting={bill === null}
            extras={open ? extras : null}
            onExtra={(id, on) => setExtras((now) => (on ? [...now, id] : now.filter((x) => x !== id)))}
          />

          {page.pay && <PayQuote shopSlug={shopSlug} token={token} page={page} checking={checking} onPage={setPage} />}

          {open && (
            <div ref={signRef} id="accept" className="scroll-mt-24">
              <AcceptQuote
                shopSlug={shopSlug}
                token={token}
                version={page.version}
                person={quote.person}
                extras={extras}
                bill={bill}
                currency={quote.currency}
                onDone={accepted}
                onMoved={movedOn}
              />
            </div>
          )}

          {page.state !== "cancelled" && <QuoteTalk shopSlug={shopSlug} token={token} page={page} onPage={setPage} />}
          {open && <DeclineQuote shopSlug={shopSlug} token={token} version={page.version} person={quote.person} onDone={accepted} onMoved={movedOn} />}
        </div>

        <aside className="mt-4 sm:mt-6 lg:mt-0 lg:sticky lg:top-24">
          <div className={`${SHEET_CLASS} sm:!p-6 space-y-4`}>
            <div className="max-lg:hidden">
              <QuoteTotals bill={shownBill} currency={quote.currency} taxInclusive={quote.taxInclusive} waiting={bill === null} signed={page.accepted !== null} />
            </div>
            {priceError && (
              <p role="alert" className="text-sm text-red-600">
                {priceError}
              </p>
            )}
            {open && (
              <a href="#accept" className={`${BUTTON_PRIMARY_CLASS} w-full inline-flex items-center justify-center max-lg:hidden`}>
                {t("Accept this quote")}
              </a>
            )}
            <a href={quotePdfUrl(shopSlug, token)} target="_blank" rel="noopener noreferrer" className={`${QUIET_BUTTON_CLASS} w-full`}>
              {t("Open as PDF")}
            </a>
            <ShopContact shop={page.shop} />
          </div>
        </aside>
      </div>

      {open && !signInView && (
        <div
          ref={barRef}
          className="lg:hidden fixed bottom-[calc(var(--bottom-nav-h,0px)+var(--cookie-banner-h,0px))] inset-x-0 z-40 flex items-center justify-between gap-3 border-t border-stroke bg-background px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]"
        >
          <p className={`font-semibold ${bill ? "" : "opacity-50"}`} aria-live="polite">
            <Money amount={shownBill.total} currency={quote.currency} />
          </p>
          <a href="#accept" className={`${BUTTON_PRIMARY_CLASS} inline-flex items-center`}>
            {t("Accept this quote")}
          </a>
        </div>
      )}
    </Backdrop>
  );
}

function State({ text }: { text: string }) {
  return (
    <p role="status" className="rounded-lg border border-stroke bg-background p-4 text-sm">
      {text}
    </p>
  );
}
