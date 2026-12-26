"use client";

import { getCartNames } from "./api";
import { useLanguage } from "./i18n";
import { inEnglish, type Say } from "./i18n/text";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { track } from "./analytics";

export interface CartItem {
  productId: number;
  // Set only for a variant-bearing product — two different variants of the
  // same product are distinct cart lines (see addItemToState's match key).
  variantId?: number;
  variantLabel?: string;
  name: string;
  price: number;
  thumbnail: string;
  quantity: number;
  maxStock: number | null; // null = unlimited (not stock-tracked)
  // The product's tax rate at the time it went in the cart, for the checkout
  // quote only (lib/order-tax.ts). The server re-resolves it at order creation
  // and its number is the one charged. Optional: a cart persisted in
  // localStorage before this field existed has no rate on its lines.
  taxRate?: number;
  // Gift Cards — when true, `price` IS the denomination/custom amount the
  // shopper picked (not a catalog price), and checkout sends it back as
  // this line's giftCardAmount rather than leaving it off the payload — see
  // useCheckoutForm.ts's items mapping.
  isGiftCard?: boolean;
  // Optional note the customer typed on the product page ("no card,
  // please") — carried through to order placement as this line's
  // orderitem.note, staff-facing display only.
  note?: string;
  // Which language `name` and `variantLabel` are in. Absent = English.
  language?: "ar";
}

export interface CartState {
  outletId: number | null;
  items: CartItem[];
  // Applied promo code, carried from cart to checkout the same way items
  // are (persisted in the same localStorage blob) — the actual discount
  // amount is never trusted client-side; checkout re-validates and the
  // server atomically claims it at order-creation time.
  discountCode: string | null;
  // Same persistence/trust shape as discountCode — the remaining balance
  // shown at checkout is only ever the result of the most recent live
  // GiftCardsService.validateCode call, never trusted from here, and the
  // actual draw-down happens server-side inside the order transaction.
  giftCardCode: string | null;
  // The note for the shop, when the theme lets shoppers write one.
  note?: string;
}

