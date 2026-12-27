"use client";

import GiftBanner from "@/components/GiftBanner";
import { useEffect, useRef, useState } from "react";
import { Banknote, Camera, Check, ChevronLeft, CloudUpload, Images, MapPin, MessageCircleMore, Navigation, Package, PackageCheck, Phone, Store } from "lucide-react";
import { ApiError, rider } from "@/lib/api";
import { clockTime, FAIL_REASONS, joined, keepTrying, navigateUrl, type RiderOrder } from "@/lib/rider";
import { buzz } from "@/lib/native";
import type { NewStep, WaitingOrder } from "@/lib/rider-queue";
import { useGo } from "@/lib/useGo";
import { useIsApp } from "@/lib/useIsApp";
import { smallerPhoto } from "@/lib/smaller-photo";
import { waLink } from "@/lib/validators";
import Money from "@/components/Money";
import CurrencySymbol from "@/components/CurrencySymbol";
import Sheet from "@/components/ui/Sheet";
import Spinner from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { useRider } from "@/components/rider/RiderProvider";
import { SharingLine } from "@/components/rider/PlaceSharing";
import ReasonSheet from "@/components/rider/ReasonSheet";
import { RiderFailed, RiderLoading } from "@/components/rider/RiderState";
import { useRouteMap } from "@/components/rider/RouteMap";
import { EmptyCard, InnerScreen, MAIN, NoConnection, PLAIN, SOFT, TILE, TITLE } from "@/components/rider/parts";

type Work = "pickup" | "photo" | "deliver" | "fail" | "back" | "code";

export default function DeliveryScreen({ id }: { id: string }) {
  const { orders, failed, refresh } = useRider();
  const order = orders?.find((o) => String(o.id) === id);
  if (order) return <Delivery key={order.id} order={order} />;
  return (
    <InnerScreen title="Delivery" back="/deliveries">
      {failed ? (
        // Also with an older list on the screen: a delivery accepted a moment ago is not in it.
        <RiderFailed text={failed} onRetry={refresh} />
      ) : orders ? (
        <EmptyCard icon={PackageCheck} title="This delivery is closed" text="It was finished, or the shop took it back" />
      ) : (
        <RiderLoading />
      )}
    </InnerScreen>
  );
}

