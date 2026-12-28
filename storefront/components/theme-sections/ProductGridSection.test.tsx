import { describe, expect, it, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import ProductGridSection from "./ProductGridSection";
import type { Product } from "@/lib/types";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  shopContext = { ...DEFAULT_SHOP_CONTEXT };
});

const listProducts = vi.fn();
const listCollections = vi.fn();
vi.mock("@/lib/api", () => ({
  listProducts: (...args: unknown[]) => listProducts(...args) as unknown,
  listCollections: (...args: unknown[]) => listCollections(...args) as unknown,
  resolveImageUrl: (path: string | null) => path,
}));

const addItem = vi.fn();
vi.mock("@/lib/cart", () => ({
  useCart: () => ({ addItem: (...args: unknown[]) => addItem(...args) as unknown }),
}));

vi.mock("@/lib/fly-to-cart", () => ({
  useFlyToCart: () => ({ flyToCart: vi.fn() }),
}));

// Defaults to no themeConfig (productCards undefined) — QuickAddButton never
// renders, so only the collectionId/productLimit plumbing most of this suite
// exercises matters, matching FeaturedGrid.render.test.tsx's own "mock the
// minimum the component actually branches on" convention. The quick-add
// pricing test below overrides these fields and restores them afterwards.
const DEFAULT_SHOP_CONTEXT = {
  shopSlug: "test-shop",
  shopBasePath: "",
  shop: { currency: "AED", buttonFill: "solid" },
  outlets: [{ id: 7 }],
  themeConfig: null as unknown,
  previewToken: undefined,
  previewMode: false,
  autoDiscounts: [] as unknown[],
};
let shopContext = { ...DEFAULT_SHOP_CONTEXT };
vi.mock("@/lib/shop-context", () => ({
  useShop: () => shopContext,
}));

function product(id: number): Product {
  return {
    id,
    slug: `product-${id}`,
    name: `Product ${id}`,
    thumbnail: "https://example.com/p.jpg",
    images: [],
    price: "10.00",
    compareAtPrice: null,
    isNew: false,
    collections: [],
    hasVariants: false,
    isGiftCard: false,
    stockQuantity: null,
  } as unknown as Product;
}

const cardBlock: ThemeBlock = {
  id: "blk-card",
  type: "product_card",
  visible: true,
  order: 0,
  settings: {},
  blocks: [
    { id: "blk-media", type: "product_media", visible: true, order: 0, settings: {} },
    { id: "blk-title", type: "product_title", visible: true, order: 1, settings: {} },
    { id: "blk-price", type: "product_price", visible: true, order: 2, settings: {} },
  ],
};

