"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUserId } from "@/lib/auth-context";
import { buzz } from "@/lib/native";
import { useIsApp } from "@/lib/useIsApp";
import { cashNotice, dropNotice, dropSteps, refusedNotice, savedNotices, savedSteps, saveNotice, saveStep, sendStep, stopOf, type NewStep, type Notice, type Outcome, type Step } from "@/lib/rider-queue";

// The rider looks at the button this long; after that the step waits by itself.
const PATIENCE_MS = 6_000;

// `sent` ones stay until the list from the server includes them, so nothing jumps back.
type Row = Step & { sent?: boolean };

export interface Queue {
  steps: Row[];
  waiting: number;
  notices: Notice[];
  closeNotice: (id: number) => void;
  // Written down on this phone and on its way. Throws only for a refusal.
  put: (label: string, step: NewStep) => Promise<Exclude<Outcome, { is: "refused" }>>;
  send: () => void;
  sentNow: () => number[];
  settle: (ids: number[]) => void;
}

export function useQueue(refresh: () => Promise<void>): Queue {
  const app = useIsApp();
  const userId = useUserId();
  const [steps, setSteps] = useState<Row[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const now = useRef<Row[]>([]);
  const keep = useCallback((change: (list: Row[]) => Row[]) => {
    now.current = change(now.current);
    setSteps(now.current);
  }, []);
  const watching = useRef(new Map<number, (outcome: Outcome) => void>());
  const running = useRef(false);

  const say = useCallback(async (userOf: number, notice: Omit<Notice, "id" | "userId">) => {
    const saved = await saveNotice(userOf, notice).catch(() => ({ ...notice, userId: userOf, id: -Date.now() }));
    setNotices((list) => [...list, saved]);
    if (!notice.good) buzz("no");
  }, []);

  const send = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    // A delivery the server stumbles over must not hold up the others.
    const stuck = new Set<number>();
    let anySent = false;
    try {
      for (;;) {
        const step = now.current.find((s) => !s.sent && !stuck.has(stopOf(s) ?? -s.id));
        if (!step) break;
        const outcome = await sendStep(step);
        const watcher = watching.current.get(step.id);
        watching.current.delete(step.id);
        if (outcome.is === "waiting") {
          stuck.add(stopOf(step) ?? -step.id);
          watcher?.(outcome);
          if (!outcome.server) break;
          continue;
        }
        anySent = true;
        const lost = outcome.is === "refused" && stopOf(step) !== null ? now.current.filter((s) => !s.sent && stopOf(s) === stopOf(step)) : [step];
        const ids = lost.map((s) => s.id);
        await dropSteps(ids).catch(() => undefined);
        if (outcome.is === "sent") keep((list) => list.map((s) => (s.id === step.id ? { ...s, sent: true } : s)));
        else keep((list) => list.filter((s) => !ids.includes(s.id)));
        // Somebody still looking at the button sees the answer there.
        watcher?.(outcome);
        if (outcome.is === "sent" && outcome.cashDiffers) await say(step.userId, cashNotice(step));
        else if (!watcher) {
          if (outcome.is === "refused") await say(step.userId, refusedNotice(step, lost, outcome.error));
          else if (step.kind === "accept") await say(step.userId, { good: true, title: `${step.label} is yours`, text: "The shop has your answer. You can pick it up.", ...(outcome.stopId ? { stopId: outcome.stopId } : {}) });
        }
      }
    } finally {
      running.current = false;
      for (const tell of watching.current.values()) tell({ is: "waiting" });
      watching.current.clear();
    }
    if (anySent) await refresh();
  }, [keep, refresh, say]);

  // What was still waiting when the app was closed.
  useEffect(() => {
    if (!app || userId === null) return;
    let live = true;
    Promise.all([savedSteps(userId), savedNotices(userId)])
      .then(([s, n]) => {
        if (!live) return;
        keep((list) => [...s.filter((x) => !list.some((y) => y.id === x.id)), ...list]);
        setNotices((list) => [...n.filter((x) => !list.some((y) => y.id === x.id)), ...list]);
        if (s.length) void send();
      })
      .catch(() => undefined);
    const again = () => void send();
    window.addEventListener("online", again);
    return () => {
      live = false;
      window.removeEventListener("online", again);
    };
  }, [app, userId, keep, send]);

  const put = useCallback<Queue["put"]>(
    async (label, step) => {
      if (userId === null) throw new Error("Sign in again");
      let saved: Step;
      try {
        saved = await saveStep(userId, label, step);
      } catch {
        throw new Error("This phone has no room to save that. Free some space and try again");
      }
      keep((list) => [...list, saved]);
      const outcome = await new Promise<Outcome>((done) => {
        const timer = setTimeout(() => {
          watching.current.delete(saved.id);
          done({ is: "waiting" });
        }, PATIENCE_MS);
        watching.current.set(saved.id, (o) => {
          clearTimeout(timer);
          done(o);
        });
        void send();
      });
      if (outcome.is === "refused") throw outcome.error;
      return outcome;
    },
    [userId, keep, send],
  );

  const closeNotice = useCallback((id: number) => {
    setNotices((list) => list.filter((n) => n.id !== id));
    void dropNotice(id).catch(() => undefined);
  }, []);
  const sentNow = useCallback(() => now.current.filter((s) => s.sent).map((s) => s.id), []);
  const settle = useCallback((ids: number[]) => ids.length && keep((list) => list.filter((s) => !ids.includes(s.id))), [keep]);

  return useMemo(
    () => ({ steps, waiting: steps.filter((s) => !s.sent).length, notices, closeNotice, put, send: () => void send(), sentNow, settle }),
    [steps, notices, closeNotice, put, send, sentNow, settle],
  );
}
