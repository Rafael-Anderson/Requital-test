"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { getShopBasics, listShopUsers } from "@/lib/api";
import { canOpen } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import { books, HOME, type BookState } from "@/lib/books";
import { useLoad } from "@/lib/useBuying";

// Does this shop have the books, and may this person see them? False until the shop has
// answered.
export function useBooksOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const allowed = canOpen(user, HOME);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getShopBasics()
      .then((s) => live && setOn(s.books === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [allowed]);
  return allowed && on;
}

// The layout of the Money pages loads the state once; they only open when the books run.
export const BooksContext = createContext<{ state: BookState; reload: () => void } | null>(null);
export function useBooks() {
  const c = useContext(BooksContext);
  if (!c) throw new Error("Only inside the Money pages");
  return c;
}

export const useLabels = () => useLoad(books.labels, "labels");
export const useAccounts = () => useLoad(() => books.accounts(), "accounts").data?.items ?? null;
export const useTeam = () => useLoad(listShopUsers, "team").data;

// Debit, credit and account codes, for who reads them. It stays as this device left it.
const KEY = "requital.accountant";
const listeners = new Set<() => void>();
const listen = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const read = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
export function useAccountantView(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(listen, read, () => false);
  return [
    on,
    (next) => {
      try {
        localStorage.setItem(KEY, next ? "1" : "0");
      } catch {
        // Private windows may refuse it; the switch then does nothing.
      }
      listeners.forEach((l) => l());
    },
  ];
}