function Delivery({ order }: { order: WaitingOrder }) {
  const { me, refresh, queue } = useRider();
  const app = useIsApp();
  const go = useGo();
  const toast = useToast();
  const [busy, setBusy] = useState<Work | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"cash" | "code" | "fail" | null>(null);
  const [code, setCode] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const { box, state: map } = useRouteMap(order.branch.pin, order.pin, true);
  const timezone = me?.timezone ?? "Asia/Dubai";

  const going = order.pickedUp;
  const usesPhoto = order.proofRequirement === "photo" || order.proofRequirement === "photo_or_otp";
  const usesCode = order.proofRequirement === "otp" || order.proofRequirement === "photo_or_otp";
  const cash = order.cod && !order.cod.alreadyCollected ? order.cod : null;
  const proven = order.proofRequirement === "none" || (usesPhoto && order.proof.hasPhoto) || (usesCode && code.length === 6);

  // One action at a time, sent again by itself when the connection drops.
  async function run<T>(what: Work, work: () => Promise<T>): Promise<T | undefined> {
    setBusy(what);
    setProblem(null);
    try {
      const done = await keepTrying(work, () => setRetrying(true));
      buzz();
      return done;
    } catch (err) {
      buzz("no");
      setProblem(err instanceof Error ? err.message : "That did not work. Try again");
      if (err instanceof ApiError && (err.code === "invalid_code" || err.code === "code_unavailable")) setCode("");
      // The shop may have changed it meanwhile: show what is true now.
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void refresh();
      return undefined;
    } finally {
      setBusy(null);
      setRetrying(false);
    }
  }

  // The app writes a step down first, so it also counts with no signal. The website asks the
  // server and waits for it.
  const step = (next: NewStep, direct: () => Promise<unknown>) => (app ? queue.put(`#${order.orderNumber}`, next) : direct());
  const waits = (done: unknown) => app && (done as { is?: string } | null)?.is === "waiting";

  // A step that waits is said by the screen the rider comes to.
  async function leave(done: unknown, message: string) {
    if (!waits(done)) toast(message);
    go("/deliveries", "replace");
    await refresh();
  }

  async function pickup() {
    const done = await run("pickup", () => step({ kind: "pickup", stopId: order.id }, () => rider.pickup(order.id)));
    if (done && !waits(done)) await refresh();
  }
  async function photo(picked: File) {
    const small = await smallerPhoto(picked);
    const saved = await run("photo", async () => (await step({ kind: "photo", stopId: order.id, photo: small }, () => rider.photo(order.id, small))) ?? true);
    if (saved && !waits(saved)) await refresh();
  }
  async function deliver(cashCollected?: string) {
    const direct = async () => {
      await rider.deliver(order.id, { ...(code.length === 6 ? { code } : {}), ...(cashCollected !== undefined ? { cashCollected } : {}) });
      return true;
    };
    // Only the server can check the customer's code, so that one cannot wait on the phone.
    const byCode = code.length === 6 && !order.proof.hasPhoto;
    if (byCode && order.waiting) {
      setSheet(null);
      return setProblem(usesPhoto ? "The code needs a signal. Take a photo instead" : "The code needs a signal. Go where there is one and try again");
    }
    const done = await run("deliver", async () => {
      if (byCode) return direct();
      return (await step({ kind: "deliver", stopId: order.id, ...(cash && cashCollected !== undefined ? { cash: { amount: cashCollected, currency: cash.currency } } : {}) }, direct)) ?? true;
    });
    if (done) await leave(done, `#${order.orderNumber} delivered`);
    else setSheet(null);
  }
  async function fail(reason: string) {
    const done = await run("fail", async () => (await step({ kind: "fail", stopId: order.id, reason }, () => rider.fail(order.id, reason))) ?? true);
    if (done) await leave(done, "The shop knows. Bring the order back unless they say otherwise");
  }
  async function handBack() {
    if (!(await confirmDialog({ title: "Give this order back?", message: "The shop sends it to somebody else.", confirmLabel: "Give it back" }))) return;
    if (await run("back", () => rider.handBack(order.id))) await leave(null, "Order given back");
  }

  function finish() {
    if (!proven) {
      setProblem(usesPhoto && usesCode ? "Take a photo or use the code first" : usesPhoto ? "Take a delivery photo first" : "Ask for the customer's code first");
      return;
    }
    if (cash) setSheet("cash");
    else void deliver();
  }

  const to = going ? navigateUrl(order.pin, order.address) : navigateUrl(order.branch.pin, order.branch.name);
  const waiting = busy && retrying ? "No connection, trying again" : null;
  const round = "flex size-12 shrink-0 items-center justify-center rounded-full bg-white text-text-primary shadow-[0_1px_4px_rgb(10_22_24/0.18)] dark:bg-zinc-800 dark:text-zinc-50";

  return (
    <div className="flex min-h-dvh justify-center bg-white dark:bg-zinc-900">
      <div className="relative flex w-full max-w-md flex-col">
        {map !== "none" && (
          <div className="relative h-[37dvh] min-h-[210px] shrink-0 bg-[#e9eceb] dark:bg-[#14201f]">
            <div ref={box} className="absolute inset-0" aria-hidden="true" />
          </div>
        )}
        <div
          className={`z-10 flex items-center justify-between px-4 ${
            map === "none" ? "border-b border-border pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] dark:border-white/10" : "absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))]"
          }`}
        >
          <button type="button" aria-label="Back" onClick={() => go("/deliveries")} className={`${round} cursor-pointer`}>
            <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden="true" />
          </button>
          <a href={to} target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center gap-2 rounded-full bg-brand-ink px-5 text-base font-semibold text-white dark:ring-1 dark:ring-white/15">
            <Navigation className="size-[18px] text-brand-mint" aria-hidden="true" />
            {going ? "Navigate" : "To the branch"}
          </a>
        </div>
        <NoConnection />
        <div className={`relative flex flex-1 flex-col px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5 ${map === "none" ? "" : "-mt-6 rounded-t-[28px] bg-white dark:bg-zinc-900"}`}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h1 className={`line-clamp-2 text-[23px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>{order.contactName}</h1>
              <p className={`mt-1 text-[15px] ${SOFT}`}>
                {joined([`#${order.orderNumber}`, order.latestAt && `by ${clockTime(order.latestAt, timezone)}`, order.contactIsReceiver && order.customerName && `from ${order.customerName}`])}
              </p>
            </div>
            <a href={`tel:${order.contactPhone}`} aria-label={`Call ${order.contactName}`} className={`${TILE} size-[52px] rounded-[15px]`}>
              <Phone className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
            </a>
            <a href={waLink(order.contactPhone)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${order.contactName}`} className={`${TILE} size-[52px] rounded-[15px]`}>
              <MessageCircleMore className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
            </a>
          </div>

          <div className="mt-4 flex gap-3">
            <MapPin className="mt-0.5 size-[22px] shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.9} aria-hidden="true" />
            <div className="min-w-0">
              <p className={`text-[17px] font-bold leading-snug ${TITLE}`}><bdi>{order.street || order.address}</bdi></p>
              {(order.areaName || order.deliveryNotes) && (
                <p className={`mt-0.5 text-[15px] leading-snug ${SOFT}`}>{[order.street && order.areaName, order.deliveryNotes].filter(Boolean).join(". ")}</p>
              )}
            </div>
          </div>
          <div className="mt-3 flex gap-3">
            <Package className="mt-px size-[22px] shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.9} aria-hidden="true" />
            <p className={`min-w-0 text-[15px] leading-snug ${SOFT}`}>{order.items.join(", ")}</p>
          </div>

          <GiftBanner note={order.giftNote} className="mt-4" />
          {order.cod && (
            <div className="mt-4 flex min-h-[58px] items-center justify-between gap-3 rounded-[15px] bg-warning-bg px-4 dark:bg-amber-500/15">
              <span className="flex items-center gap-2.5 text-base font-bold text-warning-text dark:text-amber-300">
                <Banknote className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
                {cash ? "Collect cash" : "Cash already collected"}
              </span>
              {cash && (
                <span className={`text-[25px] font-extrabold tracking-[-0.02em] tabular-nums ${TITLE}`}>
                  <Money amount={cash.amount} currency={cash.currency} />
                </span>
              )}
            </div>
          )}

          <SharingLine />
          {order.waiting ? (
            <p role="status" className="mt-4 flex items-center gap-3 rounded-[15px] bg-warning-bg px-4 py-3.5 text-[15px] font-semibold leading-snug text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              <CloudUpload className="size-[22px] shrink-0" strokeWidth={1.9} aria-hidden="true" />
              {order.done === "failed" ? "Not delivered. " : order.done ? "Delivered. " : ""}
              The shop does not have {order.waiting === 1 ? "your last step" : `your last ${order.waiting} steps`} yet. This phone sends {order.waiting === 1 ? "it" : "them"} by itself
            </p>
          ) : null}
          {order.done ? null : order.orderCancelled ? (
            <p role="alert" className="mt-5 rounded-[15px] bg-danger-bg p-4 text-base font-bold text-danger-text dark:bg-red-500/15 dark:text-red-300">
              The shop cancelled this order. Do not hand it over
            </p>
          ) : going ? (
            <>
              {usesPhoto && (
                <>
                  <input
                    ref={file}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    aria-label="Delivery photo"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      e.target.value = "";
                      if (picked) void photo(picked);
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => file.current?.click()}
                    className={`mt-4 flex min-h-[64px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-[15px] text-[17px] font-bold disabled:opacity-60 ${
                      order.proof.hasPhoto
                        ? "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint"
                        : "border-2 border-dashed border-accent-mid bg-accent-tint/60 text-accent-text dark:border-accent dark:bg-accent/10 dark:text-brand-mint"
                    }`}
                  >
                    {busy === "photo" ? <Spinner /> : order.proof.hasPhoto ? <Check className="size-[22px]" strokeWidth={2.4} aria-hidden="true" /> : <Camera className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />}
                    {busy === "photo" ? (waiting ?? "Saving the photo") : order.proof.hasPhoto ? "Photo saved. Take it again" : "Take delivery photo"}
                  </button>
                  {app && (
                    <>
                      <input
                        ref={gallery}
                        type="file"
                        accept="image/*"
                        aria-label="Delivery photo from the gallery"
                        className="sr-only"
                        tabIndex={-1}
                        onChange={(e) => {
                          const picked = e.target.files?.[0];
                          e.target.value = "";
                          if (picked) void photo(picked);
                        }}
                      />
                      <button type="button" disabled={busy !== null} onClick={() => gallery.current?.click()} className={`${PLAIN} mt-2.5`}>
                        <Images className="size-5" strokeWidth={1.9} aria-hidden="true" />
                        Choose from the gallery
                      </button>
                    </>
                  )}
                </>
              )}
              {usesCode && !(usesPhoto && order.proof.hasPhoto) && (
                <button type="button" disabled={busy !== null} onClick={() => setSheet("code")} className={`${PLAIN} mt-3`}>
                  {code.length === 6 ? (
                    <>
                      <Check className="size-5 text-accent dark:text-brand-mint" strokeWidth={2.4} aria-hidden="true" />
                      Customer&apos;s code {code}
                    </>
                  ) : (
                    "Use the customer's code"
                  )}
                </button>
              )}
            </>
          ) : (
            <div className="mt-4 flex min-h-[58px] items-center gap-3 rounded-[15px] bg-page px-4 dark:bg-white/5">
              <Store className="size-[22px] shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.9} aria-hidden="true" />
              <p className={`text-base font-bold ${TITLE}`}>Pick it up at {order.branch.name}</p>
            </div>
          )}

          <div className="mt-auto pt-7">
            {problem && (
              <p role="alert" className="mb-3 rounded-[14px] bg-danger-bg px-4 py-3 text-center text-[15px] font-semibold text-danger-text dark:bg-red-500/15 dark:text-red-300">
                {problem}
              </p>
            )}
            {order.orderCancelled || order.done ? null : going ? (
              <>
                <button type="button" disabled={busy !== null} onClick={finish} className={MAIN}>
                  {busy === "deliver" && <Spinner />}
                  {busy === "deliver" ? (waiting ?? "Saving") : "Mark as delivered"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    setProblem(null);
                    setSheet("fail");
                  }}
                  className="mt-3 min-h-12 w-full cursor-pointer rounded-[14px] text-base font-bold text-danger-text disabled:opacity-50 dark:text-red-400"
                >
                  Could not deliver
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={busy !== null} onClick={pickup} className={MAIN}>
                  {busy === "pickup" && <Spinner />}
                  {busy === "pickup" ? (waiting ?? "Saving") : "I have picked it up"}
                </button>
                {order.canHandBack && (
                  <button type="button" disabled={busy !== null} onClick={handBack} className={`mt-3 min-h-12 w-full cursor-pointer rounded-[14px] text-base font-bold disabled:opacity-50 ${SOFT}`}>
                    Give it back to the shop
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {sheet === "cash" && cash && <CashSheet cash={cash} busy={busy !== null} waiting={waiting} onClose={() => setSheet(null)} onConfirm={(amount) => void deliver(amount)} />}
      {sheet === "code" && (
        <CodeSheet
          order={order}
          value={code}
          onClose={() => setSheet(null)}
          onDone={(value) => {
            setCode(value);
            setProblem(null);
            setSheet(null);
          }}
        />
      )}
      {sheet === "fail" && <ReasonSheet title="What happened?" subtitle="The shop sees this at once" reasons={FAIL_REASONS} action="Could not deliver" busy={busy !== null} error={problem} onClose={() => setSheet(null)} onPick={(reason) => void fail(reason)} />}
    </div>
  );
}

// The exact amount is one tap. Anything else has to be typed, so a difference
// is never an accident.
function CashSheet({
  cash,
  busy,
  waiting,
  onClose,
  onConfirm,
}: {
  cash: { amount: string; currency: string };
  busy: boolean;
  waiting: string | null;
  onClose: () => void;
  onConfirm: (amount: string) => void;
}) {
  const [other, setOther] = useState(false);
  const [amount, setAmount] = useState("");
  const valid = /^\d{1,9}(\.\d{1,3})?$/.test(amount.trim());
  return (
    <Sheet
      title={other ? "How much did you collect?" : "Did you collect the cash?"}
      onClose={onClose}
      footer={
        <div className="space-y-3">
          <button type="button" disabled={busy || (other && !valid)} onClick={() => onConfirm(other ? amount.trim() : cash.amount)} className={MAIN}>
            {busy && <Spinner />}
            {busy ? (waiting ?? "Saving") : other ? "Save and finish" : "Yes, all of it"}
          </button>
          {!other && (
            <button type="button" disabled={busy} onClick={() => setOther(true)} className={PLAIN}>
              A different amount
            </button>
          )}
        </div>
      }
    >
      <p className={`rounded-[15px] bg-warning-bg py-5 text-center text-[38px] font-extrabold tracking-[-0.03em] tabular-nums dark:bg-amber-500/15 ${TITLE}`}>
        <Money amount={cash.amount} currency={cash.currency} />
      </p>
      {other && (
        <label className={`mt-4 block text-[15px] font-semibold ${SOFT}`}>
          Collected, in <CurrencySymbol code={cash.currency} />
          <input
            autoFocus
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(",", "."))}
            className={`mt-2 h-16 w-full rounded-[15px] border border-border bg-white px-4 text-[26px] font-bold tabular-nums dark:border-white/15 dark:bg-zinc-800 ${TITLE}`}
          />
          <span className="mt-2 block font-normal">The shop sees the difference</span>
        </label>
      )}
    </Sheet>
  );
}

function CodeSheet({ order, value, onClose, onDone }: { order: RiderOrder; value: string; onClose: () => void; onDone: (code: string) => void }) {
  const { refresh } = useRider();
  const [code, setCode] = useState(value);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(order.proof.codActive ? { text: "The customer already has a code. Ask them for it" } : null);
  const input = useRef<HTMLInputElement>(null);
  const [sent, setSent] = useState(order.proof.codActive);
  useEffect(() => {
    if (sent) input.current?.focus();
  }, [sent]);

  async function send() {
    setBusy(true);
    try {
      const r = await rider.sendCode(order.id);
      const reached = r.sent.email || r.sent.whatsapp;
      setNote(reached ? { text: `Sent. Ask the customer to read you the 6 numbers. They work for ${r.expiresInMinutes} minutes` } : { text: "The customer could not be reached. Take a photo instead", bad: true });
      setSent(reached);
      void refresh();
    } catch (err) {
      setNote({ text: err instanceof ApiError ? err.message : "No connection. Try again", bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title="The customer's code"
      subtitle="Requital sends the customer 6 numbers"
      onClose={onClose}
      footer={
        <div className="space-y-3">
          {sent && (
            <button type="button" disabled={code.length !== 6} onClick={() => onDone(code)} className={MAIN}>
              Use this code
            </button>
          )}
          <button type="button" disabled={busy || order.proof.codSendsLeft === 0} onClick={send} className={sent ? PLAIN : MAIN}>
            {busy && <Spinner />}
            {order.proof.codSendsLeft === 0 ? "No more codes for this order" : sent ? "Send a new code" : "Send the code"}
          </button>
        </div>
      }
    >
      {note && (
        <p role="status" className={`mb-3 text-[15px] ${note.bad ? "font-semibold text-danger-text dark:text-red-300" : SOFT}`}>
          {note.text}
        </p>
      )}
      {sent && (
        <input
          ref={input}
          aria-label="Code from the customer"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          placeholder="000000"
          className={`h-[72px] w-full rounded-[15px] border border-border bg-white text-center text-[34px] font-extrabold tracking-[0.3em] tabular-nums placeholder:text-border dark:border-white/15 dark:bg-zinc-800 dark:placeholder:text-zinc-600 ${TITLE}`}
        />
      )}
    </Sheet>
  );
}
