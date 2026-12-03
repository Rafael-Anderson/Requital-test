import { describe, expect, it } from "vitest";
import { richResultProblems } from "./rich-results";
import { breadcrumbJsonLd, organizationJsonLd, productJsonLd } from "./structured-data";
import type { Product, Shop } from "./types";

const shop = {
  name: "Arabian Petals",
  displayName: "Arabian Petals Florist",
  currency: "AED",
  logoUrl: "/uploads/logo.png",
  socialLinks: null,
  email: "hello@arabianpetals.ae",
  whatsappCountryCode: "+971",
  whatsappNumber: "050 123 4567",
} as unknown as Shop;

const product = {
  id: 1,
  slug: "rose-bouquet",
  name: "Rose Bouquet",
  description: "<p>Roses</p>",
  thumbnail: "/uploads/rose.jpg",
  images: [],
  price: "120.00",
  sku: "ROSE-1",
  status: "Available",
  stockQuantity: 5,
  brand: null,
  collections: [],
} as unknown as Product;

describe("the JSON-LD this storefront emits passes the rich-result checks", () => {
  it("Product", () => {
    const ld = productJsonLd(product, shop, { url: "https://s.test/products/rose-bouquet", price: 120 });
    expect(richResultProblems(ld)).toEqual([]);
  });

  it("BreadcrumbList", () => {
    const ld = breadcrumbJsonLd([
      { name: "Home", url: "https://s.test/" },
      { name: "Roses", url: "https://s.test/collections/roses" },
      { name: "Rose Bouquet", url: "https://s.test/products/rose-bouquet" },
    ]);
    expect(richResultProblems(ld)).toEqual([]);
  });

  it("Organization, with the shop's public contact details", () => {
    const ld = organizationJsonLd(shop, { url: "https://s.test" });
    expect(richResultProblems(ld)).toEqual([]);
    expect(ld.email).toBe("hello@arabianpetals.ae");
    expect(ld.telephone).toBe("+971501234567");
    expect(ld.contactPoint).toMatchObject({ "@type": "ContactPoint", telephone: "+971501234567" });
  });

  it("leaves out contact details that are not usable", () => {
    const ld = organizationJsonLd({ ...shop, email: "not an email", whatsappNumber: "call us" } as Shop, { url: "https://s.test" });
    expect(ld).not.toHaveProperty("email");
    expect(ld).not.toHaveProperty("telephone");
    expect(ld).not.toHaveProperty("contactPoint");
  });
});

describe("richResultProblems catches what Google rejects", () => {
  const good = () => productJsonLd(product, shop, { url: "https://s.test/products/rose-bouquet", price: 120 });

  it("a product with no image", () => {
    const ld = { ...good() };
    delete ld.image;
    expect(richResultProblems(ld)).toContain("Product: image is missing");
  });

  it("a relative image, a bad price, currency and availability", () => {
    const ld = { ...good(), image: ["/uploads/rose.jpg"], offers: { "@type": "Offer", price: "AED 120", priceCurrency: "aed", availability: "in stock" } };
    const problems = richResultProblems(ld);
    expect(problems).toContain("Product: image is not an absolute URL: /uploads/rose.jpg");
    expect(problems).toContain("Product: offer price is not a number: AED 120");
    expect(problems).toContain("Product: priceCurrency is not ISO 4217: aed");
    expect(problems).toContain("Product: availability is not a schema.org ItemAvailability: in stock");
  });

  it("breadcrumb positions out of order and relative items", () => {
    const ld = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [{ "@type": "ListItem", position: 2, name: "Home", item: "/" }],
    };
    expect(richResultProblems(ld)).toEqual([
      "BreadcrumbList: element 1 has position 2",
      "BreadcrumbList: element 1 item is not an absolute URL",
    ]);
  });
});
