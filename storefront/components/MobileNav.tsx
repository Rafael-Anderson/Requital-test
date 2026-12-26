"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useIsClient } from "@/lib/use-is-client";
import Link from "next/link";
import { Menu as MenuIcon, X, ChevronDown, Home, Search, ShoppingCart, User, Store } from "lucide-react";
import { useShop } from "@/lib/shop-context";
import { useCart } from "@/lib/cart";
import { useCartDrawer } from "@/lib/cart-drawer";
import { useAuth } from "@/lib/auth";
import { getMenu, listCollections } from "@/lib/api";
import { OPEN_SEARCH_EVENT, useMobileNav } from "@/lib/mobile-nav";
import { useDialogBehavior } from "@/lib/use-dialog-behavior";
import { iconStyleProps } from "@/lib/icon-style";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import type { MenuItem } from "@/lib/types";
import type { MobileNavMode } from "@/lib/theme-config-types";
import { useT } from "@/lib/i18n";
import LanguageSwitch from "./LanguageSwitch";

const EDGE_ZONE_PX = 24;
const SWIPE_THRESHOLD_PX = 40;

// The menu lives at the start of the line: the left edge in English, the right one in Arabic.
// 1 when moving right opens it, -1 when moving left does.
const forward = () => (document.documentElement.dir === "rtl" ? -1 : 1);

interface FlatLink {
  id: number | string;
  label: string;
  href: string;
}

// DROPDOWN/MEGA items both flatten to a simple link list under one <details>
// accordion — a MEGA item's columns lose their grouping here (there's no
// room for named columns in a phone-width drawer/overlay), same
// simplification the desktop MegaMenuPanel's own "mobile mega-menu" comment
// in MenuBar.tsx already accepts for narrow viewports.
function flattenLinks(item: MenuItem, shopBasePath: string): FlatLink[] {
  if (item.type === "DROPDOWN") {
    return item.collections
      .filter((c) => c.collection)
      .map((c) => ({ id: c.collectionId, label: c.collection!.name, href: `${shopBasePath}/collections/${c.collection!.slug}` }));
  }
  if (item.type === "MEGA") {
    return item.columns.flatMap((col) =>
      col.links.map((l) => ({
        id: l.id,
        label: l.label,
        href:
          l.linkType === "COLLECTION" && l.collection
            ? `${shopBasePath}/collections/${l.collection.slug}`
            : l.linkType === "PRODUCT" && l.product
              ? `${shopBasePath}/products/${l.product.slug}`
              : (l.customUrl ?? "#"),
      })),
    );
  }
  return [];
}

// Same accordion renderer for drawer and fullscreen — fullscreen has more
// room but there's no correctness reason to build a second, flat-only
// variant just for that; a native <details> works fine either way.
function MenuItemRow({ item, shopBasePath, onNavigate }: { item: MenuItem; shopBasePath: string; onNavigate: () => void }) {
  if (item.type === "LINK") {
    if (!item.collection) return null;
    return (
      <Link href={`${shopBasePath}/collections/${item.collection.slug}`} onClick={onNavigate} className="block px-4 py-3 text-base border-b border-current/10">
        {item.label}
      </Link>
    );
  }
  const links = flattenLinks(item, shopBasePath);
  return (
    <details className="group border-b border-current/10">
      <summary className="flex items-center justify-between px-4 py-3 text-base cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {item.label}
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="pb-2">
        {links.map((l) => (
          <Link key={l.id} href={l.href} onClick={onNavigate} className="block px-6 py-3 text-sm opacity-80">
            {l.label}
          </Link>
        ))}
      </div>
    </details>
  );
}

