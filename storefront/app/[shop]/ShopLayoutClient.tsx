"use client";

import { useEffect, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { useParams, usePathname, useSelectedLayoutSegment } from "next/navigation";
import { ShopProvider, useShop } from "@/lib/shop-context";
import { CartProvider, useCart } from "@/lib/cart";
import { AuthProvider, useAuth } from "@/lib/auth";
import { WishlistProvider } from "@/lib/wishlist";
import { CartDrawerProvider } from "@/lib/cart-drawer";
import { FlyToCartProvider } from "@/lib/fly-to-cart";
import { LanguageProvider, useT, type Language } from "@/lib/i18n";
import { businessName } from "@/lib/seo";
import MenuBar from "@/components/MenuBar";
import MobileNav from "@/components/MobileNav";
import { MobileNavProvider } from "@/lib/mobile-nav";
import { navMenuInHeaderRow } from "@/lib/header-rows";
import { useHeaderScrollState } from "@/lib/use-header-scroll-state";
import { headerOverlay } from "@/lib/header-overlay";
import TopBar from "@/components/TopBar";
import CartDrawer from "@/components/CartDrawer";
import StorefrontLoadingSkeleton from "@/components/StorefrontLoadingSkeleton";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import AnnouncementBar from "@/components/AnnouncementBar";
import Footer from "@/components/Footer";
import WhatsAppFloatingButton from "@/components/WhatsAppFloatingButton";
import FloatingCustomButtons from "@/components/FloatingCustomButtons";
import ScrollProgressBar from "@/components/ScrollProgressBar";
import DecorativeParallax from "@/components/DecorativeParallax";
import RouteTransition from "@/components/RouteTransition";
import CookieConsentBanner from "@/components/CookieConsentBanner";
import Analytics from "@/components/Analytics";
import WhenIdle from "@/components/WhenIdle";
import PreviewInteraction from "@/components/PreviewInteraction";
import PreviewSectionOutline from "@/components/PreviewSectionOutline";
import PreviewImageDragGuard from "@/components/PreviewImageDragGuard";
import type { Shop } from "@/lib/types";
import type { ShopInitialData } from "@/lib/shop-initial-data";
import type { HeaderScrollBehavior, MobileNavMode } from "@/lib/theme-config-types";
import StoreImage from "@/components/StoreImage";

// Whether the MenuBar row shows: a themed shop's own nav_menu header block
// visibility wins (set in the builder's Header tree node) *when that block
// actually exists* — falling back to the legacy shop.showCollectionMenu
// toggle both for a shop with no published new-system theme AND for one
// whose theme predates this block existing in DEFAULT_THEME_CONFIG (see
// backend constants.ts — every real theme created before nav_menu was added
// to the default header seed has no such block in its saved header.blocks
// at all, which used to read as "explicitly hidden" via .some() finding
// nothing, permanently hiding the menu for those shops regardless of what
// the merchant configured in the separate Menu Builder). Absence of the
// block is "no opinion," not "hidden" — only an existing block with
// visible: false is a real, merchant-made "hide this" choice.
function showMenuBar(shop: ReturnType<typeof useShop>["shop"], themeConfig: ReturnType<typeof useShop>["themeConfig"]) {
  const header = themeConfig?.header;
  const navBlock = header?.blocks.find((b) => b.type === "nav_menu");
  // Phase 3: nav_menu placed inside a header row renders inline there
  // (ThemeDrivenHeader) — the separate below-header bar must not also render.
  if (header && navMenuInHeaderRow(header.settings, header.blocks)) return false;
  if (navBlock) return navBlock.visible;
  return shop?.showCollectionMenu !== false;
}

// Lives on the nav_menu block's own settings (admin's NavElementSettings,
// ElementSettingsPanel.tsx) rather than a new header-level settings field —
// same reasoning as showMenuBar() above treating that block as the header's
// one style/visibility control point. Undefined (no block yet, or a block
// that predates this control) falls through to the existing bg-header
// class/color-scheme default, same "don't force a value onto shops that
// never touched this setting" pattern every other field on this block
// follows (see resolveNavElementStyle's own typeof guards).
function headerBackgroundColor(themeConfig: ReturnType<typeof useShop>["themeConfig"]): string | undefined {
  const navBlock = themeConfig?.header.blocks.find((b) => b.type === "nav_menu");
  const color = navBlock?.settings.headerBackgroundColor;
  return typeof color === "string" ? color : undefined;
}

// C1 — header.settings.separator: 'line' (absent/default, today's grey
// border-stroke or the theme-colour-aware color-mix above) | 'none' (drop
// the border entirely) | 'shadow' (a soft box-shadow instead of a border —
// for a header whose own background already reads as separated, e.g. a
// coloured band preset, where a hard line looks redundant).
function headerSeparatorStyle(themeConfig: ReturnType<typeof useShop>["themeConfig"], customHeaderBg: string | undefined) {
  const separator = (themeConfig?.header.settings.separator as string) || "line";
  if (separator === "none") return { className: "", style: {} as CSSProperties };
  if (separator === "shadow") {
    return { className: "", style: { boxShadow: "0 1px 0 0 rgba(0,0,0,0.06), 0 4px 12px -4px rgba(0,0,0,0.08)" } };
  }
  return {
    className: "border-b border-stroke",
    style: customHeaderBg ? { borderBottomColor: "color-mix(in srgb, currentColor 12%, transparent)" } : {},
  };
}

function Header() {
  const { shopSlug, shopBasePath, shop, themeConfig, previewMode } = useShop();
  const pathname = usePathname();
  const { count } = useCart();
  const { customer } = useAuth();
  const customHeaderBg = headerBackgroundColor(themeConfig);
  const separator = headerSeparatorStyle(themeConfig, customHeaderBg);
  // C1 — header.settings.announcementPosition: 'above' (absent/default,
  // today's position, before the logo/nav content) | 'below' (after the
  // nav, right above <main>) — still inside this <header> element (keeps it
  // part of sticky header chrome either way).
  const announcementBelow = themeConfig?.header.settings.announcementPosition === "below";
  // C2 — header.settings.mobileNav: 'scroll'/absent never mounts MobileNav
  // at all (zero DOM, zero fetch — MenuBar.tsx's horizontal-scroll row is
  // completely untouched, the byte-identical no-op path).
  const mobileNavMode = themeConfig?.header.settings.mobileNav as MobileNavMode | undefined;

  // §8.7 item 2 — header.settings.scrollBehavior. 'shrink'/'hide-on-scroll'/
  // 'reveal-on-hero' promote this whole <header> (announcement + top bar +
  // menu bar together) to sticky and own the hide/solid treatment HERE, not
  // in ThemeDrivenHeader.tsx — this element is where the header's real
  // opaque background lives (bg-header/customHeaderBg); ThemeDrivenHeader's
  // own inner div can't fake transparency on its own, since whatever shows
  // "through" it is just this same opaque ancestor. The plain 'sticky'
  // value (or the legacy bare `sticky` boolean) is untouched — it keeps
  // applying narrowly to ThemeDrivenHeader's own div only, exactly as
  // today, since that's meant to be a drop-in equivalent, not a redesign.
  const scrollBehavior = (themeConfig?.header.settings.scrollBehavior as HeaderScrollBehavior) || "";
  const transparentOnHero = !!themeConfig?.header.settings.transparentOnHero;
  const { hidden, solid } = useHeaderScrollState(scrollBehavior, transparentOnHero);
  const wholeHeaderSticky = scrollBehavior === "shrink" || scrollBehavior === "hide-on-scroll" || scrollBehavior === "reveal-on-hero";
  const isTransparent = scrollBehavior === "reveal-on-hero" && !solid;
  // "See-through over the photo": the header takes no room of its own, so the hero starts at the
  // very top of the page and shows through it.
  const overlay = headerOverlay(themeConfig, pathname === (shopBasePath || "/"));
  const onPhoto = overlay.active && isTransparent;

  const header = (
    // relative + z-30 gives the header its own stacking context so it
    // always paints above <main>'s content, regardless of DOM order — a
    // section using scroll-animation's opacity/transform (see globals.css's
    // theme-anim-* classes) creates ITS OWN stacking context too, and
    // without this the header (which had no z-index of its own, hence no
    // context) could end up painted underneath it, hiding MenuBar's hover
    // dropdown (z-20, scoped to its own parent) behind that section.
    <header
      {...(previewMode ? { "data-requital-section-id": "__header__" } : {})}
      className={`${wholeHeaderSticky && !overlay.active ? "sticky top-0" : "relative"} z-30 bg-header text-header-fg ${separator.className} ${hidden ? "theme-header-hidden" : ""}`}
      style={{
        backgroundColor: isTransparent ? "transparent" : customHeaderBg,
        ...(wholeHeaderSticky
          ? { transition: "background-color var(--motion-duration-base, 300ms) var(--motion-ease, ease), transform var(--motion-duration-base, 300ms) var(--motion-ease, ease)" }
          : {}),
        ...separator.style,
        ...(onPhoto ? { borderColor: "transparent", boxShadow: "none", ...(overlay.light ? { color: "#ffffff" } : null) } : null),
      }}
    >
      {!announcementBelow && <AnnouncementBar />}
      <TopBar shopSlug={shopSlug} shop={shop} customer={customer} count={count} overlay={onPhoto && overlay.light} />
      {showMenuBar(shop, themeConfig) &&
        // Over a photo a phone keeps one slim bar: the links are in the menu button beside the logo.
        (overlay.active && (mobileNavMode === "drawer" || mobileNavMode === "fullscreen") ? (
          <div className="max-md:hidden">
            <MenuBar />
          </div>
        ) : (
          <MenuBar />
        ))}
      {shop?.cartLayout === "drawer" && <CartDrawer />}
      {announcementBelow && <AnnouncementBar />}
      {mobileNavMode && mobileNavMode !== "scroll" && <MobileNav mode={mobileNavMode} />}
    </header>
  );
  return overlay.active ? <div className="sticky top-0 z-30 h-0">{header}</div> : header;
}

// Rendered instead of {children} for a shop that exists but hasn't been
// published yet (shop.published === false) — see backend
// PublicService.assertPublished. Every content endpoint (products,
// collections, checkout, ...) already 404s server-side for these shops
// regardless of what this page does; this is just the friendlier UI for
// that same gate, and — since {children} is never mounted in this branch —
// none of the page components underneath ever fire their data-fetching
// effects either.
function ComingSoon({ shop }: { shop: Shop }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center text-center">
      {shop.logoUrl && (
        <StoreImage sizes="192px" maxWidth={192} eager src={shop.logoUrl} alt={businessName(shop)} className="h-12 max-w-48 object-contain mb-4" />
      )}
      <h1 className="text-2xl font-semibold mb-2">{businessName(shop)}</h1>
      <p className="text-zinc-500">{t("This store is being set up and isn't open yet. Please check back soon.")}</p>
    </div>
  );
}