interface CartContextValue {
  outletId: number | null;
  items: CartItem[];
  discountCode: string | null;
  giftCardCode: string | null;
  subtotal: number;
  count: number;
  // Adding from a different outlet than the cart currently holds clears it
  // first — stock/price context doesn't carry over between outlets.
  addItem: (item: Omit<CartItem, "quantity">, quantity: number, outletId: number) => void;
  setQuantity: (productId: number, quantity: number, variantId?: number) => void;
  removeItem: (productId: number, variantId?: number) => void;
  setDiscountCode: (code: string | null) => void;
  setGiftCardCode: (code: string | null) => void;
  note: string;
  setNote: (note: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function storageKey(shopSlug: string) {
  return `requital_storefront_cart:${shopSlug}`;
}

// Order size limits, hand-mirrored from backend/src/common/order-limits.ts (the
// apps share no code; change both together). The server refuses a larger order
// with a 400, so the cart never lets the shopper build one.
export const MAX_LINE_QUANTITY = 999;
export const MAX_ORDER_LINES = 100;
export const MAX_ORDER_UNITS = 1000;
export const MAX_GIFT_CARD_UNITS = 20;
// Same as cartNote in backend create-public-order.dto.ts.
export const MAX_CART_NOTE = 500;

type LineRef = Pick<CartItem, "productId" | "variantId" | "isGiftCard" | "maxStock">;

// The most one line may hold given everything else in the cart. `orderMax` is
// the order-size ceiling alone (stock ignored), `max` also honours stock, and
// `message` names the order-size ceiling when that is what stops the shopper
// (null when stock is the tighter limit: the stock note already says so).
export function lineAllowance(
  items: CartItem[],
  line: LineRef,
  t: Say = inEnglish,
): { max: number; orderMax: number; message: string | null } {
  let units = 0;
  let giftCards = 0;
  for (const i of items) {
    if (i.productId === line.productId && i.variantId === line.variantId) continue;
    units += i.quantity;
    if (i.isGiftCard) giftCards += i.quantity;
  }
  const byUnits = MAX_ORDER_UNITS - units;
  const byGift = line.isGiftCard ? MAX_GIFT_CARD_UNITS - giftCards : Infinity;
  const orderMax = Math.max(0, Math.min(MAX_LINE_QUANTITY, byUnits, byGift));
  const stock = line.maxStock ?? Infinity;
  const message =
    orderMax >= stock
      ? null
      : byGift <= Math.min(MAX_LINE_QUANTITY, byUnits)
        ? t("Maximum {n} gift cards per order", { n: MAX_GIFT_CARD_UNITS })
        : byUnits < MAX_LINE_QUANTITY
          ? t("Maximum {n} items per order", { n: MAX_ORDER_UNITS })
          : t("Maximum {n} per order", { n: MAX_LINE_QUANTITY });
  return { max: Math.min(stock, orderMax), orderMax, message };
}

// A cart saved before these limits existed may be over them. Clamp it (never
// drop it wholesale, never leave a state the server would refuse): keep the
// first lines in order, cut each to what still fits. Stock is deliberately not
// applied here: the stored maxStock is only as fresh as the last add.
export function clampCartState(state: CartState): CartState {
  const kept: CartItem[] = [];
  for (const line of state.items.slice(0, MAX_ORDER_LINES)) {
    const quantity = Math.min(line.quantity, lineAllowance(kept, line).orderMax);
    if (quantity > 0) kept.push(quantity === line.quantity ? line : { ...line, quantity });
  }
  const unchanged = kept.length === state.items.length && kept.every((k, i) => k === state.items[i]);
  return unchanged ? state : { ...state, items: kept };
}

// Two different variants of the same product are distinct cart lines — this
// is the match key used everywhere an item needs to be found/updated.
// undefined variantId (a non-variant product) matches only itself, same as
// before this field existed.
function sameLine(item: { productId: number; variantId?: number }, productId: number, variantId?: number): boolean {
  return item.productId === productId && item.variantId === variantId;
}

// Pure state transitions, extracted so the add/remove/quantity-clamping
// logic (the actual bug-prone part) is testable without rendering React —
// same rationale as lib/color-contrast.ts staying a plain function.
export function addItemToState(
  state: CartState,
  item: Omit<CartItem, "quantity">,
  quantity: number,
  outletId: number,
): CartState {
  // Adding from a different outlet than the cart currently holds clears it
  // first — stock/price context doesn't carry over between outlets.
  const items = state.outletId !== null && state.outletId !== outletId ? [] : state.items;
  const existing = items.find((i) => sameLine(i, item.productId, item.variantId));
  const cap = lineAllowance(items, item).max;
  if (existing) {
    // A gift card product has no variants to key a second, independently-
    // priced line off — re-adding it at a *different* chosen amount
    // replaces the line's price/quantity rather than merging quantities at
    // the original (now stale) amount, which would silently keep charging
    // whichever amount was picked first. Same amount re-added still just
    // increments quantity, same as any other product.
    if (item.isGiftCard && existing.price !== item.price) {
      return {
        ...state,
        outletId,
        items: items.map((i) =>
          sameLine(i, item.productId, item.variantId) ? { ...i, ...item, quantity: Math.min(quantity, cap) } : i,
        ),
      };
    }
    const nextQty = Math.min(existing.quantity + quantity, cap);
    return {
      ...state,
      outletId,
      items: items.map((i) =>
        sameLine(i, item.productId, item.variantId) ? { ...i, quantity: nextQty, note: item.note ?? i.note } : i,
      ),
    };
  }
  // A new line past the line limit, or with no room left, is not added.
  if (items.length >= MAX_ORDER_LINES || cap <= 0) return { ...state, outletId, items };
  return { ...state, outletId, items: [...items, { ...item, quantity: Math.min(quantity, cap) }] };
}

export function setQuantityInState(
  state: CartState,
  productId: number,
  quantity: number,
  variantId?: number,
): CartState {
  return {
    ...state,
    items:
      quantity <= 0
        ? state.items.filter((i) => !sameLine(i, productId, variantId))
        : state.items.map((i) =>
            sameLine(i, productId, variantId) ? { ...i, quantity: Math.min(quantity, lineAllowance(state.items, i).max) } : i,
          ),
  };
}

export function removeItemFromState(state: CartState, productId: number, variantId?: number): CartState {
  return { ...state, items: state.items.filter((i) => !sameLine(i, productId, variantId)) };
}

type CartNames = Awaited<ReturnType<typeof getCartNames>>;

// The cart remembers names as they were on the product page. After a switch of language
// they are asked for again; a product the shop no longer has keeps its old name.
export function renameInState(state: CartState, names: CartNames, language: "en" | "ar"): CartState {
  const products = new Map(names.products.map((p) => [p.id, p.name]));
  const variants = new Map(names.variants.map((v) => [v.id, v.label]));
  return {
    ...state,
    items: state.items.map((item) => ({
      ...item,
      name: products.get(item.productId) ?? item.name,
      variantLabel: (item.variantId && variants.get(item.variantId)) || item.variantLabel,
      language: language === "ar" ? "ar" : undefined,
    })),
  };
}

export function CartProvider({ shopSlug, children }: { shopSlug: string; children: React.ReactNode }) {
  const [state, setState] = useState<CartState>({ outletId: null, items: [], discountCode: null, giftCardCode: null });
  const [loaded, setLoaded] = useState(false);
  // Latest state for callbacks that need to read it without re-creating
  // themselves (removeItem's analytics event needs the line being removed).
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey(shopSlug));
      if (raw) {
        const parsed = JSON.parse(raw) as CartState;
        // A cart saved before discountCode/giftCardCode existed parses
        // without those keys — default them rather than carrying an
        // undefined field through state.
        setState(
          clampCartState({ ...parsed, discountCode: parsed.discountCode ?? null, giftCardCode: parsed.giftCardCode ?? null }),
        );
      }
    } catch {
      // corrupt/blocked storage — start with an empty cart rather than crash
    }
    setLoaded(true);
  }, [shopSlug]);

  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem(storageKey(shopSlug), JSON.stringify(state));
  }, [shopSlug, state, loaded]);

  const language = useLanguage();
  const otherLanguage = state.items.filter((i) => (i.language ?? "en") !== language);
  const productIds = otherLanguage.map((i) => i.productId).join(",");
  const variantIds = otherLanguage.flatMap((i) => i.variantId ?? []).join(",");
  useEffect(() => {
    if (!productIds) return;
    let live = true;
    getCartNames(shopSlug, productIds, variantIds)
      .then((names) => {
        if (live) setState((prev) => renameInState(prev, names, language));
      })
      .catch(() => {}); // the names stay as they were
    return () => {
      live = false;
    };
  }, [shopSlug, language, productIds, variantIds]);

  // Every add-to-cart surface (PDP, quick add, add-on prompt, ...) funnels through
  // here, so this is the one place the analytics event is raised. track() is a
  // no-op without consent. Outside the state updater on purpose: an updater must
  // stay pure (React may run it twice).
  const addItem = useCallback<CartContextValue["addItem"]>((item, quantity, outletId) => {
    const named = language === "ar" ? { ...item, language } : item;
    setState((prev) => addItemToState(prev, named, quantity, outletId));
    track("add_to_cart", {
      items: [{ id: item.productId, name: item.name, price: item.price, quantity, variant: item.variantLabel }],
    });
  }, [language]);

  const setQuantity = useCallback((productId: number, quantity: number, variantId?: number) => {
    setState((prev) => setQuantityInState(prev, productId, quantity, variantId));
  }, []);

  const removeItem = useCallback((productId: number, variantId?: number) => {
    const line = stateRef.current.items.find((i) => sameLine(i, productId, variantId));
    if (line) {
      track("remove_from_cart", {
        items: [{ id: line.productId, name: line.name, price: line.price, quantity: line.quantity, variant: line.variantLabel }],
      });
    }
    setState((prev) => removeItemFromState(prev, productId, variantId));
  }, []);

  const setDiscountCode = useCallback((code: string | null) => {
    setState((prev) => ({ ...prev, discountCode: code }));
  }, []);

  const setGiftCardCode = useCallback((code: string | null) => {
    setState((prev) => ({ ...prev, giftCardCode: code }));
  }, []);

  const setNote = useCallback((note: string) => {
    setState((prev) => ({ ...prev, note: note.slice(0, MAX_CART_NOTE) }));
  }, []);

  const clear = useCallback(
    () => setState({ outletId: null, items: [], discountCode: null, giftCardCode: null }),
    [],
  );

  const subtotal = useMemo(
    () => state.items.reduce((sum, i) => sum + i.price * i.quantity, 0),
    [state.items],
  );
  const count = useMemo(() => state.items.reduce((sum, i) => sum + i.quantity, 0), [state.items]);

  return (
    <CartContext.Provider
      value={{
        outletId: state.outletId,
        items: state.items,
        discountCode: state.discountCode,
        giftCardCode: state.giftCardCode,
        subtotal,
        count,
        addItem,
        setQuantity,
        removeItem,
        setDiscountCode,
        setGiftCardCode,
        note: state.note ?? "",
        setNote,
        clear,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
