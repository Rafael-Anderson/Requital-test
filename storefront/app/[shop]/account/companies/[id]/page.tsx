"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { HttpError, checkMyCompany, getMyCompany, payMyInvoices, statementPdfUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { MyCompany, QuoteState } from "@/lib/company-sales";
import { BUTTON_PRIMARY_CLASS, FIELD_CLASS } from "@/lib/form-styles";
import { localeFor, msg, rich, useLanguage, useT } from "@/lib/i18n";
import { formatDeliveryDate, orderStatusLabel } from "@/lib/order-confirmation";
import { useShop } from "@/lib/shop-context";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { Money, PageNote, PageWait, QUIET_BUTTON_CLASS } from "@/components/company/Parts";
import { usePaymentCheck } from "@/components/company/use-payment-check";

const QUOTE_STATE: Record<QuoteState, string> = {
  sent: msg("Waiting for your answer"),
  seen: msg("Waiting for your answer"),
  accepted: msg("Accepted"),
  declined: msg("Declined"),
  expired: msg("Expired"),
  cancelled: msg("Cancelled"),
};
const KIND = {
  invoice: msg("Invoice"),
  deposit: msg("Deposit invoice"),
  credit: msg("Credit note"),
  proforma: msg("Pro forma"),
} as const;