// The first focusable element on every storefront page: a keyboard or screen
// reader user can jump past the header and menu straight to the page content.
// Visually hidden until it receives focus (WCAG 2.4.1, Bypass Blocks).
function SkipToContent() {
  const t = useT();
  return (
    <a
      href="#main"
      data-skip-link
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:outline-2 focus:outline-offset-2"
    >
      {t("Skip to main content")}
    </a>
  );
}

// Already length/reject-list validated server-side at save time (see
// backend theme-config.validation.ts's assertValidCustomCss) — no
// client-side re-sanitization here beyond that.
function CustomCss() {
  const { themeConfig } = useShop();
  const css = themeConfig?.globalSettings.customCss.css;
  if (!css) return null;
  return <style>{css}</style>;
}

// No width/padding of its own — every page decides its own width via
// StorefrontPageShell (see that component), which is what lets a hero
// section render truly edge to edge while an account/checkout page still
// gets a sensibly capped, centered column. Previously a single blanket
// max-w-6xl wrapper here capped literally everything, including hero
// banners that should bleed to the viewport edge, while giving narrow forms
// no positioning of their own beyond hugging that box's left edge.
//
// previewMode bypasses the unpublished-shop gate below — a merchant setting
// up their first theme, before ever publishing, still needs to see it in
// the builder's live preview iframe (see PreviewFrame.tsx/shop-context.tsx).
// Every content endpoint this page's real children would call is still
// independently published-gated server-side (PublicService.assertPublished)
// regardless of what renders here, so this is purely a friendlier preview
// experience, not a new way to leak an unpublished shop's content.
// Route params whose server layer decides the HTTP status: [...rest] (the
// catch-all, which always calls notFound()) and the slug/brandId/type segments
// whose layouts call notFoundIfMissing (lib/not-found-gate.ts). Every route
// using one of these names MUST either throw synchronously or wrap its children
// in RenderWhenShopLoaded, because Body renders them while the shop loads.
const SSR_STATUS_PARAMS = ["rest", "slug", "brandId", "type"];

