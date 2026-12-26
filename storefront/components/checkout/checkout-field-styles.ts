import type { PaymentMethod } from "@/lib/types";
import { inEnglish, msg, type Say } from "@/lib/i18n/text";

// Shared by the checkout components — same visible-input
// treatment as admin's components/ui/Input.tsx. Previously used a literal
// `dark:bg-zinc-900` pairing with no matching `dark:text-*`, from back when
// the storefront was assumed to follow OS dark mode — it no longer does
// (see globals.css's own comment on removing that override, since a
// visitor's OS preference has no business overriding a shop's own
// branding), but Tailwind's `dark:` variant still keys off
// prefers-color-scheme independently of that CSS-variable change, so the
// background kept flipping dark while inherited text stayed dark too,
// producing invisible text on an OS-dark-mode visitor. Fixed by dropping
// every `dark:` class in favor of the same static, merchant-controlled
// `--background`/`--color-accent` tokens lib/form-styles.ts's own FIELD_CLASS
// already used correctly.
export const FIELD_CLASS =
  "sf-field w-full h-10 max-md:h-11 rounded-lg border-none bg-[color-mix(in_srgb,var(--color-accent)_6%,var(--background))] px-3 text-sm outline-none transition-shadow focus:ring-[3px] focus:ring-accent/25";
export const COMPACT_FIELD_CLASS =
  "sf-field flex-1 min-w-0 h-9 max-md:h-11 rounded-lg border-none bg-[color-mix(in_srgb,var(--color-accent)_6%,var(--background))] px-3 text-sm outline-none transition-shadow focus:ring-[3px] focus:ring-accent/25";
export const TEXTAREA_CLASS =
  "sf-field w-full rounded-lg border-none bg-[color-mix(in_srgb,var(--color-accent)_6%,var(--background))] px-3 py-2 text-sm outline-none transition-shadow focus:ring-[3px] focus:ring-accent/25";
export const BUTTON_OUTLINE_CLASS =
  "border border-stroke bg-background text-foreground";

// "Pay online" when the shop's card processor is Nomod: its hosted page takes cards,
// Apple Pay and, where the merchant has switched them on, Tabby and Tamara.
export const NOMOD_CARD_LABEL = msg("Pay by card / Apple Pay / Tabby / Tamara (Nomod)");

export function paymentLabel(method: PaymentMethod, cardProcessor?: string | null, t: Say = inEnglish): string {
  return t(method === "card_online" && cardProcessor === "nomod" ? NOMOD_CARD_LABEL : PAYMENT_LABELS[method]);
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  card_online: msg("Pay online (card)"),
  cash_on_delivery: msg("Cash on delivery"),
  card_on_delivery: msg("Card on delivery"),
  cash_on_pickup: msg("Cash on pickup"),
  card_on_pickup: msg("Card on pickup"),
  paypal: "PayPal",
  tabby: "Tabby",
  tamara: "Tamara",
};
