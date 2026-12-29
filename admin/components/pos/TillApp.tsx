"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, CloudOff, LayoutGrid, Moon, Printer, ReceiptText, RefreshCw, Search, Sun, Tags, X, Check, TicketCheck, Banknote, BellRing, BookOpen, CalendarClock, ChefHat, ConciergeBell, Ellipsis, GraduationCap, LogOut, UserRound } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import ScanButton from "@/components/BarcodeCamera";
import Money from "@/components/Money";
import RequitalLogo from "@/components/brand/RequitalLogo";
import BillPanel from "@/components/pos/BillPanel";
import { OpenTill } from "@/components/pos/Drawer";
import FloorView from "@/components/pos/FloorView";
import PayScreen from "@/components/pos/PayScreen";
import ReadySheet from "@/components/pos/ReadySheet";
import RequestsSheet, { requestSays } from "@/components/pos/RequestsSheet";
import { PracticeSetup, usePractising } from "@/components/pos/Practice";
import ProductGrid from "@/components/pos/ProductGrid";
import { CustomerSheet, CustomItemSheet, DiscountSheet, NoteSheet, OptionsSheet, PricesSheet } from "@/components/pos/sheets";
import { CHOICE, FIELD, RoundButton, chosen } from "@/components/pos/parts";
import TableDialogs, { type TableDialog } from "@/components/pos/TableDialogs";
import { tableNames } from "@/components/pos/table-sheets";
import { useScanner } from "@/components/pos/useScanner";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { ApiError, pos } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { sameCode } from "@/lib/barcode";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import { ticketTitle } from "@/lib/kitchen";
import { playOrderSound } from "@/lib/notification-sound";
import { useOutletFilter } from "@/lib/outlet-context";
import { printHtml } from "@/lib/print-html";
import { receiptHtml } from "@/lib/pos-receipt";
import { courseName, type PosCatalogue, type PosPlan, type PosProduct, type PosStart, type PosTab } from "@/lib/pos-types";
import { goPractise } from "@/lib/practice";
import { useTheme } from "@/lib/theme";
import { atList, billOf, findCode, hasUnsent, noAnswer, placeOf, searchProducts, Till, type Bill } from "@/lib/till";
import { useDrawer } from "@/lib/useDrawer";
import { useGuests } from "@/lib/useGuests";
import { useReady } from "@/lib/useReady";
import { usePhone } from "@/lib/usePhone";

const PLACE = "requital_till_branch";
const remembered = () => {
  try {
    return Number(localStorage.getItem(PLACE)) || null;
  } catch {
    return null;
  }
};
const remember = (id: number) => {
  try {
    localStorage.setItem(PLACE, String(id));
  } catch {
    // Asked again next time.
  }
};

type PosProblem = "off" | "failed" | "practice";

/** What the till and its sales list both need first: may this person sell, and where. */
export function usePosStart() {
  const [start, setStart] = useState<PosStart | null>(null);
  const [problem, setProblem] = useState<PosProblem | null>(null);
  const [turn, setTurn] = useState(0);
  const { selectedOutletId } = useOutletFilter();
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    pos
      .start()
      .then((s) => live && setStart(s))
      .catch((err) => live && setProblem(!(err instanceof ApiError) ? "failed" : err.code === "practice_empty" ? "practice" : err.status === 404 ? "off" : "failed"));
    return () => {
      live = false;
    };
  }, [turn]);
  const has = (id: number | null) => (id && start?.outlets.some((o) => o.id === id) ? id : null);
  const outletId = start ? (has(picked) ?? has(selectedOutletId) ?? has(remembered()) ?? (start.outlets.length === 1 ? start.outlets[0].id : null)) : null;
  return {
    start,
    problem,
    outletId,
    outlet: start?.outlets.find((o) => o.id === outletId) ?? null,
    choose: (id: number) => {
      remember(id);
      setPicked(id);
    },
    retry: () => {
      setProblem(null);
      setTurn((t) => t + 1);
    },
  };
}

export function PosNotReady({ problem, onRetry }: { problem: PosProblem; onRetry: () => void }) {
  if (problem === "practice") return <PracticeSetup />;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-page px-6 text-center dark:bg-zinc-950">
      <RequitalLogo variant="wordmark-r" className="h-6 w-auto" />
      <div className="max-w-sm space-y-2">
        <h1 className={`text-xl font-bold ${TITLE}`}>{problem === "off" ? "Point of sale is not on for this shop" : "The till could not open"}</h1>
        <p className={`text-base ${SOFT}`}>{problem === "off" ? "Ask Requital to switch it on for you." : "Check the internet on this device and try again. Bills on this device are safe."}</p>
      </div>
      <div className="w-full max-w-xs space-y-2">
        {problem === "failed" && (
          <button type="button" onClick={onRetry} className={MAIN}>
            Try again
          </button>
        )}
        <Link href="/" className={PLAIN}>
          Back to Requital
        </Link>
      </div>
    </main>
  );
}