function Body({ children }: { children: React.ReactNode }) {
  const t = useT();
  const { shop, loading, previewMode, themeConfig } = useShop();
  const params = useParams();
  const screen = useSelectedLayoutSegment();
  const serverDecidesStatus = SSR_STATUS_PARAMS.some((k) => k in params);
  // C2 — reserve space for the fixed bottom-bar mobile nav so it never
  // overlaps the last bit of page content/footer.
  const bottomBarSpacing = themeConfig?.header.settings.mobileNav === "bottom-bar";

  // While the shop itself is still resolving, render ONLY the neutral
  // skeleton — never the branded chrome (TopBar/MenuBar), which at this
  // point has no shop/theme and would flash the raw slug text plus default
  // Requital iconography before the merchant's real theme loads.
  if (loading) {
    // Reached on the server only when app/[shop]/layout.tsx could NOT seed ShopProvider (a
    // failed theme/outlets fetch, an unpublished shop); a seeded provider is never loading, so
    // its pages and any notFound() they throw render in the server pass directly. Dropping
    // `children` here meant a notFound() thrown by the route was never seen by the server render
    // and every missing URL left as a streamed 200 (soft 404). On the routes that decide their
    // own status the children are rendered hidden so the server sees the throw: the response
    // becomes a real 404 with noindex. (Proven needed: with the seed withheld and this removed,
    // the soft-404 spec fails.)
    return (
      <>
        <StorefrontLoadingSkeleton />
        {serverDecidesStatus && <div hidden>{children}</div>}
      </>
    );
  }

  // A menu on a table and a kiosk are a screen of their own: no shop menu, cart or footer,
  // and also there for a restaurant that sells nothing on its website.
  if (screen === "table" || screen === "kiosk")
    return (
      <>
        <CustomCss />
        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
      </>
    );

  if (!loading && shop && !shop.published && !previewMode) {
    return (
      <>
        <CustomCss />
        <SkipToContent />
        <Header />
        <main id="main" tabIndex={-1} className="outline-none">
          <StorefrontPageShell variant="narrow">
            <ComingSoon shop={shop} />
          </StorefrontPageShell>
        </main>
      </>
    );
  }

  return (
    <>
      <CustomCss />
      <SkipToContent />
      <ScrollProgressBar />
      {/* Decorative and floating extras mount once the browser is idle, after hydration. */}
      <WhenIdle>
        <DecorativeParallax />
      </WhenIdle>
      <Header />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <RouteTransition>{children}</RouteTransition>
      </main>
      <Footer />
      {/* Reserve the fixed bottom bar's height AFTER the footer (it used to be padding on <main>, which left the
          footer's last line under the bar at the end of the page). --bottom-nav-h is unset from md up. */}
      {bottomBarSpacing && <div aria-hidden="true" className="h-[var(--bottom-nav-h,0px)]" data-bottom-nav-spacer />}
      {/* A landmark for the fixed floating links (WhatsApp, custom buttons), so
          no content sits outside one (axe "region"). */}
      <WhenIdle>
        <aside aria-label={t("Quick contact")}>
          <WhatsAppFloatingButton />
          <FloatingCustomButtons />
        </aside>
      </WhenIdle>
      <CookieConsentBanner />
      <Analytics />
      {previewMode && (
        <>
          <PreviewImageDragGuard />
          <PreviewInteraction />
          <PreviewSectionOutline />
        </>
      )}
    </>
  );
}