describe("ProductGridSection", () => {
  it("passes the section's collectionId through to listProducts and slices to productLimit", async () => {
    listProducts.mockResolvedValue(Array.from({ length: 10 }, (_, i) => product(i + 1)));
    listCollections.mockResolvedValue([]);
    const settings = { collectionId: 42, productLimit: 3 } as unknown as SectionSettings;

    const { findAllByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    const links = await findAllByRole("link");
    expect(links).toHaveLength(3);
    expect(listProducts).toHaveBeenCalledWith("test-shop", 7, 42, undefined, undefined, undefined, 3);
  });

  it("passes no collection filter and falls back to the default 8-product limit when unset", async () => {
    listProducts.mockResolvedValue(Array.from({ length: 10 }, (_, i) => product(i + 1)));
    const settings = {} as unknown as SectionSettings;

    const { findAllByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    const links = await findAllByRole("link");
    expect(links).toHaveLength(8);
    expect(listProducts).toHaveBeenCalledWith("test-shop", 7, undefined, undefined, undefined, undefined, 8);
    // No collectionId at all -> no listCollections call, since there's no
    // "browse all products" page a View all link could ever point to.
    expect(listCollections).not.toHaveBeenCalled();
  });

  it("renders a View all link to the collection's own page once collectionId resolves to a real collection", async () => {
    listProducts.mockResolvedValue([product(1)]);
    listCollections.mockResolvedValue([{ id: 42, slug: "premium", name: "Premium" }]);
    const settings = { collectionId: 42, sectionTitle: "Premium Collection" } as unknown as SectionSettings;

    const { findByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    const viewAllLink = await findByRole("link", { name: "View all" });
    expect(viewAllLink).toHaveAttribute("href", "/collections/premium");
  });

  it("truncates the product title to a single line and exposes the full name via title=", async () => {
    listProducts.mockResolvedValue([product(1)]);
    const settings = {} as unknown as SectionSettings;

    const { findByText } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    const title = await findByText("Product 1");
    expect(title).toHaveClass("truncate");
    expect(title).not.toHaveClass("line-clamp-2");
    expect(title).toHaveAttribute("title", "Product 1");
  });

  it("hides View all when explicitly turned off, even with a resolved collection", async () => {
    listProducts.mockResolvedValue([product(1)]);
    listCollections.mockResolvedValue([{ id: 42, slug: "premium", name: "Premium" }]);
    const settings = { collectionId: 42, showViewAllButton: false } as unknown as SectionSettings;

    const { findAllByRole, queryByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    await findAllByRole("link");
    expect(queryByRole("link", { name: "View all" })).not.toBeInTheDocument();
  });

  describe("card metadata sub-blocks (§8.13.C item 18)", () => {
    it("no-op: a product_card without vendor/stock sub-blocks renders neither", async () => {
      listProducts.mockResolvedValue([{ ...product(1), brand: { id: 5, name: "Acme", logoUrl: null }, stockQuantity: 3 }]);
      listCollections.mockResolvedValue([]);
      const { findByText, queryByText } = render(
        <ProductGridSection sectionId="s" settings={{} as SectionSettings} blocks={[cardBlock]} />,
      );
      await findByText("Product 1");
      expect(queryByText("Acme")).toBeNull();
      expect(queryByText("Only 3 left")).toBeNull();
    });

    it("renders the brand name and the low-stock line when the sub-blocks are present + visible", async () => {
      listProducts.mockResolvedValue([{ ...product(1), brand: { id: 5, name: "Acme", logoUrl: null }, stockQuantity: 3 }]);
      listCollections.mockResolvedValue([]);
      const withMeta: ThemeBlock = {
        ...cardBlock,
        blocks: [
          ...cardBlock.blocks!,
          { id: "blk-vendor", type: "product_vendor", visible: true, order: 3, settings: {} },
          { id: "blk-stock", type: "product_stock", visible: true, order: 4, settings: {} },
        ],
      };
      const { findByText } = render(
        <ProductGridSection sectionId="s" settings={{} as SectionSettings} blocks={[withMeta]} />,
      );
      expect(await findByText("Acme")).toBeInTheDocument();
      expect(await findByText("Only 3 left")).toBeInTheDocument();
    });

    it("a present-but-hidden sub-block renders nothing; a vendor block with no brand data renders nothing", async () => {
      listProducts.mockResolvedValue([{ ...product(1), brand: null, stockQuantity: 0 }]);
      listCollections.mockResolvedValue([]);
      const withMeta: ThemeBlock = {
        ...cardBlock,
        blocks: [
          ...cardBlock.blocks!,
          { id: "blk-vendor", type: "product_vendor", visible: true, order: 3, settings: {} },
          { id: "blk-stock", type: "product_stock", visible: false, order: 4, settings: {} },
        ],
      };
      const { findByText, queryByText } = render(
        <ProductGridSection sectionId="s" settings={{} as SectionSettings} blocks={[withMeta]} />,
      );
      await findByText("Product 1");
      expect(queryByText("Out of stock")).toBeNull(); // stock block hidden
      // no brand data ⇒ vendor line absent (only the badge "Sold out" chip if themed, not here)
    });
  });
});

// The bug this guards: the card rendered the auto-discounted price while the
// quick-add button next to it put the full catalog price into the cart, so the
// cart and checkout quoted a total the server would never charge (the server
// applies auto-discounts in ProductsService.resolveOrderItems). Asserting the
// two numbers are the SAME number is the check that was missing; asserting the
// button "works" would have passed throughout.
describe("ProductGridSection quick-add pricing (DSC-1)", () => {
  const AUTO_DISCOUNT = {
    id: 1,
    type: "PERCENTAGE",
    value: "25",
    appliesTo: "SPECIFIC_PRODUCTS",
    productIds: [1],
    collectionIds: [],
  };

  function withQuickAdd(autoDiscounts: unknown[]) {
    shopContext = {
      ...DEFAULT_SHOP_CONTEXT,
      autoDiscounts,
      themeConfig: {
        globalSettings: {
          productCards: { quickAdd: true, mobileQuickAdd: false },
          animations: {},
          buttons: {},
          badges: undefined,
          colorSchemes: [],
        },
      } as unknown,
    };
  }

  it("adds the price the card displays, not the catalog price", async () => {
    withQuickAdd([AUTO_DISCOUNT]);
    listProducts.mockResolvedValue([product(1)]);
    const settings = {} as unknown as SectionSettings;

    const { container, findByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );

    // 10.00 catalog, 25% off => 7.50. The card prints the struck original next
    // to the discounted price, the same treatment ProductCard already uses on
    // the collection page. Queried by class rather than by text because the
    // currency symbol is a sibling SVG element inside the same span.
    const button = await findByRole("button", { name: /add/i });
    const struck = container.querySelector(".line-through");
    const sale = container.querySelector(".text-sale-price");
    // Both prices go through formatPriceAmount: the currency's two decimals.
    expect(struck?.textContent?.trim()).toBe("10.00");
    expect(sale?.textContent).toContain("7.50");

    // The assertion that matters: the number in the cart is the number on the
    // card, not the catalog price.
    fireEvent.click(button);
    expect(addItem).toHaveBeenCalledTimes(1);
    const [item] = addItem.mock.calls[0] as [{ price: number }];
    expect(item.price).toBe(7.5);
    expect(item.price.toFixed(2)).toBe(sale?.textContent?.trim());
  });

  it("adds the catalog price when no auto-discount applies", async () => {
    withQuickAdd([]);
    listProducts.mockResolvedValue([product(1)]);
    const settings = {} as unknown as SectionSettings;

    const { findByRole } = render(
      <ProductGridSection sectionId="sec-1" settings={settings} blocks={[cardBlock]} />,
    );
    fireEvent.click(await findByRole("button", { name: /add/i }));

    const [item] = addItem.mock.calls[0] as [{ price: number }];
    expect(item.price).toBe(10);
  });

  it("crosses out the compare at price only when the theme asks for it", async () => {
    listProducts.mockResolvedValue([{ ...product(1), compareAtPrice: "15.00" }]);
    const globalSettings = (prices: object) => ({ globalSettings: { animations: {}, buttons: {}, prices } });
    shopContext = { ...DEFAULT_SHOP_CONTEXT, themeConfig: globalSettings({}) };
    const old = render(<ProductGridSection sectionId="s" settings={{} as SectionSettings} blocks={[cardBlock]} />);
    await old.findByText("Product 1");
    expect(old.container.querySelector(".line-through")).toBeNull();
    cleanup();
    shopContext = { ...DEFAULT_SHOP_CONTEXT, themeConfig: globalSettings({ showCompareAt: true }) };
    const { container, findByText } = render(<ProductGridSection sectionId="s" settings={{} as SectionSettings} blocks={[cardBlock]} />);
    await findByText("Product 1");
    expect(container.querySelector(".line-through")?.textContent).toContain("15");
  });
});