export function BranchSheet({ start, now, onPick, onClose }: { start: PosStart; now: number | null; onPick: (id: number) => void; onClose: () => void }) {
  return (
    <Sheet title="Which branch?" subtitle="Stock and sales are counted there." onClose={onClose}>
      <div className="space-y-2 px-1 pb-4">
        {start.outlets.map((o) => (
          <button key={o.id} type="button" onClick={() => onPick(o.id)} className={`${CHOICE} ${chosen(o.id === now)} w-full px-4 text-start`}>
            {o.name}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export default function TillApp() {
  const { user } = useAuth();
  const router = useRouter();
  const { start, problem, outletId, choose, retry } = usePosStart();
  const drawer = useDrawer(outletId);
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start || !user) return <AppLoading />;
  if (!outletId)
    return (
      <main className="min-h-dvh bg-page dark:bg-zinc-950">
        <BranchSheet start={start} now={null} onPick={choose} onClose={() => {}} />
      </main>
    );
  if (drawer.failed) return <PosNotReady problem="failed" onRetry={() => void drawer.reload()} />;
  if (!drawer.tills) return <AppLoading />;
  // A waiter has no cash drawer: a payment they take counts on the till that is open.
  const shiftId = drawer.shiftId ?? (start.can.till ? null : (drawer.tills.find((t) => t.shift)?.shift?.id ?? null));
  if (!shiftId && start.can.till) return <OpenTill start={start} drawer={drawer} outletId={outletId} onLeave={() => router.push("/")} />;
  return <Counter key={outletId} start={start} outletId={outletId} shiftId={shiftId} userId={user.id} onBranch={choose} onTillClosed={() => void drawer.reload()} />;
}

type Open =
  | { is: "options"; product: PosProduct }
  | { is: "customer" | "discount" | "custom" | "bills" | "branch" | "categories" | "prices" | "me" | "ready" | "guests" }
  | { is: "note"; line: string }
  | null;

const NO_PRODUCTS: PosCatalogue["products"] = [];

function Counter({ start, outletId, shiftId, userId, onBranch, onTillClosed }: { start: PosStart; outletId: number; shiftId: number | null; userId: number; onBranch: (id: number) => void; onTillClosed: () => void }) {
  const [till] = useState(() => new Till(outletId, userId, start.currency, start.serviceChargePercent));
  const state = useSyncExternalStore(till.subscribe, till.read, till.read);
  const toast = useToast();
  const router = useRouter();
  const phone = usePhone();
  const { isDark, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<number | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [showBill, setShowBill] = useState(false);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<PosTab | null>(null);
  const [failed, setFailed] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);
  const currency = start.currency;
  const { user, logout } = useAuth();
  const practice = usePractising();
  const restaurant = start.mode === "restaurant";
  const [onFloor, setOnFloor] = useState(restaurant);
  const [dialog, setDialog] = useState<TableDialog>(null);
  const [course, setCourse] = useState<number | null>(null);
  const { plan, planFailed, loadPlan } = usePlan(outletId, restaurant);

  // Screens in the kitchen: without one nothing is sent and nothing below shows.
  const cooks = start.stations.length > 0 && start.can.orders;
  const [asking, setAsking] = useState(false);
  const ready = useReady(outletId, cooks, (tickets) => {
    playOrderSound();
    toast(`Ready to bring: ${tickets.map(ticketTitle).join(", ")}`);
    void till.refresh();
  });
  const guests = useGuests(outletId, restaurant && (start.guests || start.bookings), (list) => {
    playOrderSound();
    toast(list.map(requestSays).join(", "));
  });

  useEffect(() => {
    till.start({
      refused: (m) => toast(m, "error"),
      closedElsewhere: (t) => {
        setPaying(false);
        setOnFloor(restaurant);
        toast(t.status === "paid" ? `This bill was paid on another till${t.order ? `, order #${t.order.number}` : ""}.` : "This bill was cleared on another till.");
      },
    });
    return () => till.stop();
  }, [till, toast, restaurant]);

  const catalogue = state.catalogue;
  const lists = catalogue?.priceLists;
  const bill = billOf(state.current, state.tabs[state.current], state.waiting, currency, start.serviceChargePercent, lists);
  const priceList = lists?.find((l) => l.id === bill.priceList?.id) ?? null;
  const mine = lists?.filter((l) => l.mayChoose) ?? [];
  const products = catalogue?.products ?? NO_PRODUCTS;
  const wanted = useDeferredValue(query);
  const shown = useMemo(() => atList(products, priceList, currency), [products, priceList, currency]);
  const list = useMemo(() => searchProducts(shown, wanted, category), [shown, wanted, category]);
  const counts = new Map<number, number>();
  bill.lines.forEach((l) => !l.custom && !l.parent && counts.set(l.productId, (counts.get(l.productId) ?? 0) + l.quantity));
  const openBills = [...new Set([...Object.keys(state.tabs), ...state.waiting.map((w) => w.tab)])]
    .map((k) => billOf(k, state.tabs[k], state.waiting, currency, start.serviceChargePercent, lists))
    .filter((b) => b.status === "open" || b.status === "closing");
  const tableBills = openBills.filter((b) => b.atTable);
  const others = openBills.filter((b) => (b.key !== state.current || onFloor) && !b.atTable && (b.lines.length > 0 || b.payments.length > 0));
  const questions = catalogue?.choices;
  const groupsOf = (p: PosProduct) => (p.choices ?? []).flatMap((id) => questions?.find((g) => g.id === id) ?? []);
  // At a table the kitchen makes one course after the other.
  const nextCourse = bill.atTable ? course : null;

  const locked = bill.payments.length > 0 || bill.status !== "open";
  const refuseLocked = useCallback(() => toast("Part of this bill is already paid. Finish it, or take that payment off first.", "error"), [toast]);

  const pick = useCallback(
    (p: PosProduct) => {
      if (locked) return refuseLocked();
      if (p.variants.length || p.choices?.length) return setOpen({ is: "options", product: p });
      till.add(p, null, { course: nextCourse });
    },
    [till, locked, refuseLocked, nextCourse],
  );

  const scan = useCallback(
    (code: string): { good: boolean; text: string } => {
      const hit = findCode(products, code, sameCode);
      if (!hit) return { good: false, text: `No product has the code ${code}` };
      if (locked) return { good: false, text: "Part of this bill is already paid" };
      if ((hit.product.variants.length > 1 && !hit.variant) || hit.product.choices?.length) {
        setOpen({ is: "options", product: hit.product });
        return { good: true, text: hit.product.name };
      }
      till.add(hit.product, hit.variant ?? hit.product.variants[0] ?? null, { course: nextCourse });
      return { good: true, text: [hit.product.name, hit.variant?.label].filter(Boolean).join(", ") };
    },
    [products, till, locked, nextCourse],
  );
  const scanned = (code: string) => {
    const a = scan(code);
    if (!a.good) toast(a.text, "error");
  };
  useScanner(scanned, !open && !paying && !done && !dialog && !onFloor);

  function onSearchKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") setQuery("");
    if (e.key !== "Enter") return;
    e.preventDefault();
    const hit = findCode(products, query, sameCode);
    if (hit) {
      scanned(query);
      setQuery("");
    } else {
      const only = searchProducts(products, query, null);
      if (only.length === 1) {
        pick(only[0]);
        setQuery("");
      }
    }
  }

  async function askKitchen(work: () => Promise<void>, said: string) {
    setAsking(true);
    try {
      await work();
      toast(said);
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
    } finally {
      setAsking(false);
    }
  }
  const sendToKitchen = () =>
    askKitchen(async () => {
      await till.toKitchen(bill.key);
      if (!bill.atTable) return;
      toFloor();
    }, "Sent to the kitchen");

  function toFloor() {
    till.fresh();
    setShowBill(false);
    setCourse(null);
    setQuery("");
    setOnFloor(true);
  }
  function takeOrder(key?: string) {
    till.fresh();
    if (key) till.open(key);
    setCourse(null);
    setOnFloor(false);
  }
  function leaveTable() {
    if (cooks && bill.atTable && hasUnsent(bill)) toast(`${tableNames(bill)}: not everything is sent to the kitchen yet.`);
    toFloor();
  }
  async function hold() {
    if (bill.atTable) return leaveTable();
    const label = await promptDialog({ title: "Hold this bill", message: "A name to find it again, if you like", defaultValue: bill.label ?? "", confirmLabel: "Hold", placeholder: "For example: Sara, blue car" });
    if (label === null) return;
    if (label.trim() !== (bill.label ?? "")) till.label(label.trim());
    till.fresh();
    setShowBill(false);
    if (restaurant) setOnFloor(true);
    toast("On hold. Find it under Bills.");
  }
  async function throwAway(b: Bill = bill) {
    const lines = b.lines.filter((l) => !l.parent).length;
    if ((lines || !b.atTable) && !(await confirmDialog({ title: "Clear this bill?", message: `${lines === 1 ? "1 line" : `${lines} lines`} will be taken off. Nothing is sold.${b.atTable ? ` ${tableNames(b)} is free again.` : ""}`, confirmLabel: "Clear", destructive: true }))) return;
    try {
      await till.cancel(b.key);
      if (b.key === bill.key) {
        setShowBill(false);
        if (b.atTable) setOnFloor(true);
      }
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
    }
  }

  function paid(tab: PosTab) {
    setPaying(false);
    setShowBill(false);
    setDone(tab);
    void till.loadCatalogue();
  }

  async function change(line: string, by: number) {
    const now = bill.lines.find((l) => l.key === line);
    if (cooks && now && by < 0 && now.quantity + by < now.sent && !(await confirmDialog({ title: `Take off ${now.name}?`, message: now.served > 0 ? "It was already brought to the guest." : "The kitchen already has it. They see that it is taken off.", confirmLabel: "Take off", destructive: true }))) return;
    till.change(line, by);
  }

  const panel = (top?: React.ReactNode) => (
    <BillPanel
      bill={bill}
      can={start.can}
      currency={currency}
      offline={state.offline}
      top={top}
      onChange={(line, by) => void change(line, by)}
      onNote={(line) => setOpen({ is: "note", line })}
      onCustomer={() => setOpen({ is: "customer" })}
      onDiscount={() => setOpen({ is: "discount" })}
      onCustom={() => setOpen({ is: "custom" })}
      onHold={() => void hold()}
      onThrowAway={() => void throwAway()}
      onPay={() => (shiftId ? setPaying(true) : toast("Ask the cashier to open the till first.", "error"))}
      course={course}
      onCourse={bill.atTable ? setCourse : undefined}
      onTable={() => setDialog({ is: "menu" })}
      onPrices={mine.length ? () => setOpen({ is: "prices" }) : undefined}
      kitchen={cooks ? { busy: asking, onSend: () => void sendToKitchen(), onCall: (c) => void askKitchen(() => till.callCourse(c, bill.key), `The kitchen starts the ${courseName(c).toLowerCase()}`) } : undefined}
    />
  );

  const places = [
    ...(start.can.till ? [{ label: "The till: cash and closing", icon: Banknote, href: "/pos/till" }] : []),
    ...(start.can.sales ? [{ label: "Finished sales", icon: TicketCheck, href: "/pos/sales" }] : []),
    ...(restaurant && start.can.bookings ? [{ label: "Table bookings", icon: CalendarClock, href: "/pos/bookings", badge: guests.bookings.waiting }] : []),
    ...(start.can.kitchen && start.stations.length ? [{ label: "Kitchen screen", icon: ChefHat, href: "/pos/kitchen" }] : []),
  ];
  const categories = catalogue?.categories ?? [];
  const units = bill.lines.reduce((n, l) => n + (l.parent ? 0 : l.quantity), 0);
  const close = () => setOpen(null);
  const branch = start.outlets.find((o) => o.id === outletId)?.name ?? "";
  const noteLine = open?.is === "note" ? bill.lines.find((l) => l.key === open.line) : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page text-text-primary dark:bg-zinc-950 dark:text-zinc-50" data-testid="till">
      <header className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        {restaurant && !onFloor ? (
          <RoundButton label="Back to the tables" icon={ArrowLeft} onClick={leaveTable} />
        ) : start.can.till ? (
          <RoundButton label="Leave the till" icon={ArrowLeft} onClick={() => router.push("/")} />
        ) : (
          <RoundButton label="My account" icon={UserRound} onClick={() => setOpen({ is: "me" })} />
        )}
        <button type="button" disabled={start.outlets.length < 2} onClick={() => setOpen({ is: "branch" })} className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-1 text-start disabled:cursor-default md:flex-none">
          <span className={`truncate text-lg font-bold ${TITLE}`}>{!onFloor && bill.atTable ? tableNames(bill) : start.outlets.length > 1 ? branch : start.shopName}</span>
          {start.outlets.length > 1 && <ChevronDown className="size-5 shrink-0 text-text-muted" aria-hidden="true" />}
        </button>
        <div className="mx-auto hidden w-full max-w-xl px-3 md:block">
          {!onFloor && <SearchBox ref={searchBox} value={query} onChange={setQuery} onKeyDown={onSearchKey} />}
        </div>
        <div className="ms-auto flex shrink-0">
          {!onFloor && <ScanButton label="Scan with the camera" title="Scan products" keep onCode={scan} className="hidden size-12 cursor-pointer items-center justify-center rounded-[14px] md:flex" />}
          {restaurant && start.guests && <RoundButton label="From the tables" icon={ConciergeBell} badge={guests.requests.length} tone={guests.requests.length ? "tint" : "plain"} onClick={() => setOpen({ is: "guests" })} />}
          {cooks && <RoundButton label="Ready to bring" icon={BellRing} badge={ready.list.length} tone={ready.list.length ? "tint" : "plain"} onClick={() => setOpen({ is: "ready" })} />}
          <RoundButton label="Bills on hold" icon={ReceiptText} badge={others.length} onClick={() => setOpen({ is: "bills" })} />
          {phone && places.length > 1 ? (
            <RoundButton label="More" icon={Ellipsis} badge={guests.bookings.waiting} onClick={() => setOpen({ is: "me" })} />
          ) : (
            places.map((p) => <RoundButton key={p.href} label={p.label} icon={p.icon} badge={"badge" in p ? p.badge : 0} onClick={() => router.push(p.href)} />)
          )}
          {!practice && <RoundButton label="Practice mode" icon={GraduationCap} onClick={() => goPractise(true)} className="max-md:hidden" />}
          <RoundButton label={isDark ? "Light colours" : "Dark colours"} icon={isDark ? Sun : Moon} onClick={() => setTheme(!isDark)} className="max-md:hidden" />
        </div>
      </header>

      {state.offline && (
        <div role="status" className="flex shrink-0 items-center gap-3 bg-warning-bg px-4 py-2.5 text-[15px] font-semibold text-warning-text dark:bg-amber-950 dark:text-amber-200">
          <CloudOff className="size-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">No internet. You can go on filling bills: they are kept here and sent later. Payments wait.</span>
          <button type="button" onClick={() => { void till.refresh(); void till.loadCatalogue(); }} className="min-h-11 shrink-0 cursor-pointer px-1 underline">
            Try now
          </button>
        </div>
      )}

      {onFloor ? (
        <FloorView
          plan={plan}
          failed={planFailed}
          bills={tableBills}
          canPlan={start.can.floor}
          kitchen={cooks}
          asking={new Set(guests.requests.map((r) => r.table.id))}
          soon={guests.bookings.soon}
          currency={currency}
          onRetry={loadPlan}
          onTakeaway={() => takeOrder()}
          onTable={(table, bills) => {
            if (!bills.length) setDialog({ is: "seat", table });
            else if (bills.length === 1) takeOrder(bills[0].key);
            else setDialog({ is: "which", table: table.name, bills });
          }}
        />
      ) : <div className="flex min-h-0 flex-1">
        {categories.length > 0 && (
          <nav aria-label="Categories" className="hidden w-[132px] shrink-0 overflow-y-auto border-e border-border bg-white p-2 lg:block dark:border-white/10 dark:bg-zinc-900">
            {[{ id: null, name: "All" }, ...categories].map((c) => {
              const on = category === c.id && !query;
              return (
                <button key={c.id ?? 0} type="button" aria-pressed={on} onClick={() => { setCategory(c.id); setQuery(""); }} className={`mb-1 flex min-h-[56px] w-full cursor-pointer items-center rounded-[14px] px-3 py-2 text-start text-[15px] font-semibold leading-tight transition-colors ${on ? "bg-accent text-white" : "text-text-secondary active:bg-border-light dark:text-zinc-300 dark:active:bg-white/10"}`}>
                  <span className="line-clamp-2 break-words">{c.name}</span>
                </button>
              );
            })}
          </nav>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <div className={`flex shrink-0 gap-2 px-3 pt-3 md:px-4 lg:pt-0 ${categories.length ? "lg:hidden" : "md:hidden"}`}>
            <div className="min-w-0 flex-1 md:hidden">
              <SearchBox value={query} onChange={setQuery} onKeyDown={onSearchKey} />
            </div>
            <ScanButton label="Scan with the camera" title="Scan products" keep onCode={scan} className="flex size-[52px] shrink-0 cursor-pointer items-center justify-center rounded-[14px] bg-accent-tint text-accent-text md:hidden dark:bg-accent/20 dark:text-brand-mint" />
            {categories.length > 0 && (
              <button type="button" aria-label={`Category: ${categories.find((c) => c.id === category)?.name ?? "All"}`} onClick={() => setOpen({ is: "categories" })} className={`${CHOICE} ${chosen(category !== null)} flex min-w-[52px] shrink-0 items-center justify-center gap-2 max-md:w-[52px] max-md:px-0 md:px-4`}>
                <Tags className="size-5 shrink-0" aria-hidden="true" />
                <span className="max-md:hidden">{categories.find((c) => c.id === category)?.name ?? "All categories"}</span>
                <ChevronDown className="size-5 shrink-0 max-md:hidden" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-4">
            {!catalogue ? (
              failed || state.offline ? (
                <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
                  <p className={`text-base ${SOFT}`}>The products could not be loaded.</p>
                  <button type="button" onClick={() => { setFailed(false); void till.loadCatalogue().then((ok) => setFailed(!ok)); }} className={`${PLAIN} max-w-52`}>
                    <RefreshCw className="size-5" aria-hidden="true" />
                    Try again
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2.5 max-[400px]:grid-cols-2" aria-label="Loading products" role="status">
                  {Array.from({ length: 12 }, (_, i) => (
                    <div key={i} className="h-44 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" />
                  ))}
                </div>
              )
            ) : (
              <>
                {category !== null && !query && (
                  <div className="mb-3 flex items-center justify-between lg:hidden">
                    <h2 className={`text-lg font-bold ${TITLE}`}>{categories.find((c) => c.id === category)?.name}</h2>
                    <button type="button" onClick={() => setCategory(null)} className="min-h-11 cursor-pointer text-[15px] font-semibold text-accent-text dark:text-brand-mint">
                      Show all
                    </button>
                  </div>
                )}
                <ProductGrid products={list} counts={counts} currency={currency} onPick={pick} empty={products.length ? (query ? `Nothing matches "${query.trim()}".` : "There is nothing in this category.") : "No products are on sale yet. Add them under Products."} />
                {catalogue.tooMany && !query && <p className={`py-6 text-center text-[15px] ${SOFT}`}>Only the first {products.length} products are shown here.</p>}
              </>
            )}
          </div>
          {phone && (
            <div className="shrink-0 border-t border-border bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 dark:border-white/10 dark:bg-zinc-900">
              <button type="button" onClick={() => setShowBill(true)} className={`${MAIN} justify-between`} data-testid="till-open-bill">
                <span>{units ? `Bill, ${units} ${units === 1 ? "item" : "items"}` : "Bill"}</span>
                <span className="tabular-nums">
                  <Money amount={bill.paid > 0 ? bill.due : bill.total} currency={currency} />
                </span>
              </button>
            </div>
          )}
        </main>

        {!phone && (
          <aside aria-label="Bill" className="flex w-[340px] shrink-0 flex-col border-s border-border bg-white lg:w-[372px] dark:border-white/10 dark:bg-zinc-900">
            {panel(bill.label ? <p className={`truncate px-5 pt-3 text-base font-bold ${TITLE}`}>{bill.label}</p> : undefined)}
          </aside>
        )}
      </div>}

      {phone && showBill && !onFloor && (
        <div role="dialog" aria-modal="true" aria-label="Bill" className="fixed inset-0 z-30 flex flex-col bg-white pb-[env(safe-area-inset-bottom)] dark:bg-zinc-900">
          {panel(
            <div className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border px-2 pt-[env(safe-area-inset-top)] dark:border-white/10">
              <RoundButton label="Back to the products" icon={ArrowLeft} onClick={() => setShowBill(false)} />
              <h1 className={`min-w-0 flex-1 truncate text-lg font-bold ${TITLE}`}>{bill.label || "Bill"}</h1>
              <button type="button" onClick={() => setShowBill(false)} className="min-h-12 cursor-pointer px-3 text-base font-semibold text-accent-text dark:text-brand-mint">
                Add more
              </button>
            </div>,
          )}
        </div>
      )}

      {paying && shiftId && <PayScreen till={till} coin={start.cashRounding} shiftId={shiftId} onTillClosed={onTillClosed} bill={bill} offline={state.offline} onBack={() => setPaying(false)} onPaid={paid} />}
      {done && (
        <DoneScreen
          tab={done}
          next={restaurant ? "Back to the tables" : "New sale"}
          canPrint={start.can.sales}
          onNext={() => {
            setDone(null);
            till.forget(done.key);
            setOnFloor(restaurant);
          }}
        />
      )}

      {open?.is === "options" && (
        <OptionsSheet
          product={shown.find((p) => p.id === open.product.id) ?? open.product}
          groups={groupsOf(open.product)}
          currency={currency}
          onClose={close}
          onAdd={(variant, quantity, note, picks) => {
            till.add(open.product, variant, { quantity, note, picks, course: nextCourse });
            close();
          }}
        />
      )}
      {noteLine && (
        <NoteSheet
          name={[noteLine.name, noteLine.variantLabel].filter(Boolean).join(", ")}
          note={noteLine.note ?? ""}
          course={bill.atTable ? (noteLine.course ?? null) : undefined}
          onClose={close}
          onSave={(text, when) => {
            if (text !== (noteLine.note ?? "")) till.note(noteLine.key, text);
            if (when !== undefined && when !== (noteLine.course ?? null)) till.course(noteLine.key, when);
            close();
          }}
        />
      )}
      <TableDialogs till={till} plan={plan} soon={guests.bookings.soon} onSeated={() => void guests.load()} bill={bill} tableBills={tableBills} can={start.can} currency={currency} dialog={dialog} onDialog={setDialog} onOpened={() => { setCourse(null); setOnFloor(false); }} onCleared={(b) => void throwAway(b)} onCustomer={() => setOpen({ is: "customer" })} />
      {open?.is === "me" && (
        <Sheet title={start.can.till ? "Point of sale" : (user?.name ?? "My account")} subtitle={start.can.till ? undefined : "Waiter"} onClose={close}>
          <div className="space-y-2 px-1 pb-4">
            {places.map((p) => (
              <button key={p.href} type="button" onClick={() => router.push(p.href)} className={PLAIN}>
                <p.icon className="size-5" aria-hidden="true" />
                {p.label}
                {"badge" in p && !!p.badge && `, ${p.badge} waiting`}
              </button>
            ))}
            <button type="button" onClick={() => setTheme(!isDark)} className={PLAIN}>
              {isDark ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
              {isDark ? "Light colours" : "Dark colours"}
            </button>
            <button type="button" onClick={() => router.push("/pos/guide")} className={PLAIN}>
              <BookOpen className="size-5" aria-hidden="true" />
              How it works
            </button>
            {!practice && (
              <button type="button" onClick={() => goPractise(true)} className={PLAIN}>
                <GraduationCap className="size-5" aria-hidden="true" />
                Practice mode
              </button>
            )}
            {!start.can.till && (
              <button type="button" onClick={() => void logout()} className={PLAIN}>
                <LogOut className="size-5" aria-hidden="true" />
                Sign out
              </button>
            )}
          </div>
        </Sheet>
      )}
      {open?.is === "ready" && (
        <ReadySheet
          list={ready.list}
          stations={start.stations}
          onServed={async (t) => {
            await ready.served(t);
            void till.refresh();
          }}
          onClose={close}
        />
      )}
      {open?.is === "guests" && (
        <RequestsSheet
          list={guests.requests}
          currency={currency}
          onChange={async () => {
            await Promise.all([guests.load(), till.refresh()]);
          }}
          onClose={close}
        />
      )}
      {open?.is === "customer" && (
        <CustomerSheet
          now={bill.customer}
          offline={state.offline}
          onClose={close}
          onPick={(p) => {
            till.customer(p);
            close();
          }}
        />
      )}
      {open?.is === "discount" && (
        <DiscountSheet
          bill={bill}
          can={start.can}
          currency={currency}
          onClose={close}
          onGive={(d) => {
            till.discount(d);
            close();
          }}
        />
      )}
      {open?.is === "prices" && (
        <PricesSheet
          lists={mine}
          now={bill.priceList}
          onClose={close}
          onPick={(id) => {
            if (id !== (bill.priceList?.id ?? null)) till.prices(id);
            close();
          }}
        />
      )}
      {open?.is === "custom" && (
        <CustomItemSheet
          currency={currency}
          onClose={close}
          onAdd={(name, price) => {
            till.addCustom(name, price);
            close();
          }}
        />
      )}
      {open?.is === "branch" && (
        <BranchSheet
          start={start}
          now={outletId}
          onClose={close}
          onPick={(id) => {
            close();
            onBranch(id);
          }}
        />
      )}
      {open?.is === "categories" && (
        <Sheet title="Categories" onClose={close}>
          <div className="grid grid-cols-2 gap-2 px-1 pb-4">
            {[{ id: null, name: "All" }, ...categories].map((c) => (
              <button key={c.id ?? 0} type="button" aria-pressed={category === c.id} onClick={() => { setCategory(c.id); setQuery(""); close(); }} className={`${CHOICE} ${chosen(category === c.id)} flex items-center gap-2 py-2 text-start leading-tight`}>
                {c.id === null && <LayoutGrid className="size-5 shrink-0" aria-hidden="true" />}
                <span className="min-w-0 break-words">{c.name}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {open?.is === "bills" && (
        <Sheet
          title="Bills on hold"
          onClose={close}
          footer={
            bill.lines.length > 0 && !onFloor ? (
              <button type="button" onClick={() => { till.fresh(); setShowBill(false); close(); }} className={PLAIN}>
                Leave this bill and start a new one
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2 px-1 pb-4">
            {others.length === 0 && <p className={`py-6 text-center text-base ${SOFT}`}>Nothing on hold.</p>}
            {others.map((b) => (
              <div key={b.key} className="flex items-stretch rounded-[18px] border border-border bg-white dark:border-white/10 dark:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => {
                    takeOrder(b.key);
                    close();
                    if (phone) setShowBill(true);
                  }}
                  className="min-w-0 flex-1 cursor-pointer p-4 text-start"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className={`truncate text-base font-bold ${TITLE}`}>{b.label || b.customer?.name || b.lines[0]?.name || "Bill"}</span>
                    <span className={`shrink-0 text-base font-bold tabular-nums ${TITLE}`}>
                      <Money amount={b.paid > 0 ? b.due : b.total} currency={currency} />
                    </span>
                  </span>
                  <span className={`mt-0.5 block text-[15px] ${SOFT}`}>
                    {[
                      `${b.lines.reduce((n, l) => n + (l.parent ? 0 : l.quantity), 0)} items`,
                      b.createdAt ? new Date(b.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "not sent yet",
                      b.staff,
                      b.paid > 0 ? "part paid" : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </button>
                {b.payments.length === 0 && <RoundButton label={`Clear ${b.label || "this bill"}`} icon={X} onClick={() => void throwAway(b)} className="m-2 self-center" />}
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** The tables of this branch, kept on the device for when the internet is away. */
function usePlan(outletId: number, on: boolean) {
  const key = placeOf(`plan:${outletId}`);
  const [plan, setPlan] = useState<PosPlan | null>(() => {
    try {
      return on ? (JSON.parse(localStorage.getItem(key) ?? "null") as PosPlan | null) : null;
    } catch {
      return null;
    }
  });
  const [planFailed, setFailed] = useState(false);
  const loadPlan = useCallback(() => {
    pos
      .plan(outletId)
      .then((p) => {
        setPlan(p);
        setFailed(false);
        try {
          localStorage.setItem(key, JSON.stringify(p));
        } catch {
          // Loaded again next time.
        }
      })
      .catch(() => setFailed(true));
  }, [outletId, key]);
  useEffect(() => {
    if (on) loadPlan();
  }, [on, loadPlan]);
  return { plan, planFailed, loadPlan };
}

function SearchBox({ ref, value, onChange, onKeyDown }: { ref?: React.Ref<HTMLInputElement>; value: string; onChange: (v: string) => void; onKeyDown: (e: React.KeyboardEvent) => void }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-text-muted" aria-hidden="true" />
      <input ref={ref} type="search" enterKeyHint="search" autoComplete="off" aria-label="Search products or type a barcode" placeholder="Search or barcode" value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} className={`${FIELD} !h-12 ps-12 [&::-webkit-search-cancel-button]:hidden`} />
      {value && (
        <button type="button" aria-label="Clear the search" onClick={() => onChange("")} className="absolute end-0 top-0 flex size-12 cursor-pointer items-center justify-center text-text-muted">
          <X className="size-5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function usePrintReceipt() {
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  return {
    printing,
    print: async (key: string) => {
      setPrinting(true);
      try {
        await printHtml(receiptHtml(await pos.sale(key)));
      } catch {
        toast("The receipt could not be opened. Try again.", "error");
      } finally {
        setPrinting(false);
      }
    },
  };
}

function DoneScreen({ tab, next: nextLabel, canPrint, onNext }: { tab: PosTab; next: string; canPrint: boolean; onNext: () => void }) {
  const { print, printing } = usePrintReceipt();
  const change = tab.payments.reduce((n, p) => n + Number(p.change ?? 0), 0);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus({ preventScroll: true }), []);
  return (
    <div role="dialog" aria-modal="true" aria-label="Sale finished" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 overflow-y-auto bg-brand-ink px-6 py-8 text-center text-white" data-testid="till-done">
      <span className="flex size-20 items-center justify-center rounded-full bg-brand-mint text-brand-ink">
        <Check className="size-11" strokeWidth={3} aria-hidden="true" />
      </span>
      <div>
        <p className="text-lg text-white/75">Order {tab.order?.number}, paid</p>
        <p className="mt-1 text-2xl font-bold tabular-nums">
          <Money amount={tab.total} currency={tab.currency} />
        </p>
      </div>
      {change > 0 && (
        <div>
          <p className="text-lg text-white/75">Give back</p>
          <p className="mt-1 text-[64px] font-extrabold leading-none tabular-nums tracking-[-0.03em] text-brand-mint" data-testid="till-change">
            <Money amount={change} currency={tab.currency} />
          </p>
        </div>
      )}
      <div className="w-full max-w-sm space-y-2.5">
        <button ref={next} type="button" onClick={onNext} className={MAIN}>
          {nextLabel}
        </button>
        {canPrint && <button type="button" disabled={printing} onClick={() => void print(tab.key)} className="flex min-h-[56px] w-full cursor-pointer items-center justify-center gap-2 rounded-[18px] border border-white/25 px-4 text-lg font-semibold text-white transition-colors active:bg-white/10 disabled:opacity-50">
          <Printer className="size-5" aria-hidden="true" />
          Print the receipt
        </button>}
      </div>
    </div>
  );
}
