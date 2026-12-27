import { afterEach, describe, expect, it, vi } from "vitest";
import { answerConfirm } from "@/test-helpers/dialogs";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProductForm from "./ProductForm";
import { ToastProvider } from "@/components/ui/Toast";
import type { Product } from "@/lib/types";
import { createProduct, getShop } from "@/lib/api";

// The innermost element whose text (the Dirham symbol is an SVG, so it adds none) matches and that
// draws the Dirham symbol: AED amounts render as "<amount> <svg aria-label=AED>", not "AED".
function withDirham(match: (text: string) => boolean) {
  const norm = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const hit = (el: Element) => match(norm(el)) && !!el.querySelector('[data-currency-symbol="AED"]');
  return (_: string, el: Element | null) => !!el && hit(el) && !Array.from(el.children).some(hit);
}

// Mocking the module rather than wrapping in a provider, matching how this
// suite already handles auth-context/outlet-context (see OutletSwitcher.test.tsx).
vi.mock("@/lib/useShopCurrency", () => ({
  useShopCurrency: () => "AED",
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/api", () => ({
  getShopBasics: vi.fn().mockResolvedValue({ currency: "AED" }),
  listProductTags: vi.fn().mockResolvedValue([]),
  checkProductSlug: vi.fn().mockResolvedValue({ slug: "", available: true, suggestion: null }),
  resolveImageUrl: (path: string | null | undefined) => path || null,
  uploadProductImage: vi.fn(),
  updateProductOptions: vi.fn(),
  getEntityTranslations: vi.fn().mockResolvedValue({ enabled: false, items: [] }),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  updateProductAvailability: vi.fn(),
  duplicateProduct: vi.fn(),
  getShop: vi.fn().mockResolvedValue({
    productEditorMode: "simple",
  }),
  listCollections: vi.fn().mockResolvedValue([]),
  listBrands: vi.fn().mockResolvedValue([]),
  listTaxClasses: vi.fn().mockResolvedValue([]),
  listMetafieldDefinitions: vi.fn().mockResolvedValue([]),
  getMetafields: vi.fn().mockResolvedValue([]),
  setMetafields: vi.fn(),
  createCollection: vi.fn(),
  createBrand: vi.fn(),
  uploadBrandImage: vi.fn(),
  listIngredients: vi.fn().mockResolvedValue([]),
  listIngredientCategories: vi.fn().mockResolvedValue([]),
  listOutlets: vi.fn().mockResolvedValue([]),
}));

function renderForm(product?: Product) {
  return render(
    <ToastProvider>
      <ProductForm product={product} />
    </ToastProvider>,
  );
}

const existingProduct: Product = {
  id: 1,
  name: "Rose Bouquet",
  description: null,
  price: "120",
  compareAtPrice: null,
  costPrice: null,
  sku: "SKU-1",
  barcode: null,
  status: "Available",
  trackInventory: false,
  continueSellingOutOfStock: false,
  usesIngredients: false,
  chargeTax: true,
  isCheckoutAddon: false,
  isGiftCard: false,
  giftCardDenominations: [],
  showVariants: false,
  showAttributes: false,
  showFaqs: false,
  vendor: null,
  productType: null,
  brandId: null,
  taxClassId: null,
  brand: null,
  physicalProduct: true,
  weight: null,
  weightUnit: "kg",
  dimensions: null,
  slug: "rose-bouquet",
  metaTitle: null,
  metaDescription: null,
  stockQuantity: null,
  lowStockThreshold: null,
  totalSold: 0,
  thumbnail: "/uploads/products/rose.jpg",
  images: [{ url: "/uploads/products/rose.jpg", order: 0 }] as Product["images"],
  attributes: [],
  faqs: [],
  additionalInfo: null,
  hasVariants: false,
  options: [],
  variants: [],
  collections: [{ id: 1, name: "Flowers" } as Product["collections"][number]],
  tags: [],
  ingredients: [],
  makeableQuantity: null,
  limitedByIngredient: null,
};

