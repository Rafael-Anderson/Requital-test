"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ConciergeBell, ReceiptText } from "lucide-react";
import LanguageSwitch from "@/components/LanguageSwitch";
import { callToTable, getTableMenu, getTableOrders, HttpError, orderAtTable } from "@/lib/api";
import { guestKey, orderBody, totalOf, type GuestLine, type GuestMenuData, type GuestState } from "@/lib/guest";
import { useT } from "@/lib/i18n";
import { useShop } from "@/lib/shop-context";
import GuestMenu from "./GuestMenu";
import { BIG, FAINT, Message, Panel, Price, QUIET, TINT } from "./parts";

// What this phone sent, in the words and prices it saw. Kept on the phone only: whoever
// sits here next has their own.
interface Sent {
  key: string;
  at: number;
  total: number;
  lines: { name: string; about: string[]; quantity: number }[];
  state: GuestState;
}
const KEEP_MS = 12 * 3600_000;
const EVERY_MS = 8_000;
const fresh = <T,>(list: T[], at: (x: T) => number) => list.filter((x) => Date.now() - at(x) < KEEP_MS);

function read(store: string): { sent: Sent[]; lines: GuestLine[]; pending: string | null } {
  try {
    const all = JSON.parse(localStorage.getItem(store) ?? "null");
    if (all) return { sent: fresh(all.sent as Sent[], (s) => s.at), lines: Date.now() - all.at < KEEP_MS ? all.lines : [], pending: all.pending ?? null };
  } catch {
    // A private window: it works, but forgets.
  }
  return { sent: [], lines: [], pending: null };
}