// The Arabic texts, fonts and corrections: a file of their own that an English page never asks for.
const ArabicTexts = dynamic(() => import("@/lib/i18n/ArabicTexts"));

// Client shell (hooks/context need a client boundary) — kept as a plain
// component, not the route's layout.tsx file itself, so the actual
// app/[shop]/layout.tsx can stay a Server Component and export
// generateMetadata (per-tenant title/favicon; a "use client" file can't).
export default function ShopLayoutClient({
  shopSlug,
  language,
  children,
  initialData,
}: {
  shopSlug: string;
  language: Language;
  children: React.ReactNode;
  initialData?: ShopInitialData;
}) {
  // After a move between the languages without a page load. The first paint has it already.
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  const shop = (
    <ShopProvider shopSlug={shopSlug} initialData={initialData}>
      <AuthProvider shopSlug={shopSlug}>
        <WishlistProvider shopSlug={shopSlug}>
          <CartProvider shopSlug={shopSlug}>
            {/* Always mounted, regardless of theme.cartLayout — TopBar's cart
                icon calls useCartDrawer() unconditionally (see components/
                TopBar.tsx) so the context must exist even for shops using the
                full-page cart, where it's simply never opened. */}
            <CartDrawerProvider>
              <FlyToCartProvider>
                <MobileNavProvider>
                  <Body>{children}</Body>
                </MobileNavProvider>
              </FlyToCartProvider>
            </CartDrawerProvider>
          </CartProvider>
        </WishlistProvider>
      </AuthProvider>
    </ShopProvider>
  );
  if (language === "en") return shop;
  return (
    <LanguageProvider value="ar">
      <ArabicTexts>
        {/* `contents`: adds no box. It gives the direction to a visitor without scripts too. */}
        <div lang="ar" dir="rtl" className="contents">
          {shop}
        </div>
      </ArabicTexts>
    </LanguageProvider>
  );
}