describe("ProductForm wizard", () => {
  it("renders Step 1 (Basics) by default for a new product", async () => {
    renderForm();
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.getByText("Next")).toBeInTheDocument();
    expect(screen.queryByText("Back")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeInTheDocument());
  });

  it("blocks Next on Step 1 when Title is empty", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByText("Next"));
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.getByText("Name is required")).toBeInTheDocument();
  });

  it("advances to Step 2 once Title is filled, and Back returns to Step 1", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText("Title"), "New Product");
    await user.click(screen.getByText("Next"));

    await waitFor(() => expect(screen.getByText("Price (AED)")).toBeInTheDocument());

    await user.click(screen.getByText("Back"));
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
  });

  it("shows the summary card with title + price on Step 3 with a Create product button", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText("Title"), "New Product");
    await user.click(screen.getByText("Next"));
    await waitFor(() => expect(screen.getByText("Price (AED)")).toBeInTheDocument());
    await user.type(screen.getByLabelText("Price (AED)"), "50");
    await user.click(screen.getByText("Next"));

    await waitFor(() => expect(screen.getByText("Create product")).toBeInTheDocument());
    // The summary card and the search engine listing preview both show the name.
    expect(screen.getAllByText("New Product")).toHaveLength(2);
    expect(screen.getByText(withDirham((t) => t === "50.00"))).toBeInTheDocument();
  });

  it("toggling 'This is a gift card' hides Price/SKU and reveals a denomination editor", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText("Title"), "Gift Card Product");
    await user.click(screen.getByText("Next"));
    await waitFor(() => expect(screen.getByText("Price (AED)")).toBeInTheDocument());

    // The gift-card Toggle is the first switch rendered on this step —
    // clicking its adjacent label text doesn't fire onChange (same as the
    // pre-existing chargeTax/isCheckoutAddon rows, which use the same
    // unwrapped <div> + <Toggle> + <span> shape, not a clickable <label>).
    await user.click(screen.getAllByRole("switch")[0]);
    expect(screen.queryByLabelText("Price (AED)")).not.toBeInTheDocument();
    expect(screen.getByText(withDirham((t) => t === "Denominations ()"))).toBeInTheDocument();

    const draftInput = screen.getByPlaceholderText("e.g. 100");
    await user.type(draftInput, "100");
    await user.click(screen.getByText("Add"));
    expect(screen.getByText("100")).toBeInTheDocument();

    await user.type(draftInput, "250");
    await user.click(screen.getByText("Add"));
    expect(screen.getByText("250")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Remove 100"));
    expect(screen.queryByText("100")).not.toBeInTheDocument();
    expect(screen.getByText("250")).toBeInTheDocument();

    // SKU also disappears — it lives in the (now-hidden) Inventory card.
    expect(screen.queryByLabelText("SKU")).not.toBeInTheDocument();
  });

  it("blocks submit with no denominations and bounces back to the Pricing step", async () => {
    // Uses the existing-product fixture (already has a name/image/collection)
    // to isolate the denominations validation from the unrelated
    // image-required check a brand-new product would also fail.
    const user = userEvent.setup();
    renderForm(existingProduct);
    await user.click(screen.getByText("Pricing & Inventory"));
    await waitFor(() => expect(screen.getByText("Price (AED)")).toBeInTheDocument());
    await user.click(screen.getAllByRole("switch")[0]);
    await waitFor(() => expect(screen.getByText(withDirham((t) => t === "Denominations ()"))).toBeInTheDocument());

    await user.click(screen.getByText("Organization"));
    await waitFor(() => expect(screen.getByText("Save changes")).toBeInTheDocument());
    await user.click(screen.getByText("Save changes"));

    await waitFor(() => expect(screen.getByText(withDirham((t) => t === "Denominations ()"))).toBeInTheDocument());
    expect(screen.getByText("Add at least one denomination")).toBeInTheDocument();
  });

  it("opens on Step 1 with every stepper circle already completed when editing", async () => {
    renderForm(existingProduct);
    expect(screen.getByLabelText("Title")).toHaveValue("Rose Bouquet");
    expect(screen.queryByText("Save changes")).not.toBeInTheDocument();
    // All three steps clickable (completed) — clicking straight to Step 3
    // should work without going through Next/Next first.
    await waitFor(() => expect(screen.getByText("Organization")).toBeInTheDocument());
  });

  it("clicking a completed stepper circle navigates to that step", async () => {
    const user = userEvent.setup();
    renderForm(existingProduct);
    await user.click(screen.getByText("Organization"));
    await waitFor(() => expect(screen.getByText("Save changes")).toBeInTheDocument());
    // The summary card and the search engine listing preview both show the name.
    expect(screen.getAllByText("Rose Bouquet")).toHaveLength(2);
  });

  it("mode 'simple': Variants/Attributes/FAQs are opt-in links, not expanded editors", async () => {
    const user = userEvent.setup();
    renderForm(existingProduct);
    await user.click(screen.getByText("Organization"));
    await waitFor(() => expect(screen.getByText("Add variants")).toBeInTheDocument());
    expect(screen.getByText("Add attributes")).toBeInTheDocument();
    expect(screen.getByText("Add FAQs")).toBeInTheDocument();
    expect(screen.queryByText("Options")).not.toBeInTheDocument();
  });

  it("Cancel navigates to /products (Products moved out of /inventory in Phase B)", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(screen.getByText("Cancel")).toBeInTheDocument());
    await user.click(screen.getByText("Cancel"));
    expect(push).toHaveBeenCalledWith("/products");
  });

  it("Recipe off (default): Step 2 shows the Inventory card and an 'Add recipe' link, not the ingredient editor", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText("Title"), "New Product");
    await user.click(screen.getByText("Next"));
    await waitFor(() => expect(screen.getByText("Inventory")).toBeInTheDocument());
    expect(screen.getByText("Add recipe")).toBeInTheDocument();
    expect(screen.queryByText("No ingredients yet. Add some in Inventory > Ingredients first.")).not.toBeInTheDocument();
  });

  it("enabling Recipe hides the Inventory card and shows the ingredient editor", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByLabelText("Title"), "New Product");
    await user.click(screen.getByText("Next"));
    await waitFor(() => expect(screen.getByText("Add recipe")).toBeInTheDocument());

    await user.click(screen.getByText("Add recipe"));

    expect(screen.queryByText("Inventory")).not.toBeInTheDocument();
    expect(screen.getByText("No ingredients yet. Add some in Inventory > Ingredients first.")).toBeInTheDocument();
    expect(screen.getByText("Remove recipe")).toBeInTheDocument();
  });

  it("editing a usesIngredients:true product opens Step 2 with Recipe expanded and Inventory hidden", async () => {
    const recipeProduct: Product = { ...existingProduct, usesIngredients: true };
    const user = userEvent.setup();
    renderForm(recipeProduct);
    await user.click(screen.getByText("Pricing & Inventory"));
    await waitFor(() => expect(screen.getByText("Remove recipe")).toBeInTheDocument());
    expect(screen.queryByText("Inventory")).not.toBeInTheDocument();
  });

  it("disabling Recipe with rows present asks for confirmation before switching back to Inventory", async () => {
    const recipeProduct: Product = {
      ...existingProduct,
      usesIngredients: true,
      ingredients: [{ id: 1, ingredientId: 5, ingredientName: "Rose", ingredientUnit: "stem", quantityPerUnit: 2 }],
    };
    const user = userEvent.setup();
    renderForm(recipeProduct);
    await user.click(screen.getByText("Pricing & Inventory"));
    await waitFor(() => expect(screen.getByText("Remove recipe")).toBeInTheDocument());

    await user.click(screen.getByText("Remove recipe"));
    expect(await answerConfirm(false)).toMatch(/Switching off Recipe/);
    // Cancelled the confirm — stays in Recipe mode, Inventory still hidden.
    expect(screen.getByText("Remove recipe")).toBeInTheDocument();
    expect(screen.queryByText("Inventory")).not.toBeInTheDocument();
  });

  it("mode 'advanced': a new product renders all three sections expanded, with no stepper", async () => {
    vi.mocked(getShop).mockResolvedValueOnce({ productEditorMode: "advanced" } as never);
    renderForm();
    // A brand-new, unsaved product can't have real variant options yet
    // (see VariantsSection) — its expanded (enabled) state shows this note
    // instead of the "Options" editor, which only appears once a product id
    // exists.
    await waitFor(() =>
      expect(screen.getByText("Save the product first to add options like size or color.")).toBeInTheDocument(),
    );
    expect(
      screen.getByText("Informational facts shown on the product page, not purchasable options like Size/Color."),
    ).toBeInTheDocument();
    expect(screen.getByText("Question/answer pairs shown on the product page.")).toBeInTheDocument();
    expect(screen.queryByText("Next")).not.toBeInTheDocument();
  });
});

