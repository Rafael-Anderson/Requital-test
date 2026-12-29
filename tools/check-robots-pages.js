#!/usr/bin/env node
// Every shop page is either meant for search engines or closed in robots.txt.
//
// A new page under storefront/app/[shop] fails this check until somebody decides:
//   - personal, transactional or opened by a token: a line in ROBOTS_DISALLOW
//     (backend/src/sitemap/robots-txt.ts). /ar gets the same line by itself.
//   - meant to be found: its path in OPEN_PAGES below.
// It also fails when a line in robots.txt would close a page meant to be found.
//
// Run: node tools/check-robots-pages.js [--self-test]

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PAGES = path.join(ROOT, "storefront", "app", "[shop]");
const RULES = path.join(ROOT, "backend", "src", "sitemap", "robots-txt.ts");

const OPEN_PAGES = [
  "/",
  "/bio",
  "/brands/[brandId]",
  "/collections/[slug]",
  "/policies/[type]",
  "/products/[slug]",
  "/book-a-table", // only where the shop takes bookings, else a 404
  // Opened by the token of a QR code, noindex, and a 404 without one. No line in robots.txt:
  // nearly every shop has no such page.
  "/table",
  "/kiosk",
  // Opened by the link in an email, noindex, and a 404 without one, like the two above.
  "/quote/[token]",
  "/company-invoice/[token]",
  "/[...rest]", // an address no page has: a 404
];

function pagesIn(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return pagesIn(path.join(dir, e.name), /^\(.*\)$/.test(e.name) ? prefix : `${prefix}/${e.name}`);
    return /^page\.[jt]sx?$/.test(e.name) ? [prefix || "/"] : [];
  });
}

function closedPaths(source) {
  const list = /export const ROBOTS_DISALLOW = \[([^\]]*)\]/.exec(source);
  return list ? [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
}

function problems(pages, closed, open = OPEN_PAGES) {
  const isClosed = (p) => closed.some((c) => p.startsWith(c));
  return [
    ...(closed.length === 0 ? ["ROBOTS_DISALLOW was not found in backend/src/sitemap/robots-txt.ts"] : []),
    ...pages.filter((p) => !open.includes(p) && !isClosed(p)).map((p) => `${p} is neither closed in robots.txt nor listed as open to search engines`),
    ...open.filter(isClosed).map((p) => `${p} is meant for search engines, but robots.txt closes it`),
  ];
}

if (process.argv.includes("--self-test")) {
  const cases = [
    [problems(["/", "/cart"], ["/cart"]).length, 0],
    [problems(["/", "/gift/[token]"], ["/cart"]).length, 1],
    [problems(["/account/orders/[id]"], ["/account"]).length, 0],
    [problems(["/products/[slug]"], ["/pro"]).length, 1],
    [problems(["/"], []).length, 1],
    [closedPaths("export const ROBOTS_DISALLOW = [\n  '/a',\n  '/b/',\n];").join(), "/a,/b/"],
  ];
  const bad = cases.filter(([got, want]) => got !== want);
  if (bad.length) {
    console.error("check-robots-pages self-test failed", bad);
    process.exit(1);
  }
  console.log("check-robots-pages self-test ok");
  process.exit(0);
}

const found = problems(pagesIn(PAGES), closedPaths(fs.readFileSync(RULES, "utf8")));
if (found.length) {
  console.error(`check-robots-pages: ${found.length} problem(s)\n  ${found.join("\n  ")}\nSee the top of tools/check-robots-pages.js.`);
  process.exit(1);
}
console.log("check-robots-pages ok");
