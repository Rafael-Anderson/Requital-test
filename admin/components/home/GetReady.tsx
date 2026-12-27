"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronDown, ExternalLink } from "lucide-react";
import { getReadyList, getShopBasics, hideReadyList, resendVerification, storefrontUrlFor, updateShop } from "@/lib/api";
import { CARD, SOFT, TITLE } from "@/components/phone/look";
import Skeleton from "@/components/ui/Skeleton";
import Spinner from "@/components/ui/Spinner";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/lib/auth-context";
import { confirmDialog } from "@/lib/dialogs";
import type { ReadyList, ReadyStep, ReadyStepKey } from "@/lib/types";

const BUTTON =
  "inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-accent px-5 text-base font-bold text-white transition-[background-color,transform] active:scale-[0.985] hover:bg-accent-hover disabled:cursor-default disabled:opacity-50 md:min-h-10 md:rounded-[10px] md:px-4 md:text-sm max-md:w-full";

const TITLES: Record<ReadyStepKey, string> = {
  products: "Add your products",
  delivery: "Set up your delivery",
  payment: "Choose how customers pay",
  look: "Choose how your shop looks",
  policies: "Write your shop policies",
  email: "Confirm your email address",
  open: "Open your shop",
  order: "Place a test order",
};

function noteFor(step: ReadyStep): string {
  const n = step.count ?? 0;
  switch (step.key) {
    case "products":
      return n > 0 ? `${n} added. Five or more makes a shop look full.` : "A name, a photo and a price are enough to start.";
    case "delivery":
      return step.done ? "Your areas, fees and times are set." : "Where you deliver, what it costs and when. Customers can also collect.";
    case "payment":
      return "Cash on delivery is on from the start. Connect a card provider when you have an account with one.";
    case "look":
      return step.done ? "Your look is live. Change it whenever you like." : "Pick a ready-made look and publish it. You can change it later.";
    case "policies":
      return step.done
        ? "Terms, privacy and refunds are written."
        : `Terms, privacy and refunds. ${n} of 3 written. We can start each one for you.`;
    case "email":
      return step.done ? "Your address is confirmed." : "Open the email we sent you and press the button in it. You cannot open your shop before that.";
    case "open":
      return step.done ? "Your shop is open to customers." : "Puts your shop online, so anyone with the address can order.";
    case "order":
      return "Order something from your own shop as a customer would. Choose cash, then cancel the order under Orders.";
  }
}

