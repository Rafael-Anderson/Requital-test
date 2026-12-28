"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Delete, ShoppingBag, Utensils } from "lucide-react";
import { getKioskMenu, HttpError, orderAtKiosk } from "@/lib/api";
import { guestKey, orderBody, type GuestLine, type GuestMenuData } from "@/lib/guest";
import { otherLanguagePath } from "@/lib/i18n/address";
import { useLanguage, useT } from "@/lib/i18n";
import { useShop } from "@/lib/shop-context";
import GuestMenu from "./GuestMenu";
import { BIG, FAINT, Message, Panel, Price, QUIET, TINT } from "./parts";

const IDLE_S = 75;
const LEAVE_S = 15;
const DONE_S = 25;
const MENU_EVERY_MS = 60_000;

/** One tablet, one guest after the other: nothing of the last one may stay. */
export default function KioskPage() {
  const t = useT();
  const language = useLanguage();
  const pathname = usePathname();
  const { shop, shopSlug, shopBasePath } = useShop();
  const token = useSearchParams().get("token") ?? "";
  const [menu, setMenu] = useState<GuestMenuData | null>(null);
  const [problem, setProblem] = useState<"gone" | "failed" | null>(null);
  const [step, setStep] = useState<"start" | "menu" | "stand" | "done">("start");
  const [takeAway, setTakeAway] = useState(false);
  const [place, setPlace] = useState("");
  const [lines, setLines] = useState<GuestLine[]>([]);
  const [key, setKey] = useState(guestKey);
  const [sending, setSending] = useState(false);
  const [says, setSays] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ number: number; total: string; currency: string; leftOut: number[] } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const touched = useRef(0);

  const load = useCallback(
    () =>
      getKioskMenu(shopSlug, token).then(
        (m) => {
          setMenu(m);
          setProblem(null);
        },
        (err) => setProblem(err instanceof HttpError && err.status === 404 ? "gone" : "failed"),
      ),
    [shopSlug, token],
  );
  // Between guests the menu is kept up to date; while somebody chooses, it holds still.
  useEffect(() => {
    if (step !== "start") return;
    void load();
    const id = setInterval(load, MENU_EVERY_MS);
    return () => clearInterval(id);
  }, [load, step]);

  const reset = useCallback(() => {
    setStep("start");
    setLines([]);
    setPlace("");
    setSays(null);
    setAnswer(null);
    setLeft(null);
    setKey(guestKey());
  }, []);
  // Nobody touches it: ask, then start again. After an order it goes back by itself.
  useEffect(() => {
    if (step === "start" || sending) return;
    touched.current = Date.now();
    const touch = () => {
      touched.current = Date.now();
      setLeft(null);
    };
    window.addEventListener("pointerdown", touch, true);
    window.addEventListener("keydown", touch, true);
    window.addEventListener("scroll", touch, true);
    const id = setInterval(() => {
      const quiet = (Date.now() - touched.current) / 1000;
      if (step === "done") {
        if (quiet > DONE_S) reset();
      } else if (quiet > IDLE_S + LEAVE_S) reset();
      else setLeft(quiet > IDLE_S ? Math.ceil(IDLE_S + LEAVE_S - quiet) : null);
    }, 500);
    return () => {
      window.removeEventListener("pointerdown", touch, true);
      window.removeEventListener("keydown", touch, true);
      window.removeEventListener("scroll", touch, true);
      clearInterval(id);
    };
  }, [step, sending, reset]);

  if (problem === "gone")
    return (
      <Message title={t("This kiosk is switched off")}>
        <p className={`text-lg ${FAINT}`}>{t("Please order at the counter.")}</p>
      </Message>
    );
  if (!menu)
    return problem ? (
      <Message title={t("The menu could not be loaded")}>
        <button type="button" onClick={() => void load()} className={BIG}>
          {t("Try again")}
        </button>
      </Message>
    ) : (
      <p className={`px-6 py-24 text-center text-lg ${FAINT}`}>{t("Loading…")}</p>
    );

  async function send() {
    setSending(true);
    setSays(null);
    try {
      setAnswer(await orderAtKiosk(shopSlug, token, { ...orderBody(key, lines, menu!.currency), takeAway: takeAway || !menu!.eatHere, ...(place && !takeAway && { place }) }));
      setStep("done");
    } catch (err) {
      if (err instanceof HttpError && err.code === "guest_menu_changed") {
        setLines([]);
        setStep("menu");
        await load();
      }
      // Refused for sure: the next try is a new order. No answer: the same one again.
      if (err instanceof HttpError) setKey(guestKey());
      setSays(err instanceof HttpError ? err.message : t("No answer. Please try again, or order at the counter."));
    } finally {
      setSending(false);
    }
  }
  const begin = (away: boolean) => {
    setTakeAway(away);
    setStep("menu");
  };
  const notice = says && (
    <p role="alert" className={`mx-4 mb-3 rounded-2xl p-4 text-lg font-semibold ${TINT}`}>
      {says}
    </p>
  );

  if (step === "start")
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-10 px-6 py-10 text-center" data-testid="kiosk-start">
        <div className="space-y-3">
          <p className="text-2xl font-bold md:text-3xl">{shop?.name}</p>
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">{t("Order here")}</h1>
        </div>
        <div className="grid w-full max-w-2xl gap-4 md:grid-cols-2">
          {menu.eatHere ? (
            <>
              <button type="button" onClick={() => begin(false)} className={`${BIG} min-h-36 flex-col !rounded-3xl !text-2xl md:min-h-52 md:!text-3xl`}>
                <Utensils className="size-12 md:size-16" strokeWidth={1.6} aria-hidden="true" />
                {t("Eat here")}
              </button>
              <button type="button" onClick={() => begin(true)} className={`${BIG} min-h-36 flex-col !rounded-3xl !text-2xl md:min-h-52 md:!text-3xl`}>
                <ShoppingBag className="size-12 md:size-16" strokeWidth={1.6} aria-hidden="true" />
                {t("Take away")}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => begin(true)} className={`${BIG} min-h-28 !rounded-3xl !text-2xl md:col-span-2 md:!text-3xl`}>
              {t("Start your order")}
            </button>
          )}
        </div>
        {shop?.arabic && (
          <div className="flex w-full max-w-md gap-3">
            {(["en", "ar"] as const).map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={language === l}
                onClick={() => language !== l && window.location.replace(otherLanguagePath(pathname, shopBasePath, l) + window.location.search)}
                className={`${QUIET} !min-h-16 !text-xl ${language === l ? "!border-2 !border-foreground" : ""}`}
              >
                {l === "ar" ? "العربية" : "English"}
              </button>
            ))}
          </div>
        )}
        <p className={`text-lg ${FAINT}`}>{t("You pay at the counter.")}</p>
      </div>
    );

  if (step === "done" && answer)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-8 px-6 py-10 text-center" data-testid="kiosk-done">
        <span className="flex size-20 items-center justify-center rounded-full bg-button text-button-foreground">
          <Check className="size-11" strokeWidth={3} aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-2xl font-bold md:text-3xl">{t("Your number")}</h1>
          <p className="text-[9rem] font-extrabold leading-none tabular-nums tracking-tight md:text-[13rem]">{answer.number}</p>
        </div>
        <div className="space-y-2 text-xl md:text-2xl">
          <p>
            {t("Please pay at the counter:")}{" "}
            <b>
              <Price amount={answer.total} currency={answer.currency} />
            </b>
          </p>
          <p className={FAINT}>{t("We start when it is paid.")}</p>
          {answer.leftOut.length > 0 && <p className="font-semibold">{t("Not on it, because it has just sold out: {items}", { items: answer.leftOut.map((i) => lines[i]?.name).filter(Boolean).join(", ") })}</p>}
        </div>
        <button type="button" onClick={reset} className={`${BIG} max-w-md`}>
          {t("Done")}
        </button>
      </div>
    );

  if (step === "stand")
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-6 py-8" data-testid="kiosk-stand">
        <div className="space-y-2 text-center">
          <h1 className="text-3xl font-bold">{t("Take a number stand")}</h1>
          <p className={`text-lg ${FAINT}`}>{t("Type its number, so we find your table.")}</p>
        </div>
        <output aria-live="polite" className="block text-center text-8xl font-extrabold leading-tight tabular-nums">
          {place || <span className="opacity-20">0</span>}
        </output>
        <div className="grid grid-cols-3 gap-2.5" dir="ltr">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].map((k) =>
            k ? (
              <button key={k} type="button" aria-label={k === "back" ? t("Delete the last number") : k} onClick={() => setPlace(k === "back" ? place.slice(0, -1) : (place + k).slice(0, 3))} className={`${QUIET} !min-h-18 !text-3xl tabular-nums`}>
                {k === "back" ? <Delete className="size-7" aria-hidden="true" /> : k}
              </button>
            ) : (
              <span key="none" />
            ),
          )}
        </div>
        {notice}
        <button type="button" disabled={sending} onClick={() => void send()} className={BIG}>
          {sending ? t("Sending…") : place ? t("Send the order") : t("Go on without a stand")}
        </button>
        <button type="button" disabled={sending} onClick={() => setStep("menu")} className={QUIET}>
          {t("Back to the menu")}
        </button>
      </div>
    );

  return (
    <>
      <GuestMenu
        menu={menu}
        kiosk
        ordering
        lines={lines}
        onLines={setLines}
        sending={sending}
        sendLabel={sending ? t("Sending…") : menu.eatHere && !takeAway ? t("Go on") : t("Send the order")}
        onSend={() => (menu.eatHere && !takeAway ? setStep("stand") : void send())}
        header={
          <>
            <header className="flex min-h-20 shrink-0 items-center gap-3 border-b border-stroke px-3 md:px-5">
              <button type="button" aria-label={t("Start again")} onClick={reset} className={`flex size-14 shrink-0 cursor-pointer items-center justify-center rounded-2xl ${TINT}`}>
                <ArrowLeft className="size-7 rtl:rotate-180" aria-hidden="true" />
              </button>
              <h1 className="min-w-0 flex-1 truncate text-xl font-bold md:text-2xl">{menu.eatHere ? (takeAway ? t("Take away") : t("Eat here")) : shop?.name}</h1>
            </header>
            {notice && <div className="pt-3">{notice}</div>}
          </>
        }
      />
      {left !== null && (
        <Panel title={t("Are you still there?")} onClose={() => setLeft(null)}>
          <div className="space-y-4 pt-1">
            <p className="text-lg">{t("Your order is cleared in {n} seconds.", { n: left })}</p>
            <button type="button" onClick={() => setLeft(null)} className={BIG}>
              {t("Go on with my order")}
            </button>
          </div>
        </Panel>
      )}
    </>
  );
}
