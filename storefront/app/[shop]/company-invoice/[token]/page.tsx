"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { HttpError, checkCompanyInvoice, companyInvoicePdfUrl, getCompanyInvoice, payCompanyInvoice } from "@/lib/api";
import type { CompanyInvoicePage } from "@/lib/company-sales";
import { BUTTON_PRIMARY_CLASS } from "@/lib/form-styles";
import { localeFor, useLanguage, useT } from "@/lib/i18n";
import { formatDeliveryDate } from "@/lib/order-confirmation";
import { Backdrop, Money, PageNote, PageWait, QUIET_BUTTON_CLASS, Row, SHEET_CLASS, ShopContact } from "@/components/company/Parts";
import { usePaymentCheck } from "@/components/company/use-payment-check";

// An invoice a shop sent to a company: read it, open the paper, pay it. The link carries a
// token that only the customer has (lib/redact-token-url.ts).
export default function CompanyInvoiceRoute() {
  const t = useT();
  const language = useLanguage();
  const { shop: shopSlug, token } = useParams<{ shop: string; token: string }>();
  const [i, setInvoice] = useState<CompanyInvoicePage | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    getCompanyInvoice(shopSlug, token).then(
      (page) => {
        if (!live) return;
        setInvoice(page);
        setError(null);
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof HttpError && err.status === 404) setMissing(true);
        else setError(err instanceof Error ? err.message : t("Couldn't load this invoice"));
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, token, reload]);
  const checking = usePaymentCheck(i !== null, () => checkCompanyInvoice(shopSlug, token), setInvoice);

  async function pay() {
    setBusy(true);
    setPayError(null);
    try {
      const { checkoutUrl } = await payCompanyInvoice(shopSlug, token);
      if (checkoutUrl) {
        window.location.href = checkoutUrl;
        return;
      }
      setReload((n) => n + 1);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : t("Couldn't start the payment"));
    }
    setBusy(false);
  }

  if (missing) return <PageNote testId="invoice-missing" title={t("Invoice not found")} text={t("This link is not valid. Please check it, or contact the shop.")} />;
  if (!i) return <PageWait error={error} onRetry={() => setReload((n) => n + 1)} />;

  const day = (ymd: string | null) => formatDeliveryDate(ymd, localeFor(language));
  const c = i.currency;
  const owed = i.kind === "invoice" || i.kind === "deposit";

  return (
    <Backdrop>
      <div className="mx-auto max-w-2xl px-4 sm:px-6">
        <article className={`${SHEET_CLASS} space-y-6`} data-testid="company-invoice">
          <header>
            <p className="text-sm font-medium text-zinc-500">{i.shop.legalName ?? i.shop.name}</p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-semibold">
              {i.title} <bdi className="whitespace-nowrap">{i.number}</bdi>
            </h1>
            <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
              <div>
                <dt className="text-zinc-500">{t("Invoice to")}</dt>
                <dd className="font-medium"><bdi>{i.company.legalName ?? i.company.name}</bdi></dd>
              </div>
              <div>
                <dt className="text-zinc-500">{t("Date")}</dt>
                <dd className="font-medium">{day(i.issuedOn)}</dd>
              </div>
              {i.dueOn && owed && (
                <div>
                  <dt className="text-zinc-500">{t("Pay before")}</dt>
                  <dd className={`font-medium ${i.late ? "text-red-600" : ""}`}>
                    {day(i.dueOn)} {i.late && t("(late)")}
                  </dd>
                </div>
              )}
              {i.poNumber && (
                <div>
                  <dt className="text-zinc-500">{t("Your PO number")}</dt>
                  <dd className="font-medium">
                    <bdi>{i.poNumber}</bdi>
                  </dd>
                </div>
              )}
              {i.ofNumber && (
                <div>
                  <dt className="text-zinc-500">{t("For invoice")}</dt>
                  <dd className="font-medium">
                    <bdi>{i.ofNumber}</bdi>
                  </dd>
                </div>
              )}
            </dl>
          </header>

          {owed && (
            <div className="rounded-lg bg-accent/5 p-4">
              {checking ? (
                <p role="status" className="text-sm">
                  {t("Checking your payment…")}
                </p>
              ) : i.open > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm">
                    {t("Still to pay:")}{" "}
                    <strong className="block text-2xl">
                      <Money amount={i.open} currency={c} />
                    </strong>
                  </p>
                  {i.card && (
                    <button type="button" onClick={() => void pay()} disabled={busy} className={`${BUTTON_PRIMARY_CLASS} h-12 w-full max-md:h-12`}>
                      {busy ? t("Redirecting…") : t("Pay by card")}
                    </button>
                  )}
                  {i.bankDetails && (
                    <div className="text-sm">
                      <p className="font-medium">{t("Pay by bank transfer")}</p>
                      <p className="mt-1 whitespace-pre-line break-words">
                        <bdi>{i.bankDetails}</bdi>
                      </p>
                      <p className="mt-1 text-zinc-600">{t("Write {number} in the transfer, so the shop can find it.", { number: i.number })}</p>
                    </div>
                  )}
                  {!i.card && !i.bankDetails && <p className="text-sm text-zinc-500">{t("The shop will tell you how to pay.")}</p>}
                  {payError && (
                    <p role="alert" className="text-sm text-red-600">
                      {payError}
                    </p>
                  )}
                </div>
              ) : (
                <p role="status" className="font-medium text-green-700">
                  {i.paid > 0 ? t("Paid. Thank you.") : t("Nothing to pay.")}
                </p>
              )}
            </div>
          )}

          <ul className="divide-y divide-stroke border-y border-stroke">
            {i.lines.map((l, n) => (
              <li key={n} className="flex justify-between gap-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">
                    {l.quantity !== null && `${l.quantity} × `}
                    <bdi>{l.name}</bdi>
                  </span>
                  {l.detail && <span dir="auto" className="block text-zinc-500">{l.detail}</span>}
                </span>
                <span className="shrink-0">
                  <Money amount={l.net} currency={c} />
                </span>
              </li>
            ))}
          </ul>

          <dl className="space-y-2 text-sm">
            <Row label={t("Total without tax")}>
              <Money amount={i.net} currency={c} />
            </Row>
            <Row label={t("Tax")}>
              <Money amount={i.tax} currency={c} />
            </Row>
            <Row strong label={t("Total")}>
              <Money amount={i.total} currency={c} />
            </Row>
            {i.paid > 0 && (
              <Row label={t("Paid")}>
                <Money minus amount={i.paid} currency={c} />
              </Row>
            )}
            {i.credited > 0 && (
              <Row label={t("Credit notes")}>
                <Money minus amount={i.credited} currency={c} />
              </Row>
            )}
          </dl>

          {i.note && <p dir="auto" className="text-sm whitespace-pre-line text-zinc-600">{i.note}</p>}
          <a href={companyInvoicePdfUrl(shopSlug, token)} target="_blank" rel="noopener noreferrer" className={`${QUIET_BUTTON_CLASS} w-full`}>
            {t("Open as PDF")}
          </a>
          <ShopContact shop={i.shop} />
        </article>
      </div>
    </Backdrop>
  );
}
