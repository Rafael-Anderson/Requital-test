"use client";

import StoreImage from "@/components/StoreImage";
import type { QuoteBill, QuoteLine, QuotePage } from "@/lib/company-sales";
import { comma, localeFor, slotText, useLanguage, useT } from "@/lib/i18n";
import { formatDeliveryDate } from "@/lib/order-confirmation";
import { Money, Row, SHEET_CLASS } from "./Parts";

export function QuoteTotals({ bill, currency, taxInclusive, waiting, signed }: { bill: QuoteBill; currency: string; taxInclusive: boolean; waiting: boolean; signed: boolean }) {
  const t = useT();
  return (
    <dl aria-live="polite" className={`space-y-2 text-sm transition-opacity ${waiting ? "opacity-50" : ""}`}>
      <Row label={t("Subtotal")}>
        <Money amount={bill.subtotal} currency={currency} />
      </Row>
      {bill.discount > 0 && (
        <Row label={t("Discount")}>
          <Money minus amount={bill.discount} currency={currency} />
        </Row>
      )}
      {bill.deliveryFee > 0 && (
        <Row label={t("Delivery")}>
          <Money amount={bill.deliveryFee} currency={currency} />
        </Row>
      )}
      {bill.tax > 0 && (
        <Row label={taxInclusive ? t("Includes tax") : t("Tax")}>
          <Money amount={bill.tax} currency={currency} />
        </Row>
      )}
      <Row strong label={t("Total")}>
        <Money amount={bill.total} currency={currency} />
      </Row>
      {!signed && bill.deposit > 0 && (
        <Row label={t("Deposit after you accept")}>
          <Money amount={bill.deposit} currency={currency} />
        </Row>
      )}
    </dl>
  );
}

