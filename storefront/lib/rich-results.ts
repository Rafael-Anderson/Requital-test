// An offline check of the JSON-LD this storefront emits against schema.org and
// Google's rich-result requirements for the three types it uses (Product,
// BreadcrumbList, Organization). Dependency-free on purpose: the e2e suite
// imports it by relative path to check the live pages, and the unit tests use
// it on the builders' output. Returns the problems found (empty = passes).
//
// Rules (Google Search Central, structured data docs):
// - Product: name; at least one absolute image URL; offers (an Offer) with a
//   numeric price, a 3-letter ISO 4217 priceCurrency and a schema.org
//   ItemAvailability URL; an absolute offer url when present.
// - BreadcrumbList: at least one ListItem; positions 1..n in order; each with a
//   name and an absolute item URL.
// - Organization: name and an absolute url; logo, when present, absolute.

type Json = Record<string, unknown>;

const ABSOLUTE = /^https?:\/\/[^\s]+$/i;
const AVAILABILITY = new Set(
  [
    "InStock",
    "OutOfStock",
    "PreOrder",
    "BackOrder",
    "Discontinued",
    "InStoreOnly",
    "LimitedAvailability",
    "OnlineOnly",
    "PreSale",
    "SoldOut",
  ].map((v) => `https://schema.org/${v}`),
);

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

function checkProduct(ld: Json, out: string[]): void {
  if (!nonEmptyString(ld.name)) out.push("Product: name is missing");
  const images = Array.isArray(ld.image) ? ld.image : ld.image === undefined ? [] : [ld.image];
  if (images.length === 0) out.push("Product: image is missing");
  for (const img of images) if (typeof img !== "string" || !ABSOLUTE.test(img)) out.push(`Product: image is not an absolute URL: ${String(img)}`);
  const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers];
  if (!isObject(offers[0])) {
    out.push("Product: offers is missing");
    return;
  }
  for (const offer of offers) {
    if (!isObject(offer)) {
      out.push("Product: an offer is not an object");
      continue;
    }
    if (offer["@type"] !== "Offer") out.push('Product: offer @type is not "Offer"');
    const price = offer.price;
    if (!(typeof price === "number" || (typeof price === "string" && /^\d+(\.\d+)?$/.test(price)))) out.push(`Product: offer price is not a number: ${String(price)}`);
    if (typeof offer.priceCurrency !== "string" || !/^[A-Z]{3}$/.test(offer.priceCurrency)) out.push(`Product: priceCurrency is not ISO 4217: ${String(offer.priceCurrency)}`);
    if (typeof offer.availability !== "string" || !AVAILABILITY.has(offer.availability)) out.push(`Product: availability is not a schema.org ItemAvailability: ${String(offer.availability)}`);
    if (offer.url !== undefined && (typeof offer.url !== "string" || !ABSOLUTE.test(offer.url))) out.push("Product: offer url is not absolute");
  }
}

function checkBreadcrumb(ld: Json, out: string[]): void {
  const items = ld.itemListElement;
  if (!Array.isArray(items) || items.length === 0) {
    out.push("BreadcrumbList: no itemListElement");
    return;
  }
  items.forEach((item, i) => {
    if (!isObject(item) || item["@type"] !== "ListItem") {
      out.push(`BreadcrumbList: element ${i + 1} is not a ListItem`);
      return;
    }
    if (item.position !== i + 1) out.push(`BreadcrumbList: element ${i + 1} has position ${String(item.position)}`);
    if (!nonEmptyString(item.name)) out.push(`BreadcrumbList: element ${i + 1} has no name`);
    if (typeof item.item !== "string" || !ABSOLUTE.test(item.item)) out.push(`BreadcrumbList: element ${i + 1} item is not an absolute URL`);
  });
}

function checkOrganization(ld: Json, out: string[]): void {
  if (!nonEmptyString(ld.name)) out.push("Organization: name is missing");
  if (typeof ld.url !== "string" || !ABSOLUTE.test(ld.url)) out.push("Organization: url is not absolute");
  if (ld.logo !== undefined && (typeof ld.logo !== "string" || !ABSOLUTE.test(ld.logo))) out.push("Organization: logo is not an absolute URL");
}

export function richResultProblems(ld: unknown): string[] {
  const out: string[] = [];
  if (!isObject(ld)) return ["not a JSON object"];
  if (ld["@context"] !== "https://schema.org") out.push('@context is not "https://schema.org"');
  switch (ld["@type"]) {
    case "Product":
      checkProduct(ld, out);
      break;
    case "BreadcrumbList":
      checkBreadcrumb(ld, out);
      break;
    case "Organization":
    case "LocalBusiness":
      checkOrganization(ld, out);
      break;
    default:
      out.push(`unexpected @type ${String(ld["@type"])}`);
  }
  return out;
}
