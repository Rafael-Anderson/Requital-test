"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState } from "react";
import { getTheme, updateTheme } from "@/lib/api";
import {
  HOMEPAGE_LAYOUT_OPTIONS,
  HOME_TAB_MODE_OPTIONS,
  TOP_BAR_LAYOUT_OPTIONS,
  PDP_LAYOUT_OPTIONS,
  CART_LAYOUT_OPTIONS,
  FOOTER_LAYOUT_OPTIONS,
  HEADER_DENSITY_OPTIONS,
  FOOTER_DENSITY_OPTIONS,
  ICON_STYLE_OPTIONS,
  BUTTON_RADIUS_OPTIONS,
  BUTTON_FILL_OPTIONS,
  type HomepageLayout,
  type HomeTabMode,
  type TopBarLayout,
  type PdpLayout,
  type CartLayout,
  type FooterLayout,
  type Density,
  type IconStyle,
  type ButtonRadius,
  type ButtonFill,
  type ThemeSettings,
} from "@/lib/types";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import PresetPicker from "@/components/PresetPicker";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import MenuBuilder from "@/components/MenuBuilder";
import {
  HomepageLayoutThumbnail,
  TopBarLayoutThumbnail,
  PdpLayoutThumbnail,
  CartLayoutThumbnail,
  FooterLayoutThumbnail,
  DensityThumbnail,
  IconStyleThumbnail,
  ButtonStyleThumbnail,
} from "@/components/PresetThumbnails";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import Checkbox from "@/components/ui/Checkbox";

const COLUMN_OPTIONS = [
  { value: "2", label: "2" },
  { value: "3", label: "3" },
  { value: "4", label: "4" },
];
const GAP_OPTIONS = [
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
];
const PHOTO_OPTIONS = [
  { value: "square", label: "Square" },
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold mb-1">{title}</h3>
      {hint && <p className="text-xs text-text-faint mb-4">{hint}</p>}
      {children}
    </div>
  );
}

function GridChoice({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-text-secondary dark:text-zinc-400">{label}</span>
      <SegmentedToggle value={value} options={options} onChange={onChange} />
    </div>
  );
}

