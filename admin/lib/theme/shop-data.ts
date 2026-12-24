"use client";

// The shop's collections, products and brands, for the pickers of the theme builder. Loaded once for
// the page, however many pickers are open.
import { useSyncExternalStore } from "react";
import { listBrands, listCollections, listProducts, listThemeTemplates } from "@/lib/api";
import type { Brand, Collection, Product, ThemeTemplateMeta } from "@/lib/types";

function store<T>(load: () => Promise<T[]>) {
  let data: T[] | null = null;
  let started = false;
  const none: T[] = [];
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    if (!started) {
      started = true;
      load()
        .then((rows) => (data = rows))
        // Next time something opens a picker it tries again.
        .catch(() => (started = false))
        .finally(() => listeners.forEach((l) => l()));
    }
    return () => {
      listeners.delete(fn);
      // Leaving the builder forgets the lists, so new products show up on the next visit.
      if (listeners.size === 0) [data, started] = [null, false];
    };
  };
  return () => useSyncExternalStore(subscribe, () => data ?? none, () => none);
}

export const useCollections: () => Collection[] = store(listCollections);
export const useProducts: () => Product[] = store(() => listProducts());
export const useBrands: () => Brand[] = store(listBrands);
export const useTemplates: () => ThemeTemplateMeta[] = store(listThemeTemplates);