// The hamburger. Rendered IN the header row by ThemeDrivenHeader (not floated over it: a fixed
// button at the top-left sat on top of the logo on every phone), under md only. It shares its open
// state with <MobileNav> through lib/mobile-nav.tsx.
export function MobileNavTrigger() {
  const t = useT();
  const { shop } = useShop();
  const { open, setOpen, triggerRef } = useMobileNav();
  return (
    <button
      ref={triggerRef}
      type="button"
      data-preview-live
      onClick={() => setOpen(true)}
      aria-label={t("Open menu")}
      aria-haspopup="dialog"
      aria-expanded={open}
      className="tap flex items-center justify-center size-9 shrink-0 rounded-full hover:bg-mouse-over/10 transition-colors cursor-pointer md:hidden"
    >
      <MenuIcon className="size-5" {...iconStyleProps(shop?.iconStyle, 1.75)} />
    </button>
  );
}

// C2 — the storefront's first real mobile nav. Mounted only when
// header.settings.mobileNav is 'drawer'|'bottom-bar'|'fullscreen'
// (ShopLayoutClient gates it before mounting at all — unset/'scroll' never
// even renders this component, so MenuBar.tsx's horizontal-scroll row stays
// completely untouched). Deliberately its own file/component rather than a
// branch inside MenuBar: 'scroll' needs zero new code path to stay
// byte-identical, and 'bottom-bar' has no menu-item fetch or hamburger at
// all — structurally different from 'drawer'/'fullscreen', not a natural
// fit inside MenuBar's existing hover-based desktop logic.
export default function MobileNav({ mode }: { mode: Exclude<MobileNavMode, "scroll"> }) {
  const t = useT();
  const isClient = useIsClient();
  const { shop, shopSlug, shopBasePath, previewToken } = useShop();
  const { count } = useCart();
  const { openDrawer } = useCartDrawer();
  const { customer } = useAuth();
  const reducedMotion = useReducedMotion();
  const [items, setItems] = useState<MenuItem[] | null>(null);
  // No menu configured: the same fallback MenuBar shows, the top-level collections.
  const [fallbackLinks, setFallbackLinks] = useState<FlatLink[]>([]);
  const { open, setOpen, triggerRef } = useMobileNav();
  const panelRef = useRef<HTMLDivElement>(null);

  // bottom-bar has no hamburger-triggered panel and no menu-item fetch — its
  // 5 destinations are fixed, not merchant-configured links.
  useEffect(() => {
    if (mode === "bottom-bar") return;
    getMenu(shopSlug, previewToken)
      .then((menu) => {
        setItems(menu);
        if (menu.length > 0) return;
        return listCollections(shopSlug, previewToken).then((all) =>
          setFallbackLinks(
            all
              .filter((c) => c.parentCollectionId === null)
              .map((c) => ({ id: c.id, label: c.name, href: `${shopBasePath}/collections/${c.slug}` })),
          ),
        );
      })
      .catch(() => setItems([]));
  }, [mode, shopSlug, previewToken, shopBasePath]);

  // The bottom bar is a fixed 3.5rem strip under md. Other fixed bottom
  // elements (WhatsApp, floating buttons, back-to-top, the PDP add-to-cart bar)
  // stack above it through --bottom-nav-h, which globals.css sets from this
  // attribute only below md (where the bar is shown).
  useEffect(() => {
    if (mode !== "bottom-bar") return;
    document.documentElement.setAttribute("data-bottom-nav", "");
    return () => document.documentElement.removeAttribute("data-bottom-nav");
  }, [mode]);

  // Escape, focus trap, focus in/out and page scroll lock (shared with the cart drawer).
  useDialogBehavior({
    open: mode !== "bottom-bar" && open,
    onClose: () => setOpen(false),
    containerRef: panelRef,
    returnFocusRef: triggerRef,
  });

  // Discrete threshold swipe-from-edge to open — 'drawer' only (a closed
  // fullscreen overlay has no edge affordance to swipe from). Tracks on
  // `document` rather than a single element (no concrete draggable element
  // exists yet while closed) — same "capture the gesture immediately,
  // track delta, threshold-gate real drag vs. a tap/scroll" shape
  // PreviewInteraction.tsx uses, adapted since there's no element to call
  // setPointerCapture on here. No live drag-follow — the CSS transition
  // handles the animation once the threshold is crossed.
  useEffect(() => {
    if (mode !== "drawer" || open) return;
    let tracking = false;
    let startX = 0;
    let startY = 0;
    function onDown(e: PointerEvent) {
      const fromEdge = forward() > 0 ? e.clientX : window.innerWidth - e.clientX;
      if (fromEdge > EDGE_ZONE_PX) return;
      tracking = true;
      startX = e.clientX;
      startY = e.clientY;
    }
    function onMove(e: PointerEvent) {
      if (!tracking) return;
      const dx = (e.clientX - startX) * forward();
      const dy = e.clientY - startY;
      if (Math.abs(dx) > Math.abs(dy) * 1.5 && dx > SWIPE_THRESHOLD_PX) {
        setOpen(true);
        tracking = false;
      }
    }
    function endTrack() {
      tracking = false;
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", endTrack);
    document.addEventListener("pointercancel", endTrack);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", endTrack);
      document.removeEventListener("pointercancel", endTrack);
    };
  }, [mode, open]);

  // Swipe the panel back off-screen to close (drawer and fullscreen both).
  //
  // Deliberately does NOT call setPointerCapture on pointerdown, unlike
  // PreviewInteraction.tsx's own drag handler. Found via the scratch-shop
  // Playwright pass (real Chromium), not caught by the jsdom-based unit
  // test: capturing the pointer immediately, on a panel that CONTAINS real
  // interactive children (the Close button, menu links), suppresses the
  // browser's synthesized "click" event on those children entirely —
  // Chromium retargets the captured pointerup to the capturing element,
  // and when the down/up targets then disagree it never synthesizes a
  // click on the original target. jsdom has no setPointerCapture at all,
  // so this never manifested in the unit test. PreviewInteraction.tsx's
  // draggable elements don't have this problem: they route clicks through
  // a separate document-level capture-phase listener, not a child's own
  // onClick. Fix: only capture once real horizontal movement confirms an
  // actual swipe, never on a plain tap/click (which releases before any
  // movement) — capture is then irrelevant to that click's own event.
  function handlePanelPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const el = panelRef.current;
    if (!el) return;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let captured = false;
    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      const dx = (ev.clientX - startX) * forward();
      const dy = ev.clientY - startY;
      if (!captured && Math.abs(dx) > 10) {
        // jsdom (unit tests) has no setPointerCapture — the optional call
        // keeps this file testable without a jsdom-specific workaround.
        el!.setPointerCapture?.(pointerId);
        captured = true;
      }
      if (Math.abs(dx) > Math.abs(dy) * 1.5 && dx < -SWIPE_THRESHOLD_PX) {
        setOpen(false);
        cleanup();
      }
    }
    function cleanup() {
      // Non-null assertions: TS doesn't carry the `if (!el) return` guard's
      // narrowing into a nested function declaration's body (a known
      // control-flow-analysis limitation, not a real nullability risk here
      // — el is a const captured by closure, never reassigned).
      el!.removeEventListener("pointermove", onMove);
      el!.removeEventListener("pointerup", cleanup);
      el!.removeEventListener("pointercancel", cleanup);
    }
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", cleanup);
    el.addEventListener("pointercancel", cleanup);
  }

  if (mode === "bottom-bar") {
    const accountHref = customer ? `${shopBasePath}/account` : `${shopBasePath}/account/login`;
    const tabClass = "flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-xs";
    return (
      <nav
        aria-label={t("Mobile navigation")}
        className="fixed bottom-[var(--cookie-banner-h,0px)] inset-x-0 z-30 h-[var(--bottom-nav-h,3.5rem)] pb-[env(safe-area-inset-bottom)] flex items-stretch border-t border-stroke bg-header text-header-fg md:hidden"
      >
        <Link href={shopBasePath || "/"} className={tabClass}>
          <Home className="size-5" />
          {t("Home")}
        </Link>
        {/* No dedicated all-products/collections-index page exists in this
            app today (only collections/[slug] and products/[slug]) — Shop
            lands on the homepage, the closest existing browse destination.
            Update this href if an all-products page is ever added. */}
        <Link href={shopBasePath || "/"} className={tabClass}>
          <Store className="size-5" />
          {t("Shop")}
        </Link>
        {/* Opens the header's own search (SearchBar listens for this event). This button used to
            toggle a panel that bottom-bar mode never renders, so it did nothing. */}
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT))} className={`${tabClass} cursor-pointer`}>
          <Search className="size-5" />
          {t("Search")}
        </button>
        <button type="button" onClick={openDrawer} data-fly-to-cart-target className={`${tabClass} relative cursor-pointer`}>
          <ShoppingCart className="size-5" />
          {count > 0 && (
            <span className="absolute top-0.5 end-1/2 translate-x-3 rtl:-translate-x-3 flex items-center justify-center min-w-4.5 h-4.5 px-1 rounded-full bg-accent text-accent-foreground text-xs font-medium">
              {count}
            </span>
          )}
          {t("Cart")}
        </button>
        <Link href={accountHref} className={tabClass}>
          <User className="size-5" />
          {t("Account")}
        </Link>
      </nav>
    );
  }

  const transitionClass = reducedMotion ? "" : "transition-transform duration-300 ease-out";
  const backdropTransitionClass = reducedMotion ? "" : "transition-opacity duration-300";
  const panelTransform =
    mode === "fullscreen"
      ? open
        ? "translate-y-0"
        : "-translate-y-full"
      : open
        ? "translate-x-0"
        : "-translate-x-full rtl:translate-x-full";
  const panelPositionClass = mode === "fullscreen" ? "inset-0" : "inset-y-0 start-0 w-[82vw] max-w-sm";

  return (
    <>
      {isClient && createPortal(
        <div className={`fixed inset-0 z-40 md:hidden ${open ? "" : "pointer-events-none"}`}>
          <div
            onClick={() => setOpen(false)}
            className={`absolute inset-0 bg-black/40 ${backdropTransitionClass} ${open ? "opacity-100" : "opacity-0"}`}
          />
          <div
            ref={panelRef}
            onPointerDown={handlePanelPointerDown}
            aria-label={t("Menu")}
            // The panel stays mounted at all times (so the CSS transition
            // plays on close, not just open). While closed it is `inert`:
            // its links and Close button leave the tab order and the
            // accessibility tree (before, a keyboard user tabbed into an
            // invisible off-screen menu). role/aria-modal only apply while open.
            inert={!open}
            {...(open ? { role: "dialog", "aria-modal": true } : {})}
            className={`absolute ${panelPositionClass} bg-header text-header-fg ${open ? "shadow-xl" : ""} overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] ${transitionClass} ${panelTransform}`}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-current/10">
              <span className="text-sm font-semibold">{t("Menu")}</span>
              <button type="button" data-autofocus data-preview-live onClick={() => setOpen(false)} aria-label={t("Close menu")} className="tap flex items-center justify-center size-10 rounded-full">
                <X className="size-5" />
              </button>
            </div>
            {(items ?? []).map((item) => (
              <MenuItemRow key={item.id} item={item} shopBasePath={shopBasePath} onNavigate={() => setOpen(false)} />
            ))}
            {items !== null && items.length === 0 &&
              fallbackLinks.map((l) => (
                <Link key={l.id} href={l.href} onClick={() => setOpen(false)} className="block px-4 py-3 text-base border-b border-current/10">
                  {l.label}
                </Link>
              ))}
            {shop?.arabic && (
              <div className="px-4 py-2">
                <Link
                  href={customer ? `${shopBasePath}/account` : `${shopBasePath}/account/login`}
                  onClick={() => setOpen(false)}
                  className="tap flex items-center gap-2 py-3 text-base"
                >
                  <User className="size-4 shrink-0" aria-hidden="true" />
                  {customer ? t("Account") : t("Sign in")}
                </Link>
                <LanguageSwitch row className="tap text-base" />
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
