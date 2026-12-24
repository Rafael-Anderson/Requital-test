"use client";

// Fingerprint or face before the app shows anything: the person's own choice, off by
// default. The phone keeps the switch; this copy only lets the page draw its lock at once.
import { useCallback, useEffect, useState } from "react";
import { lockSet, lockState, onPhone, type LockState } from "./native";

const FLAG = "requital_lock";
export const lockFlag = () => {
  try {
    return localStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
};
export const setLockFlag = (on: boolean) => {
  try {
    if (on) localStorage.setItem(FLAG, "1");
    else localStorage.removeItem(FLAG);
  } catch {
    // The phone still knows; the lock is then drawn a moment later.
  }
};

export function useLockSetting(app: boolean) {
  const [state, setState] = useState<LockState | null>(null);
  useEffect(() => {
    if (!app) return;
    const read = () => void lockState().then(setState);
    read();
    return onPhone("resume", read);
  }, [app]);
  const turn = useCallback(async (on: boolean) => {
    const answer = await lockSet(on, "Lock Requital with this");
    const now = await lockState();
    setLockFlag(now?.on === true);
    setState(now);
    return answer?.result ?? "cancel";
  }, []);
  return { state, turn };
}