export default function TablePage() {
  const t = useT();
  const { shop, shopSlug } = useShop();
  const token = useSearchParams().get("token") ?? "";
  const store = `requital-table:${shopSlug}:${token.slice(0, 8)}`;
  const [menu, setMenu] = useState<GuestMenuData | null>(null);
  const [problem, setProblem] = useState<"gone" | "failed" | null>(null);
  const [saved] = useState(() => read(store));
  const [lines, setLines] = useState<GuestLine[]>(saved.lines);
  const [sent, setSent] = useState<Sent[]>(saved.sent);
  // The key of an order nobody has confirmed yet: sent again, it stays one order.
  const [pending, setPending] = useState<string | null>(saved.pending);
  const [sending, setSending] = useState(false);
  const [says, setSays] = useState<string | null>(null);
  const [open, setOpen] = useState<"orders" | "call" | null>(null);
  const [turn, setTurn] = useState(0);

  const load = useCallback(
    () =>
      getTableMenu(shopSlug, token).then(
        (m) => {
          setMenu(m);
          setProblem(null);
        },
        (err) => setProblem(err instanceof HttpError && err.status === 404 ? "gone" : "failed"),
      ),
    [shopSlug, token],
  );
  useEffect(() => {
    void load();
  }, [load, turn]);
  useEffect(() => {
    try {
      localStorage.setItem(store, JSON.stringify({ at: Date.now(), lines, sent, pending }));
    } catch {
      // As above.
    }
  }, [store, lines, sent, pending]);

  const waiting = sent.filter((s) => s.state.status === "waiting").map((s) => s.key).join(",");
  useEffect(() => {
    if (!waiting) return;
    const ask = () =>
      document.visibilityState === "visible" &&
      getTableOrders(shopSlug, token, waiting.split(",")).then(
        (now) => setSent((all) => all.map((s) => ({ ...s, state: now.find((n) => n.key === s.key) ?? s.state }))),
        () => {},
      );
    void ask();
    const id = setInterval(ask, EVERY_MS);
    return () => clearInterval(id);
  }, [waiting, shopSlug, token]);

  if (problem === "gone")
    return (
      <Message title={t("This code does not work any more")}>
        <p className={`text-lg ${FAINT}`}>{t("Please ask the staff for the menu.")}</p>
      </Message>
    );
  if (problem && !menu)
    return (
      <Message title={t("The menu could not be loaded")}>
        <button type="button" onClick={() => setTurn((n) => n + 1)} className={BIG}>
          {t("Try again")}
        </button>
      </Message>
    );
  if (!menu) return <p className={`px-6 py-24 text-center text-lg ${FAINT}`}>{t("Loading…")}</p>;

  async function send() {
    const key = pending ?? guestKey();
    setPending(key);
    setSending(true);
    setSays(null);
    try {
      const state = await orderAtTable(shopSlug, token, orderBody(key, lines, menu!.currency));
      setSent((all) => [...all, { key, at: Date.now(), total: totalOf(lines, menu!.currency), lines: lines.map(({ name, about, quantity }) => ({ name, about, quantity })), state }]);
      setLines([]);
      setPending(null);
      setOpen("orders");
    } catch (err) {
      const changed = err instanceof HttpError && err.code === "guest_menu_changed";
      if (changed) {
        // Prices or dishes moved on: start this order again from the menu of now.
        setLines([]);
        await load();
      }
      // An answer means it was not taken; no answer means nobody knows, so the key stays.
      if (err instanceof HttpError) setPending(null);
      setSays(err instanceof HttpError ? err.message : t("No answer. Check the internet on your phone and try again."));
    } finally {
      setSending(false);
    }
  }
  async function call(kind: "bill" | "help") {
    setSending(true);
    setSays(null);
    try {
      const state = await callToTable(shopSlug, token, guestKey(), kind);
      setSent((all) => (all.some((s) => s.key === state.key) ? all : [...all, { key: state.key, at: Date.now(), total: 0, lines: [], state }]));
      setOpen(null);
      setSays(kind === "bill" ? t("The staff will bring the bill.") : t("Somebody is coming."));
    } catch (err) {
      setOpen(null);
      setSays(err instanceof HttpError ? err.message : t("No answer. Check the internet on your phone and try again."));
    } finally {
      setSending(false);
    }
  }
  const orders = sent.filter((s) => s.state.kind === "order");
  const said = (s: GuestState) => (s.status === "waiting" ? t("Waiting for the staff to say yes") : s.status === "accepted" ? t("The kitchen has it") : t("The staff could not take this order"));

  return (
    <>
      <GuestMenu
        menu={menu}
        ordering={!!menu.ordering}
        lines={lines}
        onLines={(next) => {
          setLines(next);
          setPending(null);
        }}
        sending={sending}
        sendLabel={sending ? t("Sending…") : menu.asks ? t("Send to the staff") : t("Order now")}
        onSend={() => void send()}
        header={
          <header className="space-y-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className={`truncate text-base ${FAINT}`}>{shop?.name}</p>
                <h1 className="truncate text-2xl font-bold">{t("Table {name}", { name: menu.table ?? "" })}</h1>
              </div>
              <LanguageSwitch className="!h-11 !min-w-11" />
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setOpen("call")} className={`${QUIET} !min-h-12 flex-1`}>
                <ConciergeBell className="size-5" aria-hidden="true" />
                {t("Call the staff")}
              </button>
              {orders.length > 0 && (
                <button type="button" onClick={() => setOpen("orders")} className={`${QUIET} !min-h-12 flex-1`}>
                  <ReceiptText className="size-5" aria-hidden="true" />
                  {t("Our orders")}
                </button>
              )}
            </div>
            {says && (
              <p role="status" className={`rounded-2xl p-4 text-base font-semibold ${TINT}`}>
                {says}
              </p>
            )}
          </header>
        }
      />
      {open === "orders" && (
        <Panel
          title={t("Our orders")}
          onClose={() => setOpen(null)}
          footer={
            <button type="button" onClick={() => setOpen(null)} className={BIG}>
              {menu.ordering ? t("Order something else") : t("Back to the menu")}
            </button>
          }
        >
          <ul className="space-y-4">
            {[...orders].reverse().map((s) => (
              <li key={s.key} className="rounded-2xl border border-stroke p-4" data-testid="guest-sent">
                <p role="status" className="text-lg font-bold">
                  {said(s.state)}
                </p>
                {s.state.status === "refused" && s.state.reason && <p className="text-base">{s.state.reason}</p>}
                <ul className="mt-2 space-y-1.5">
                  {s.lines.map((l, i) => (
                    <li key={i} className="text-base">
                      <span className={s.state.leftOut.includes(i) ? "line-through opacity-60" : ""}>
                        {l.quantity} x {l.name}
                      </span>
                      {s.state.leftOut.includes(i) && <span className="ms-2 font-semibold">{t("Sold out")}</span>}
                      {l.about.length > 0 && <span className={`block text-[15px] ${FAINT}`}>{l.about.join(", ")}</span>}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-base font-bold">
                  <Price amount={s.total} currency={menu.currency} />
                </p>
              </li>
            ))}
          </ul>
          <p className={`pt-4 text-[15px] ${FAINT}`}>{t("This is what was sent from this phone. The bill from the staff is the one that counts.")}</p>
        </Panel>
      )}
      {open === "call" && (
        <Panel title={t("Call the staff")} onClose={() => setOpen(null)}>
          <div className="space-y-3 pt-1">
            <button type="button" disabled={sending} onClick={() => void call("help")} className={BIG}>
              <ConciergeBell className="size-6" aria-hidden="true" />
              {t("Please come to our table")}
            </button>
            <button type="button" disabled={sending} onClick={() => void call("bill")} className={BIG}>
              <ReceiptText className="size-6" aria-hidden="true" />
              {t("We would like to pay")}
            </button>
          </div>
        </Panel>
      )}
    </>
  );
}
