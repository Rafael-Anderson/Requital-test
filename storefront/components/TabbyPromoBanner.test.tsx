import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import TabbyPromoBanner, { resetTabbyPromoForTests } from "./TabbyPromoBanner";

// next/script stand-in: records its props so a test can fire onReady / onError
// the way the real loader does once tabby-promo.js has (or has not) loaded.
const scriptProps: { src?: string; strategy?: string; onReady?: () => void; onError?: () => void }[] = [];
vi.mock("next/script", () => ({
  default: (props: (typeof scriptProps)[number]) => {
    scriptProps.push(props);
    return null;
  },
}));

const SHOP = {
  currency: "AED",
  tabbyPublicKey: "pk_test_public",
  tabbyMerchantCode: "mc_ae",
  tabbyPromoOnProduct: true,
  tabbyPromoOnCart: true,
};

let ctor: ReturnType<typeof vi.fn>;
beforeEach(() => {
  scriptProps.length = 0;
  resetTabbyPromoForTests();
  ctor = vi.fn();
  document.documentElement.lang = "en";
});
afterEach(() => {
  cleanup();
  delete (window as { TabbyPromo?: unknown }).TabbyPromo;
});

function loadScript() {
  window.TabbyPromo = ctor as unknown as typeof window.TabbyPromo;
  act(() => scriptProps.at(-1)?.onReady?.());
}

describe("TabbyPromoBanner", () => {
  it("loads tabby-promo.js after interactive and calls TabbyPromo with the documented config", () => {
    render(<TabbyPromoBanner shop={SHOP} source="product" amount={249.5} />);
    expect(scriptProps.at(-1)).toMatchObject({
      src: "https://checkout.tabby.ai/tabby-promo.js",
      strategy: "afterInteractive",
    });
    loadScript();
    expect(ctor).toHaveBeenCalledTimes(1);
    const target = screen.getByTestId("tabby-promo-banner").firstElementChild as HTMLElement;
    expect(target.id).toBe("tabby-promo-banner-product");
    expect(target.id).not.toBe("TabbyPromo");
    expect(ctor).toHaveBeenCalledWith({
      selector: "#tabby-promo-banner-product",
      currency: "AED",
      price: "249.50",
      lang: "en",
      source: "product",
      shouldInheritBg: true,
      publicKey: "pk_test_public",
      merchantCode: "mc_ae",
    });
  });

  it("passes only the public key and merchant code, never anything else from the shop", () => {
    const leaky = { ...SHOP, tabbySecretKey: "sk_live_SECRET", secretKey: "sk_live_SECRET" };
    render(<TabbyPromoBanner shop={leaky} source="product" amount={100} />);
    loadScript();
    const arg = ctor.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(arg).sort()).toEqual(
      ["currency", "lang", "merchantCode", "price", "publicKey", "selector", "shouldInheritBg", "source"].sort(),
    );
    expect(JSON.stringify(arg)).not.toContain("SECRET");
  });

  it("re-initialises into a fresh container element when the price changes", () => {
    const { rerender } = render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    loadScript();
    const box = screen.getByTestId("tabby-promo-banner");
    const first = box.firstElementChild as HTMLElement;
    first.innerHTML = "<span>old banner</span>";
    rerender(<TabbyPromoBanner shop={SHOP} source="product" amount={300} />);
    expect(ctor).toHaveBeenCalledTimes(2);
    expect(ctor.mock.calls[1][0]).toMatchObject({ price: "300.00" });
    expect(box.children).toHaveLength(1);
    expect(box.firstElementChild).not.toBe(first);
    expect(box.firstElementChild?.id).toBe("tabby-promo-banner-product");
    expect(box.textContent).toBe("");
  });

  it("does not re-initialise on an unrelated re-render", () => {
    const { rerender } = render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    loadScript();
    rerender(<TabbyPromoBanner shop={{ ...SHOP }} source="product" amount={100} />);
    expect(ctor).toHaveBeenCalledTimes(1);
  });

  it("initialises straight away on a later page when the script is already loaded", () => {
    window.TabbyPromo = ctor as unknown as typeof window.TabbyPromo;
    render(<TabbyPromoBanner shop={SHOP} source="cart" amount={80} />);
    expect(ctor).toHaveBeenCalledWith(expect.objectContaining({ source: "cart", selector: "#tabby-promo-banner-cart" }));
  });

  it("uses Arabic when the page is Arabic", () => {
    document.documentElement.lang = "ar";
    render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    loadScript();
    expect(ctor.mock.calls[0][0]).toMatchObject({ lang: "ar" });
  });

  it.each([
    ["no public key", { ...SHOP, tabbyPublicKey: null }],
    ["no merchant code", { ...SHOP, tabbyMerchantCode: null }],
    ["the product switch off", { ...SHOP, tabbyPromoOnProduct: false }],
    ["an unsupported currency (KWD)", { ...SHOP, currency: "KWD" }],
  ])("renders nothing and loads no script with %s", (_name, shop) => {
    const { container } = render(<TabbyPromoBanner shop={shop} source="product" amount={100} />);
    expect(container).toBeEmptyDOMElement();
    expect(scriptProps).toHaveLength(0);
  });

  it("renders nothing for a zero price", () => {
    const { container } = render(<TabbyPromoBanner shop={SHOP} source="product" amount={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("respects the cart switch separately", () => {
    const { container } = render(
      <TabbyPromoBanner shop={{ ...SHOP, tabbyPromoOnCart: false }} source="cart" amount={100} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("removes the reserved box when the script fails to load, and stays hidden on later pages", () => {
    const { container, unmount } = render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    act(() => scriptProps.at(-1)?.onError?.());
    expect(container).toBeEmptyDOMElement();
    unmount();
    const again = render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    expect(again.container).toBeEmptyDOMElement();
  });

  it("hides itself when Tabby throws", async () => {
    ctor.mockImplementation(() => {
      throw new Error("bad key");
    });
    const { container } = render(<TabbyPromoBanner shop={SHOP} source="product" amount={100} />);
    loadScript();
    await act(async () => {
      await Promise.resolve();
    });
    expect(container).toBeEmptyDOMElement();
  });
});
