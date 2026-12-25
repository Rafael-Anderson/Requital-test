"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { rider } from "@/lib/api";
import { usePerson } from "@/lib/auth-context";
import { onShell, onPhone } from "@/lib/native";
import { isNoAnswer, keepTrying, type RiderMe, type RiderOffer } from "@/lib/rider";
import { withSteps, type WaitingOrder } from "@/lib/rider-queue";
import { savedRider, saveRider } from "@/lib/saved-rider";
import { clearNotifications, readPush, registerWorker, type PushState } from "@/lib/push";
import { useQueue, type Queue } from "@/components/rider/useQueue";
import { soundReady, startRinging, stopRinging, unlockSound } from "@/lib/ring";

const POLL_MS = 4_000;
const RETRY_MS = 5_000;

// An offer plus the moment it ends on THIS phone's clock, from the seconds the
// server says are left: a wrong phone clock does not matter.
export type LiveOffer = RiderOffer & { endsAt: number };

interface RiderContextValue {
  me: RiderMe | null;
  // With what this phone still has to send counted in.
  orders: WaitingOrder[] | null;
  queue: Queue;
  offers: LiveOffer[];
  // Nothing could be loaded yet, and why.
  failed: string | null;
  // The last question to the server got no answer.
  noConnection: boolean;
  // The app was opened with no signal: what is shown was saved then. Null = from the server.
  savedAt: number | null;
  soundOn: boolean;
  push: PushState | null;
  setPush: (state: PushState) => void;
  refresh: () => Promise<void>;
  setOnline: (online: boolean) => Promise<void>;
  // Takes an offer off the screen at once; a poll already under way cannot
  // bring it back.
  dropOffer: (id: number) => void;
}

// The same orders, whatever order they were listed in.
const idKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join();

const RiderContext = createContext<RiderContextValue | null>(null);

export function useRider(): RiderContextValue {
  const value = useContext(RiderContext);
  if (!value) throw new Error("useRider must be used within RiderProvider");
  return value;
}

export function RiderProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<RiderMe | null>(null);
  const [listed, setOrders] = useState<WaitingOrder[] | null>(null);
  const [offers, setOffers] = useState<LiveOffer[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [noConnection, setNoConnection] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const user = usePerson();
  const person = useRef(user);
  useEffect(() => {
    person.current = user;
  }, [user]);
  const [soundOn, setSoundOn] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const gone = useRef(new Set<number>());
  const known = useRef<string | null>(null);
  const latest = useRef(0);

  const queueRef = useRef<Queue | null>(null);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    const sent = queueRef.current?.sentNow() ?? [];
    try {
      const [m, o] = await Promise.all([rider.me(), rider.orders()]);
      if (mine !== latest.current) return;
      setMe(m);
      setOrders(o);
      // From here the server's list has them.
      queueRef.current?.settle(sent);
      known.current = idKey(o.map((x) => x.id));
      setFailed(null);
      setNoConnection(false);
      setSavedAt(null);
      if (person.current) saveRider({ user: person.current, me: m, orders: o });
    } catch (err) {
      if (mine !== latest.current) return;
      if (isNoAnswer(err)) setNoConnection(true);
      setFailed(isNoAnswer(err) ? "No connection" : err instanceof Error ? err.message : "Something went wrong");
    }
  }, []);

  // Opened with no signal: what was last saved, until the server answers.
  const lost = noConnection && !me;
  const userId = user?.id;
  useEffect(() => {
    if (!lost || userId === undefined) return;
    let live = true;
    void savedRider().then((s) => {
      if (!live || s?.user.id !== userId) return;
      setMe((now) => now ?? s.me);
      setOrders((now) => now ?? s.orders);
      setSavedAt(s.at);
    });
    return () => {
      live = false;
    };
  }, [lost, userId]);

  const queue = useQueue(refresh);
  useEffect(() => {
    queueRef.current = queue;
  });
  const orders = useMemo(() => listed && withSteps(listed, queue.steps), [listed, queue.steps]);

  // The heartbeat: offers, and whether the list of orders changed. Runs while
  // the app is open, so nothing depends on a notification arriving.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let running = false;
    async function poll() {
      if (running) return;
      running = true;
      clearTimeout(timer);
      let next = POLL_MS;
      try {
        const answer = await rider.offers();
        if (stopped) return;
        setNoConnection(false);
        if (queueRef.current?.waiting) queueRef.current.send();
        const now = Date.now();
        setOffers(answer.offers.filter((o) => !gone.current.has(o.id)).map((o) => ({ ...o, endsAt: now + o.secondsLeft * 1000 })));
        setMe((m) => (m && m.isOnline !== answer.isOnline ? { ...m, isOnline: answer.isOnline } : m));
        if (idKey(answer.stopIds) !== known.current) await refresh();
      } catch (err) {
        if (stopped) return;
        next = RETRY_MS;
        if (isNoAnswer(err)) setNoConnection(true);
        if (known.current === null) setFailed(isNoAnswer(err) ? "No connection" : err instanceof Error ? err.message : "Something went wrong");
      } finally {
        running = false;
        if (!stopped) timer = setTimeout(poll, next);
      }
    }
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      known.current = null;
      void clearNotifications();
      void poll();
    };
    const lost = () => setNoConnection(true);
    timer = setTimeout(poll, 0);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", lost);
    // The app: an alert that arrived while it is open says "look now".
    const phone = [onShell("requital:alert", wake), onPhone("resume", wake)];
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", lost);
      phone.forEach((stop) => stop());
    };
  }, [refresh]);

  // An offer that ran out leaves on time, not at the next poll.
  const nextEnd = offers.length ? Math.min(...offers.map((o) => o.endsAt)) : null;
  useEffect(() => {
    if (nextEnd === null) return;
    const id = setTimeout(() => setOffers((list) => list.filter((o) => o.endsAt > Date.now())), Math.max(0, nextEnd - Date.now()) + 50);
    return () => clearTimeout(id);
  }, [nextEnd]);

  const ringing = offers.length > 0;
  useEffect(() => {
    if (!ringing) return;
    startRinging();
    return stopRinging;
  }, [ringing]);

  // Browsers keep a page silent until it is touched once.
  useEffect(() => {
    const touch = () => void unlockSound().then(setSoundOn);
    const back = () => setSoundOn(soundReady());
    window.addEventListener("pointerdown", touch);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("pointerdown", touch);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);

  // Also without notifications: it is what shows a plain page when the app is
  // opened with no connection.
  useEffect(() => void registerWorker(), []);

  const pushKey = me?.pushKey;
  useEffect(() => {
    if (pushKey === undefined) return;
    let live = true;
    readPush(pushKey)
      .then((s) => live && setPush(s))
      .catch(() => live && setPush("off"));
    return () => {
      live = false;
    };
  }, [pushKey]);

  const setOnline = useCallback(async (online: boolean) => {
    const answer = await keepTrying(() => rider.setOnline(online), () => setNoConnection(true));
    setNoConnection(false);
    setMe((m) => (m ? { ...m, isOnline: answer.isOnline } : m));
    if (!answer.isOnline) setOffers([]);
  }, []);

  const dropOffer = useCallback((id: number) => {
    gone.current.add(id);
    setOffers((list) => list.filter((o) => o.id !== id));
  }, []);

  const value = useMemo(
    () => ({ me, orders, queue, offers, failed, noConnection, savedAt, soundOn, push, setPush, refresh, setOnline, dropOffer }),
    [me, orders, queue, offers, failed, noConnection, savedAt, soundOn, push, refresh, setOnline, dropOffer],
  );
  return <RiderContext.Provider value={value}>{children}</RiderContext.Provider>;
}
