"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Fingerprint } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { SwitchRow } from "@/components/phone/rows";
import Spinner from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { confirmPassword } from "@/lib/api";
import { lockFlag, setLockFlag, useLockSetting } from "@/lib/app-lock";
import { useAuth } from "@/lib/auth-context";
import { lockDone, lockOpen, lockShown, lockState, onShell } from "@/lib/native";
import { isNoAnswer } from "@/lib/rider";
import { useIsApp } from "@/lib/useIsApp";

/** Covers the app until the phone, or the password, says it is the right person. */
export default function AppLock() {
  const { user, loading } = useAuth();
  // "maybe": covered while the phone is asked.
  const [locked, setLocked] = useState<false | "maybe" | "yes">(() => (lockFlag() ? "maybe" : false));

  useEffect(() => {
    const look = () =>
      void lockState().then((s) => {
        if (!s) return setLocked(false);
        setLockFlag(s.on);
        setLocked(s.locked && "yes");
      });
    look();
    return onShell("requital:lock", () => setLocked("yes"));
  }, []);

  // Nobody is signed in: there is nothing to cover, and the sign-in page asks for the password.
  const nobody = !loading && !user;
  useEffect(() => {
    if (locked && nobody) void lockDone();
  }, [locked, nobody]);
  // Drawn: the phone may show the page again.
  const drawn = locked && !nobody;
  useEffect(() => {
    if (drawn) void lockShown();
  }, [drawn]);

  if (!drawn) return null;
  return <LockScreen sure={locked === "yes"} onOpen={() => setLocked(false)} />;
}

function LockScreen({ sure, onOpen }: { sure: boolean; onOpen: () => void }) {
  const { user, logout } = useAuth();
  const [typing, setTyping] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(onOpen);
  useEffect(() => {
    opened.current = onOpen;
  }, [onOpen]);

  const ask = useCallback(async () => {
    setProblem(null);
    const answer = await lockOpen("Open Requital");
    if (answer?.result === "ok") return opened.current();
    if (answer?.result === "cancel") return;
    setTyping(true);
    if (answer?.result === "locked") setProblem("Too many tries. Use your password");
  }, []);
  // Asked by itself once; after that it takes a tap.
  useEffect(() => {
    if (!sure) return;
    box.current?.focus({ preventScroll: true });
    void Promise.resolve().then(ask);
  }, [sure, ask]);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await confirmPassword(password);
      await lockDone();
      opened.current();
    } catch (err) {
      setProblem(isNoAnswer(err) ? "No connection. Use your fingerprint or face, or try again" : err instanceof Error ? err.message : "That did not work. Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Requital is locked" data-app-lock className="fixed inset-0 z-[200] flex flex-col overflow-y-auto bg-white px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] outline-none dark:bg-zinc-950">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center text-center">
        <RequitalLogo variant="wordmark-r" className="h-[26px]" />
        <h1 className={`mt-8 text-2xl font-bold ${TITLE}`}>Requital is locked</h1>
        <p className={`mt-1 text-base ${SOFT}`}>{user ? `Signed in as ${user.name}` : "Opening"}</p>
        {problem && (
          <p role="alert" className="mt-4 text-[15px] font-semibold text-danger-text dark:text-red-300">
            {problem}
          </p>
        )}
      </div>
      <div className="mx-auto w-full max-w-sm space-y-3">
        {typing ? (
          <form onSubmit={(e) => void check(e)} className="space-y-3">
            <input
              autoFocus
              type="password"
              autoComplete="current-password"
              aria-label="Your Requital password"
              placeholder="Your Requital password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`h-14 w-full rounded-[18px] border border-border bg-white px-4 text-base dark:border-white/15 dark:bg-zinc-900 ${TITLE}`}
            />
            <button type="submit" disabled={busy || !password} className={MAIN}>
              {busy && <Spinner />}
              Open
            </button>
            <button type="button" onClick={() => void ask()} className={PLAIN}>
              <Fingerprint className="size-5" aria-hidden="true" />
              Use fingerprint or face
            </button>
          </form>
        ) : (
          <>
            <button type="button" onClick={() => void ask()} className={MAIN}>
              <Fingerprint className="size-6" aria-hidden="true" />
              Open
            </button>
            <button type="button" onClick={() => setTyping(true)} className={PLAIN}>
              Use password
            </button>
          </>
        )}
        <button type="button" disabled={busy} onClick={() => void logout().catch(() => setProblem("No connection. You are still signed in"))} className={`min-h-12 w-full cursor-pointer text-[15px] font-semibold ${SOFT}`}>
          Sign out
        </button>
      </div>
    </div>
  );
}

/** The switch. Not there in a browser, or on a phone with no fingerprint or face reader. */
export function AppLockRow() {
  const { state, turn } = useLockSetting(useIsApp());
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!state || state.can === "no") return null;
  return (
    <SwitchRow
      icon={Fingerprint}
      title="Fingerprint or face to open the app"
      text={state.can === "none" && !state.on ? "Set one up in your phone's settings first" : "Asked when the app opens, and after 5 minutes away. Your password always works too"}
      on={state.on}
      disabled={busy || (state.can === "none" && !state.on)}
      onChange={(on) => {
        setBusy(true);
        void turn(on)
          .then((r) => r === "locked" && toast("Too many tries. Wait a moment and try again", "error"))
          .finally(() => setBusy(false));
      }}
    />
  );
}
