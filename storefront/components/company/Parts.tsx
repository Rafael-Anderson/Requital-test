"use client";

import type { ReactNode } from "react";
import CurrencySymbol from "@/components/CurrencySymbol";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { formatPriceAmount } from "@/lib/currency";
import { AUTH_CARD_CLASS, AUTH_HEADING_CLASS, BUTTON_OUTLINE_CLASS } from "@/lib/form-styles";
import { useT } from "@/lib/i18n";

// What the pages for companies share: the sheet a quote or an invoice lies on, its money
// and its rows.

export const SHEET_CLASS = "rounded-2xl bg-background p-5 sm:p-10 shadow-[0_2px_6px_rgba(0,0,0,0.04),0_16px_40px_-12px_rgba(0,0,0,0.14)]";
export const QUIET_BUTTON_CLASS = `inline-flex items-center justify-center h-10 max-md:h-11 px-4 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50 ${BUTTON_OUTLINE_CLASS}`;

export function Money({ amount, currency, minus }: { amount: number; currency: string; minus?: boolean }) {
  return (
    <span className="whitespace-nowrap">
      {minus ? <bdi dir="ltr">-{formatPriceAmount(amount, currency)}</bdi> : formatPriceAmount(amount, currency)} <CurrencySymbol code={currency} />
    </span>
  );
}

export function Row({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "border-t border-stroke pt-2 text-lg font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-zinc-500"}>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Backdrop({ children }: { children: ReactNode }) {
  return (
    <div className="w-full py-6 sm:py-12" style={{ background: "color-mix(in srgb, var(--color-accent) 4%, var(--background))" }}>
      {children}
    </div>
  );
}

export function PageNote({ title, text, testId }: { title: string; text: string; testId?: string }) {
  return (
    <StorefrontPageShell variant="narrow">
      <div className={AUTH_CARD_CLASS} data-testid={testId}>
        <h1 className={`${AUTH_HEADING_CLASS} mb-2`}>{title}</h1>
        <p className="text-sm text-zinc-500">{text}</p>
      </div>
    </StorefrontPageShell>
  );
}

export function PageWait({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const t = useT();
  return (
    <StorefrontPageShell variant="narrow">
      <div className={AUTH_CARD_CLASS}>
        {error ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-red-600">{error}</p>
            <button type="button" onClick={onRetry} className={QUIET_BUTTON_CLASS}>
              {t("Try again")}
            </button>
          </div>
        ) : (
          <p className="text-sm text-zinc-500">{t("Loading…")}</p>
        )}
      </div>
    </StorefrontPageShell>
  );
}

// Who sent it and how to reach them, at the foot of the sheet.
export function ShopContact({ shop }: { shop: { name: string; phone: string | null; email: string | null } }) {
  const t = useT();
  if (!shop.phone && !shop.email) return null;
  return (
    <p className="text-sm text-zinc-500">
      {t("Questions? Contact {name}:", { name: shop.name })}{" "}
      {shop.phone && (
        <a href={`tel:${shop.phone.replace(/\s/g, "")}`} className="tap inline-block text-accent-text hover:underline">
          <bdi dir="ltr">{shop.phone}</bdi>
        </a>
      )}
      {shop.phone && shop.email && " "}
      {shop.email && (
        <a href={`mailto:${shop.email}`} className="tap inline-block break-all text-accent-text hover:underline ms-2">
          <bdi>{shop.email}</bdi>
        </a>
      )}
    </p>
  );
}