export default function ThemeLayoutPage() {
  const toast = useToast();
  const [theme, setTheme] = useState<ThemeSettings | null>(null);
  const [homepageLayout, setHomepageLayout] = useState<HomepageLayout>("classic");
  const [homeTabMode, setHomeTabMode] = useState<HomeTabMode>("templates");
  const [topBarLayout, setTopBarLayout] = useState<TopBarLayout>("logo_left");
  const [pdpLayout, setPdpLayout] = useState<PdpLayout>("gallery_left");
  const [cartLayout, setCartLayout] = useState<CartLayout>("full_page");
  const [footerLayout, setFooterLayout] = useState<FooterLayout>("columns");
  const [headerDensity, setHeaderDensity] = useState<Density>("regular");
  const [footerDensity, setFooterDensity] = useState<Density>("regular");
  const [iconStyle, setIconStyle] = useState<IconStyle>("outline");
  const [buttonRadius, setButtonRadius] = useState<ButtonRadius>("rounded");
  const [buttonFill, setButtonFill] = useState<ButtonFill>("solid");
  const [grid, setGrid] = useState({ collectionsGridColumns: 3, collectionsGridGap: "md", collectionsGridImageAspectRatio: "portrait", collectionsGridShowTitle: true });
  const [saving, setSaving] = useState(false);

  // Try again bumps `reloadKey`; a failed request ends in an error with Try
  // again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const retry = () => {
    setLoadError(null);
    setReloadKey((k) => k + 1);
  };
  useEffect(() => {
    let live = true;
    getTheme()
      .then((data) => {
        if (!live) return;
        setLoadError(null);
        setTheme(data);
        setHomepageLayout(data.homepageLayout);
        setHomeTabMode(data.homeTabMode);
        setTopBarLayout(data.topBarLayout);
        setPdpLayout(data.pdpLayout);
        setCartLayout(data.cartLayout);
        setFooterLayout(data.footerLayout);
        setHeaderDensity(data.headerDensity);
        setFooterDensity(data.footerDensity);
        setIconStyle(data.iconStyle);
        setButtonRadius(data.buttonRadius);
        setButtonFill(data.buttonFill);
        setGrid({
          collectionsGridColumns: data.collectionsGridColumns,
          collectionsGridGap: data.collectionsGridGap,
          collectionsGridImageAspectRatio: data.collectionsGridImageAspectRatio,
          collectionsGridShowTitle: data.collectionsGridShowTitle,
        });
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load the theme");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  async function handleSave() {
    setSaving(true);
    try {
      await updateTheme({
        homepageLayout,
        homeTabMode,
        topBarLayout,
        pdpLayout,
        cartLayout,
        footerLayout,
        headerDensity,
        footerDensity,
        iconStyle,
        buttonRadius,
        buttonFill,
        ...grid,
      });
      toast("Layout saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save layout", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!theme) {
    return loadError ? <SettingsLoadFailed what="the layout settings" onRetry={retry} /> : <CardSkeleton />;
  }

  return (
    <PageShell variant="wide">
      <div className="space-y-4">
        {/* Home tab and Menu are the two settings a merchant is most likely
          to actually change here (the rest of this page is one-time brand
          setup) — pulled out of the masonry flow below into their own fixed
          side-by-side row at the top so they're never at the mercy of the
          columns layout's height-balancing, unlike everything else here. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          <Card>
            <Section
              title="Home tab"
              hint="What the storefront's Home tab shows below the banner: grouped Template sections, or a flat grid of top-level Collections."
            >
              <SegmentedToggle value={homeTabMode} options={HOME_TAB_MODE_OPTIONS} onChange={setHomeTabMode} />
              {homeTabMode !== "templates" && (
                <div className="mt-4 space-y-4">
                  <GridChoice label="Collections in a row" value={String(grid.collectionsGridColumns)} options={COLUMN_OPTIONS} onChange={(v) => setGrid({ ...grid, collectionsGridColumns: Number(v) })} />
                  <GridChoice label="Room between them" value={grid.collectionsGridGap} options={GAP_OPTIONS} onChange={(v) => setGrid({ ...grid, collectionsGridGap: v })} />
                  <GridChoice label="Photo shape" value={grid.collectionsGridImageAspectRatio} options={PHOTO_OPTIONS} onChange={(v) => setGrid({ ...grid, collectionsGridImageAspectRatio: v })} />
                  <Checkbox label="Show the collection name" checked={grid.collectionsGridShowTitle} onChange={(e) => setGrid({ ...grid, collectionsGridShowTitle: e.target.checked })} />
                </div>
              )}
            </Section>
          </Card>

          <Card>
            <Section
              title="Menu"
              hint="The storefront top bar's nav links. Add direct Collection buttons, or Dropdowns exposing several Collections on hover."
            >
              <MenuBuilder />
            </Section>
          </Card>
        </div>

        {/* 2 columns at lg+, same "grid + items-start" pattern as Site
          Settings' Logos & Icons split — these cards vary in height
          (Homepage layout's 4 options wrap to two thumbnail rows, most
          others are one row), so items-start keeps each card at its own
          natural height instead of the grid stretching a shorter neighbor
          to match. Previously PageShell variant="form" capped this whole
          page to max-w-3xl and every card sat in a single column straight
          down the page — the same "narrow page, wasted horizontal space"
          bug fixed elsewhere (Draft Orders, Store Configuration). */}
        <div className="columns-1 gap-4 lg:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">
          <Card>
            <Section
              title="Homepage layout"
              hint="A small set of layouts Requital builds and maintains, not a section-by-section builder. Pick the one closest to what you want."
            >
              <PresetPicker
                options={HOMEPAGE_LAYOUT_OPTIONS}
                value={homepageLayout}
                onChange={setHomepageLayout}
                renderThumbnail={(key) => <HomepageLayoutThumbnail layout={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section title="Top bar layout" hint="How the header is arranged: logo, navigation icons, and cart.">
              <PresetPicker
                options={TOP_BAR_LAYOUT_OPTIONS}
                value={topBarLayout}
                onChange={setTopBarLayout}
                renderThumbnail={(key) => <TopBarLayoutThumbnail layout={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section
              title="Header size"
              hint="Height/padding only, independent of the arrangement above. Pairs with any of them."
            >
              <PresetPicker
                options={HEADER_DENSITY_OPTIONS}
                value={headerDensity}
                onChange={setHeaderDensity}
                renderThumbnail={(key) => <DensityThumbnail density={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section title="Footer layout" hint="How the footer is arranged: brand, links, and contact.">
              <PresetPicker
                options={FOOTER_LAYOUT_OPTIONS}
                value={footerLayout}
                onChange={setFooterLayout}
                renderThumbnail={(key) => <FooterLayoutThumbnail layout={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section
              title="Footer size"
              hint="Height/padding only, independent of the arrangement above. Pairs with any of them."
            >
              <PresetPicker
                options={FOOTER_DENSITY_OPTIONS}
                value={footerDensity}
                onChange={setFooterDensity}
                renderThumbnail={(key) => <DensityThumbnail density={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section title="Product page layout" hint="How the image gallery and product details are arranged.">
              <PresetPicker
                options={PDP_LAYOUT_OPTIONS}
                value={pdpLayout}
                onChange={setPdpLayout}
                renderThumbnail={(key) => <PdpLayoutThumbnail layout={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section title="Cart layout" hint="What happens when a shopper clicks the cart icon.">
              <PresetPicker
                options={CART_LAYOUT_OPTIONS}
                value={cartLayout}
                onChange={setCartLayout}
                renderThumbnail={(key) => <CartLayoutThumbnail layout={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section
              title="Icon style"
              hint="Applies everywhere icons appear on the storefront: cart, nav, and trust badges."
            >
              <PresetPicker
                options={ICON_STYLE_OPTIONS}
                value={iconStyle}
                onChange={setIconStyle}
                renderThumbnail={(key) => <IconStyleThumbnail style={key} />}
              />
            </Section>
          </Card>

          <Card>
            <Section
              title="Button shape"
              hint="Applies to every primary button on the storefront: one choice, not per-button."
            >
              <PresetPicker
                options={BUTTON_RADIUS_OPTIONS}
                value={buttonRadius}
                onChange={setButtonRadius}
                renderThumbnail={(key) => <ButtonStyleThumbnail radius={key} fill="solid" />}
              />
            </Section>
          </Card>

          <Card>
            <Section title="Button fill" hint="Solid or outlined. Applies everywhere the button shape above applies.">
              <PresetPicker
                options={BUTTON_FILL_OPTIONS}
                value={buttonFill}
                onChange={setButtonFill}
                renderThumbnail={(key) => <ButtonStyleThumbnail radius="rounded" fill={key} />}
              />
            </Section>
          </Card>
        </div>

        <ActionBar desktop="md:flex md:justify-end">
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </ActionBar>
      </div>
    </PageShell>
  );
}
