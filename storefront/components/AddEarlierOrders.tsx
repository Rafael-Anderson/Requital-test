"use client";

import { useState } from "react";
import { addOrderByCode, requestOrdersLink } from "@/lib/api";
import { useShop } from "@/lib/shop-context";
import { BUTTON_OUTLINE_CLASS, FIELD_CLASS } from "@/lib/form-styles";
import { useT } from "@/lib/i18n";

// People copy the whole link from the confirmation as often as the code in it.
const codeIn = (text: string) => /[0-9A-F]{32}/i.exec(text)?.[0] ?? text.trim();

// Orders placed before the account existed. Nothing is listed or counted here: the
// person proves an order is theirs, then it shows up in the history above.
export default function AddEarlierOrders({ onAdded }: { onAdded: () => void }) {
  const t = useT();
  const { shopSlug } = useShop();
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<"code" | "email" | null>(null);
  const [message, setMessage] = useState<{ form: "code" | "email"; ok: boolean; text: string } | null>(null);

  async function run(form: "code" | "email", action: () => Promise<string>) {
    setBusy(form);
    setMessage(null);
    try {
      setMessage({ form, ok: true, text: await action() });
    } catch (err) {
      setMessage({ form, ok: false, text: err instanceof Error ? err.message : t("Something went wrong. Please try again.") });
    } finally {
      setBusy(null);
    }
  }

  const note = (form: "code" | "email") =>
    message?.form === form && (
      <p role={message.ok ? "status" : "alert"} className={`mt-2 text-sm ${message.ok ? "text-accent-text" : "text-red-600"}`}>
        {message.text}
      </p>
    );

  return (
    <details className="mt-6 rounded-lg border border-black/10 p-4">
      <summary className="tap cursor-pointer font-medium">{t("Add an earlier order")}</summary>
      <p className="mt-2 text-sm text-zinc-500">
        {t("Ordered before you had an account? To protect your privacy, we add an order only when you show it is yours.")}
      </p>

      <form
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run("code", async () => {
            const { added } = await addOrderByCode(shopSlug, codeIn(code));
            setCode("");
            if (added > 0) onAdded();
            return added > 0 ? t("Added to your orders.") : t("This order is already in your account.");
          });
        }}
      >
        <label htmlFor="earlier-code" className="mb-1 block text-sm font-medium">
          {t("With the tracking code")}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="earlier-code"
            required
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className={`min-w-0 flex-1 basis-48 ${FIELD_CLASS}`}
          />
          <button type="submit" disabled={busy !== null} className={`px-4 ${BUTTON_OUTLINE_CLASS}`}>
            {busy === "code" ? t("Please wait…") : t("Add order")}
          </button>
        </div>
        <p className="mt-1 text-xs text-zinc-500 max-md:text-sm">{t("It is in your order confirmation. The order must have the same phone number as your account.")}</p>
        {note("code")}
      </form>

      <form
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run("email", async () => {
            await requestOrdersLink(shopSlug, email);
            return t("If orders were placed with this email, a link is on its way. Open it on this device.");
          });
        }}
      >
        <label htmlFor="earlier-email" className="mb-1 block text-sm font-medium">
          {t("With the email on the order")}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="earlier-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`min-w-0 flex-1 basis-48 ${FIELD_CLASS}`}
          />
          <button type="submit" disabled={busy !== null} className={`px-4 ${BUTTON_OUTLINE_CLASS}`}>
            {busy === "email" ? t("Please wait…") : t("Send me a link")}
          </button>
        </div>
        {note("email")}
      </form>
    </details>
  );
}