// The quote as the shop wrote it: sections, items, notes, and the extras the customer
// may add. `extras` is null once there is nothing left to choose.
export function QuoteSheet({ page, bill, waiting, extras, onExtra }: { page: QuotePage; bill: QuoteBill; waiting: boolean; extras: string[] | null; onExtra: (id: string, on: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const { quote, accepted } = page;
  const { delivery: d, currency } = quote;
  const day = (ymd: string | null) => formatDeliveryDate(ymd, localeFor(language));
  const chosen = accepted?.extras ?? [];
  // After the yes, only what was agreed is left on the page.
  const lines = quote.lines.filter((l) => !accepted || !l.optional || chosen.includes(l.id));
  const place = [d.address, d.area, d.region].filter(Boolean).join(comma(language));

  return (
    <article className={`${SHEET_CLASS} space-y-6`}>
      <header>
        <p className="text-sm font-medium text-zinc-500">{page.shop.name}</p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-semibold text-balance"><bdi>{quote.title ?? t("Quote {number}", { number: quote.number })}</bdi></h1>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <Fact label={t("Prepared for")}>
            <bdi>{quote.company.legalName ?? quote.company.name}</bdi>
            {quote.person && <span className="block text-zinc-500"><bdi>{quote.person}</bdi></span>}
          </Fact>
          <Fact label={t("Quote number")}>
            <bdi>{quote.number}</bdi>
            {page.version > 1 && <span className="text-zinc-500"> {t("version {version}", { version: accepted?.version ?? page.version })}</span>}
          </Fact>
          <Fact label={t("Valid until")}>{day(quote.validUntil)}</Fact>
          {quote.poNumber && (
            <Fact label={t("Your PO number")}>
              <bdi>{quote.poNumber}</bdi>
            </Fact>
          )}
        </dl>
      </header>

      {quote.intro && <p dir="auto" className="whitespace-pre-line leading-relaxed">{quote.intro}</p>}

      {quote.photos.length > 0 && (
        <ul className={`grid gap-2 ${quote.photos.length === 1 ? "" : "grid-cols-2"}`}>
          {quote.photos.map((src, i) => (
            <li key={i} className={quote.photos.length % 2 && quote.photos.length > 1 && i === 0 ? "col-span-2" : ""}>
              <StoreImage
                src={src}
                alt={t("Photo {n} of this quote", { n: i + 1 })}
                sizes="(min-width: 1024px) 40rem, 100vw"
                maxWidth={800}
                className={`w-full rounded-lg object-cover ${quote.photos.length % 2 && i === 0 ? "aspect-[2/1]" : "aspect-[4/3]"}`}
              />
            </li>
          ))}
        </ul>
      )}

      <ul className="divide-y divide-stroke border-y border-stroke">
        {lines.map((l) =>
          l.kind === "section" ? (
            <li key={l.id} className="pb-2 pt-5">
              <h2 className="text-lg font-semibold"><bdi>{l.text}</bdi></h2>
            </li>
          ) : l.kind === "note" ? (
            <li key={l.id} dir="auto" className="py-3 text-sm whitespace-pre-line text-zinc-600">
              {l.text}
            </li>
          ) : (
            <Item key={l.id} line={l} currency={currency} choice={l.optional && extras ? { on: extras.includes(l.id), set: (on) => onExtra(l.id, on) } : null} />
          ),
        )}
      </ul>

      <div className="lg:hidden">
        <QuoteTotals bill={bill} currency={currency} taxInclusive={quote.taxInclusive} waiting={waiting} signed={accepted !== null} />
      </div>

      {(place || d.day || d.type === "pickup") && (
        <section>
          <h2 className="font-semibold">{d.type === "pickup" ? t("Pickup") : t("Delivery")}</h2>
          <p className="mt-1 text-sm text-zinc-600">
            {[d.type === "delivery" ? place : null, day(d.day), d.slot && slotText(d.slot, language)].filter(Boolean).join(comma(language)) || t("To be agreed with the shop")}
          </p>
        </section>
      )}

      {quote.terms && (
        <section>
          <h2 className="font-semibold">{t("Terms")}</h2>
          <p dir="auto" className="mt-1 text-sm leading-relaxed whitespace-pre-line text-zinc-600">{quote.terms}</p>
        </section>
      )}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function Item({ line: l, currency, choice }: { line: QuoteLine; currency: string; choice: { on: boolean; set: (on: boolean) => void } | null }) {
  const t = useT();
  const body = (
    <>
      {l.photo && <StoreImage src={l.photo} alt="" sizes="64px" maxWidth={128} className="size-16 shrink-0 rounded-lg object-cover" />}
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          <bdi>{l.name}</bdi>
          {l.variantLabel && <bdi className="font-normal text-zinc-500"> {l.variantLabel}</bdi>}
        </span>
        <span className="mt-0.5 block text-sm text-zinc-500">
          {l.quantity} × <Money amount={l.price} currency={currency} />
          {l.fullPrice !== null && (
            <>
              {" "}
              <s>
                <Money amount={l.fullPrice} currency={currency} />
              </s>{" "}
              <span className="whitespace-nowrap">{t("{percent}% off", { percent: l.discountPercent ?? 0 })}</span>
            </>
          )}
        </span>
        {l.text && <span dir="auto" className="mt-1 block text-sm whitespace-pre-line text-zinc-600">{l.text}</span>}
        {choice && <span className={`mt-1 block text-sm font-medium ${choice.on ? "text-accent-text" : "text-zinc-500"}`}>{choice.on ? t("Added to the total") : t("Optional, not in the total")}</span>}
      </span>
      <span className="shrink-0 font-medium">
        <Money amount={l.amount} currency={currency} />
      </span>
    </>
  );
  if (!choice) return <li className="flex items-start gap-3 py-4">{body}</li>;
  return (
    <li>
      <label className={`-mx-2 my-1 flex cursor-pointer items-start gap-3 rounded-lg px-2 py-3 ${choice.on ? "bg-accent/5" : ""}`}>
        <input type="checkbox" checked={choice.on} onChange={(e) => choice.set(e.target.checked)} className="mt-1 size-5 shrink-0 accent-accent" />
        {body}
      </label>
    </li>
  );
}