// Home for a shop that has not opened yet: what is left, in the order to do it. Every tick
// comes from the server, which reads the shop itself; the only thing to press is the next step.
export default function GetReady({ onOver, onOpened }: { onOver: () => void; onOpened: () => void }) {
  const toast = useToast();
  const { user } = useAuth();
  const [list, setList] = useState<ReadyList | null>(null);
  const [shopUrl, setShopUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<ReadyStepKey | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    getReadyList()
      .then((answer) => {
        setList(answer);
        setFailed(false);
        if (!answer.active) onOver();
      })
      .catch(() => setFailed(true));
  }, [onOver]);

  useEffect(() => {
    load();
    getShopBasics()
      .then((s) => setShopUrl(storefrontUrlFor(s)))
      .catch(() => {});
    // Back from the shop or the inbox in another tab: the ticks may have changed.
    const again = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);

  async function run(action: () => Promise<unknown>, said: string) {
    setBusy(true);
    try {
      await action();
      toast(said);
      setPicked(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "That did not work. Try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function hide() {
    if (!(await confirmDialog({ title: "Hide this list?", message: "It will not come back. Everything on it can also be found under Products, Theme and Settings.", confirmLabel: "Hide the list" }))) return;
    await run(hideReadyList, "List hidden");
    onOver();
  }

  if (!list) {
    return failed ? (
      <div className={CARD}>
        <LoadFailed what="your list" onRetry={load} />
      </div>
    ) : (
      <div role="status" aria-label="Loading your list">
        <Skeleton className="h-[520px] w-full rounded-[18px]" />
      </div>
    );
  }
  if (!list.active) return null;

  const { steps } = list;
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done)?.key ?? null;
  const open = picked ?? next;
  const is = (key: ReadyStepKey) => !!steps.find((s) => s.key === key)?.done;

  function action(step: ReadyStep): ReactNode {
    const go = (href: string, label: string) => (
      <Link href={href} className={BUTTON}>
        {label}
      </Link>
    );
    switch (step.key) {
      case "products":
        return go("/products/new", step.done ? "Add another product" : "Add a product");
      case "delivery":
        return go("/get-ready/delivery", step.done ? "Change delivery" : "Set up delivery");
      case "payment":
        return go("/integrations/payments", "See card providers");
      case "look":
        return go("/theme", step.done ? "Change the look" : "Choose a look");
      case "policies":
        return go("/settings/business/policy-pages", step.done ? "Read them again" : "Write policies");
      case "email":
        return step.done ? null : (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(resendVerification, "Email sent. Check your inbox and your spam folder.")}>
            {busy && <Spinner size="sm" />}
            Send the email again
          </button>
        );
      case "open": {
        if (step.done) return shopUrl && <ShopLink url={shopUrl} label="See your shop" />;
        const first = (["products", "delivery", "email"] as const).filter((key) => !is(key));
        return (
          <>
            {first.length > 0 && <p className={`mb-3 text-sm ${SOFT}`}>First: {first.map((key) => TITLES[key].toLowerCase()).join(", ")}.</p>}
            <button type="button" className={BUTTON} disabled={busy || first.length > 0} onClick={() => void run(() => updateShop({ published: true }).then(onOpened), "Your shop is open")}>
              {busy && <Spinner size="sm" />}
              Open my shop
            </button>
          </>
        );
      }
      case "order":
        return is("open") && shopUrl ? <ShopLink url={shopUrl} label="Go to my shop" /> : <p className={`text-sm ${SOFT}`}>Open your shop first.</p>;
    }
  }

  return (
    <section aria-label="Get ready to open" className={`${CARD} overflow-hidden`}>
      <div className="px-4 pb-4 pt-4 md:px-6 md:pt-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={`text-lg font-extrabold tracking-[-0.01em] ${TITLE}`}>{next ? "Get ready to open" : "You are ready"}</h2>
          <span className={`shrink-0 text-sm font-semibold tabular-nums ${SOFT}`}>
            {done} of {steps.length} done
          </span>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-border-light dark:bg-white/10" aria-hidden="true">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
        {!next && (
          <div className="mt-4">
            <p className={`mb-3 text-[15px] ${SOFT}`}>Everything is set{user?.name ? `, ${user.name.trim().split(/\s+/)[0]}` : ""}. Share your address and wait for the first order. This list goes away the next time you open Home.</p>
            {shopUrl && <ShopLink url={shopUrl} label={shopUrl.replace(/^https?:\/\//, "")} />}
          </div>
        )}
      </div>
      <ol>
        {steps.map((step) => {
          const isOpen = open === step.key;
          return (
            <li key={step.key} className="border-t border-border-light dark:border-white/10">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setPicked(isOpen ? null : step.key)}
                className="flex min-h-[60px] w-full cursor-pointer items-center gap-3.5 px-4 py-2.5 text-start md:min-h-[54px] md:px-6"
              >
                <span
                  aria-hidden="true"
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full ${step.done ? "bg-accent text-white" : "border-2 border-border dark:border-white/25"}`}
                >
                  {step.done && <Check className="size-4" strokeWidth={3} />}
                </span>
                <span className={`min-w-0 flex-1 text-base md:text-[15px] ${step.done ? `font-medium ${SOFT}` : `font-bold ${TITLE}`}`}>
                  {TITLES[step.key]}
                  <span className="sr-only">{step.done ? ", done" : ", not done yet"}</span>
                </span>
                <ChevronDown className={`size-5 shrink-0 text-text-faint transition-transform motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>
              {isOpen && (
                <div className="px-4 pb-5 md:ps-[66px] md:pe-6">
                  <p className={`mb-3 max-w-xl text-[15px] leading-snug ${SOFT}`}>{noteFor(step)}</p>
                  {action(step)}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {next && (
        <div className="border-t border-border-light px-4 py-1 dark:border-white/10 md:px-6">
          <button type="button" onClick={() => void hide()} disabled={busy} className={`min-h-11 cursor-pointer text-sm font-semibold underline decoration-transparent hover:decoration-current ${SOFT}`}>
            Hide this list
          </button>
        </div>
      )}
    </section>
  );
}

function ShopLink({ url, label }: { url: string; label: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={BUTTON}>
      <span className="min-w-0 truncate">{label}</span>
      <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
    </a>
  );
}