describe("ProductForm on a phone", () => {
  const phone = (on: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: on, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("asks for a name first, then a price, and says what is still missing", async () => {
    phone(true);
    const user = userEvent.setup();
    renderForm();
    expect(screen.getByText(/Step 1 of 8/)).toBeInTheDocument();
    expect(screen.getByLabelText("Take a photo", { selector: "input" })).toHaveAttribute("capture", "environment");
    expect(screen.queryByLabelText("Price (AED)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Name is required")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Title"), "Red Roses");
    await user.click(screen.getByRole("button", { name: "Next" }));
    const price = screen.getByLabelText("Price (AED)");
    expect(price).toHaveAttribute("inputmode", "decimal");
    await user.type(price, "120");
    // Jumping ahead keeps what was typed.
    await user.click(screen.getByRole("button", { name: /Step 2 of 8/ }));
    // A photo is still missing. Stock and collections are not asked for.
    expect(screen.getByRole("button", { name: /^Photos.*To fill in/ })).toBeInTheDocument();
    expect(screen.getAllByText("To fill in")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Price/ })).not.toHaveTextContent("To fill in");
    await user.click(screen.getByRole("button", { name: /Status and search/ }));
    expect(screen.getAllByText("Red Roses")[0]).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create product" }));
    expect(await screen.findByText("At least one image is required")).toBeInTheDocument();
    expect(createProduct).not.toHaveBeenCalled();
  });

  it("opens the step with the first mistake and marks it in the list", async () => {
    phone(true);
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: /Step 1 of 8/ }));
    expect(screen.queryByRole("button", { name: "Create now" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Status and search/ }));
    await user.click(screen.getByRole("button", { name: "Create product" }));
    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Step 1 of 8/ }));
    expect(screen.getAllByLabelText("Needs fixing").length).toBeGreaterThan(0);
  });
});