// The company a signed-in shopper buys for: what is owed, quotes, orders, invoices and
// the statement. The shop links people to a company; somebody else gets a 404.
export default function MyCompanyPage() {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { shopSlug, shopBasePath } = useShop();
  const { customer, loading } = useAuth();
  const [company, setCompany] = useState<MyCompany | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!loading && !customer) router.replace(`${shopBasePath}/account/login`);
  }, [loading, customer, shopBasePath, router]);

  useEffect(() => {
    if (!customer) return;
    getMyCompany(shopSlug, Number(id)).then(setCompany, (err: unknown) => {
      if (err instanceof HttpError && err.status === 404) setMissing(true);
      else setError(err instanceof Error ? err.message : t("Couldn't load this page"));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, id, customer, reload]);
  const checking = usePaymentCheck(company !== null, () => checkMyCompany(shopSlug, Number(id)), setCompany);

  if (missing) return <PageNote title={t("Company not found")} text={t("Ask the shop to link your account to your company.")} />;
  if (!company) return <PageWait error={error} onRetry={() => (setError(null), setReload((n) => n + 1))} />;

  const day = (ymd: string | null) => formatDeliveryDate(ymd, localeFor(language));
  const waiting = company.quotes.filter((q) => q.state === "sent" || q.state === "seen");
  const older = company.quotes.filter((q) => !waiting.includes(q));

  return (
    <StorefrontPageShell variant="medium" className="space-y-8">
      <div>
        <Link href={`${shopBasePath}/account`} className="tap mb-3 inline-block text-sm text-zinc-500 hover:text-accent-text">
          {t("← Back to account")}
        </Link>
        <h1 className="text-2xl font-semibold"><bdi>{company.name}</bdi></h1>
      </div>

      {checking && (
        <p role="status" className="text-sm text-zinc-500">
          {t("Checking your payment…")}
        </p>
      )}

      {company.seesMoney && <Owed company={company} shopSlug={shopSlug} shopBasePath={shopBasePath} onPaid={() => setReload((n) => n + 1)} day={day} />}

      <List title={t("Quotes")} empty={t("The shop has not sent you a quote yet.")} count={company.quotes.length}>
        {[...waiting, ...older].map((q) => (
          <Item key={q.token} href={`${shopBasePath}/quote/${q.token}`} title={q.title ?? t("Quote {number}", { number: q.number })} detail={`${t(QUOTE_STATE[q.state])}${waiting.includes(q) ? `, ${t("valid until {date}", { date: day(q.validUntil) ?? "" })}` : ""}`}>
            <Money amount={q.total} currency={q.currency} />
          </Item>
        ))}
      </List>

      <List title={t("Orders")} empty={t("No orders yet.")} count={company.orders.length}>
        {company.orders.map((o) => (
          <Item
            key={o.trackingToken}
            href={`${shopBasePath}/orders/${o.trackingToken}`}
            title={t("Order #{shopOrderNumber}", { shopOrderNumber: o.number })}
            detail={[orderStatusLabel(o.status, null, t), day(o.day), o.poNumber && t("PO {number}", { number: o.poNumber })].filter(Boolean).join(", ")}
          >
            <Money amount={o.total} currency={o.currency} />
          </Item>
        ))}
      </List>

      {company.seesMoney && (
        <>
          <List title={t("Invoices")} empty={t("No invoices yet.")} count={company.invoices.length}>
            {company.invoices.map((i) => (
              <Item key={i.id} href={`${shopBasePath}/company-invoice/${i.token}`} title={`${t(KIND[i.kind])} ${i.number}`} detail={`${day(i.issuedOn)}${i.kind === "invoice" || i.kind === "deposit" ? `, ${i.open > 0 ? t("not fully paid") : t("settled")}` : ""}`}>
                <Money amount={i.total} currency={i.currency} />
              </Item>
            ))}
          </List>
          <Statement company={company} shopSlug={shopSlug} />
        </>
      )}
    </StorefrontPageShell>
  );
}

function Owed({ company, shopSlug, shopBasePath, onPaid, day }: { company: MyCompany; shopSlug: string; shopBasePath: string; onPaid: () => void; day: (ymd: string | null) => string | null }) {
  const t = useT();
  const open = company.invoices.filter((i) => i.open > 0 && (i.kind === "invoice" || i.kind === "deposit"));
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = open.filter((i) => chosen.includes(i.id));
  // Only the shop's own currency can be paid by card here, and never two currencies at once.
  const canPay = (currency: string) => company.card && currency === company.currency;

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const { checkoutUrl } = await payMyInvoices(shopSlug, company.id, picked.map((i) => i.id));
      if (checkoutUrl) {
        window.location.assign(checkoutUrl);
        return;
      }
      setChosen([]);
      onPaid();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't start the payment"));
    }
    setBusy(false);
  }

  return (
    <section className="rounded-2xl bg-accent/5 p-5">
      <h2 className="font-semibold">{t("To pay")}</h2>
      {company.owed.length === 0 ? (
        <p className="mt-1 text-sm text-zinc-600">{t("Nothing to pay.")}</p>
      ) : (
        <>
          <p className="mt-1 text-2xl font-semibold">
            {company.owed.map((o) => (
              <span key={o.currency} className="block">
                <Money amount={o.amount} currency={o.currency} />
              </span>
            ))}
          </p>
          <ul className="mt-4 divide-y divide-stroke">
            {open.map((i) => {
              const late = i.dueOn !== null && i.dueOn < company.today;
              const due = i.dueOn ? (late ? t("late since {date}", { date: day(i.dueOn) ?? "" }) : t("pay before {date}", { date: day(i.dueOn) ?? "" })) : null;
              return (
                <li key={i.id} className="flex items-center gap-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 text-sm">
                    {canPay(i.currency) && (
                      <input
                        type="checkbox"
                        checked={chosen.includes(i.id)}
                        onChange={(e) => setChosen((now) => (e.target.checked ? [...now, i.id] : now.filter((x) => x !== i.id)))}
                        className="size-5 shrink-0 accent-accent"
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        <bdi>{i.number}</bdi>
                      </span>
                      {due && <span className={late ? "text-red-600" : "text-zinc-600"}>{due}</span>}
                    </span>
                    <span className="shrink-0 font-medium">
                      <Money amount={i.open} currency={i.currency} />
                    </span>
                  </label>
                  <Link href={`${shopBasePath}/company-invoice/${i.token}`} className="tap shrink-0 text-sm font-medium text-accent-text hover:underline">
                    {t("Open")}
                  </Link>
                </li>
              );
            })}
          </ul>
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {error}
            </p>
          )}
          {open.some((i) => canPay(i.currency)) && (
            <button type="button" disabled={busy || !picked.length} onClick={() => void pay()} className={`${BUTTON_PRIMARY_CLASS} mt-3 h-12 w-full max-md:h-12`}>
              {picked.length
                ? rich(t("Pay {amount} by card"), {
                    amount: <Money amount={picked.reduce((n, i) => n + Math.round(i.open * 1000), 0) / 1000} currency={company.currency} />,
                  })
                : t("Choose the invoices to pay")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function List({ title, empty, count, children }: { title: string; empty: string; count: number; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      {count === 0 ? <p className="text-sm text-zinc-500">{empty}</p> : <ul className="divide-y divide-stroke border-y border-stroke">{children}</ul>}
    </section>
  );
}

function Item({ href, title, detail, children }: { href: string; title: string; detail: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center justify-between gap-4 py-3 hover:text-accent-text">
        <span className="min-w-0">
          <span className="block font-medium"><bdi>{title}</bdi></span>
          <span className="block text-sm text-zinc-500">{detail}</span>
        </span>
        <span className="shrink-0 font-medium">{children}</span>
      </Link>
    </li>
  );
}

function Statement({ company, shopSlug }: { company: MyCompany; shopSlug: string }) {
  const t = useT();
  const [from, setFrom] = useState(`${company.today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(company.today);
  const right = from && to && from <= to;
  return (
    <section>
      <h2 className="text-lg font-semibold">{t("Statement")}</h2>
      <p className="mb-3 text-sm text-zinc-500">{t("Every invoice and payment between two days, as a PDF.")}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="min-w-0 text-sm font-medium">
          <span className="mb-1 block">{t("From")}</span>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={FIELD_CLASS} />
        </label>
        <label className="min-w-0 text-sm font-medium">
          <span className="mb-1 block">{t("To")}</span>
          <input type="date" value={to} min={from} max={company.today} onChange={(e) => setTo(e.target.value)} className={FIELD_CLASS} />
        </label>
        <a href={right ? statementPdfUrl(shopSlug, company.id, from, to) : undefined} aria-disabled={!right} target="_blank" rel="noopener noreferrer" className={`${QUIET_BUTTON_CLASS} max-sm:col-span-2 ${right ? "" : "opacity-50"}`}>
          {t("Open statement")}
        </a>
      </div>
    </section>
  );
}
