#!/usr/bin/env node
// Flags backend service methods that accept an `outletId` parameter without
// an adjacent ownership check verifying that outlet actually belongs to the
// caller's shop. This bug class has now appeared twice for real
// (ingredients.service.ts confirmImportIngredients, products.service.ts
// confirmImportProducts — both fixed in the same session this guardrail was
// added) — a client-supplied outletId used directly in a write (stock
// upsert, stockmovement create) without first checking
// `outlet.findFirst({ id: outletId, shopId: ctx.shopId })` lets an admin from
// one shop write into another shop's outlet by guessing/knowing its id.
//
// Heuristic (grep + brace-counting, not a real parser — good enough for this
// repo's size, same philosophy as check-page-width.js): find every method in
// every backend/src/**/*.service.ts file whose parameter list references
// `outletId`, then check whether that method's own body contains one of the
// known ownership-check markers. If not, and it isn't allowlisted, flag it.
//
// This will have false positives — a method can be safe without matching a
// marker (e.g. a private helper only ever called with an already-verified
// outletId from its caller, or a read-only query where a foreign outletId
// can only ever match zero rows). Those are the ALLOWLIST entries below,
// each with a one-line reason — same convention as check-page-width.js.
//
// Run: node tools/check-outlet-scoping.js

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "backend", "src");

const OWNERSHIP_MARKERS = [
  "outlet.findFirst",
  // Post-mysql2-migration equivalent of the Prisma `outlet.findFirst({ id,
  // shopId })` check above — every converted call site uses this same raw
  // SQL shape (see products/ingredients/scan/auth/draft-orders services),
  // so one substring covers all of them, including scan.service.ts's
  // `id IN (...)` batch variant.
  "FROM outlet WHERE",
  "assertOutletBelongsToShop",
  "assertOutletAccessible",
  "assertZoneBelongsToOutlet",
  "resolveOutletFilter",
  "ctx.role === 'branch'",
  'ctx.role === "branch"',
];

const ALLOWLIST = [
  // Calls inside the books that only look like methods to this check. The outlet comes from a
  // row of the same shop: a stock movement, a thing the shop owns, a line of its own entry.
  // What a person sends goes through CostsService.assertOwn.
  "books/book-posting.service.ts:stockIn",
  "books/costs.service.ts:roundMoney",
  "books/ledger.service.ts:minorOf",
  // Private writers of practice mode. start() took the source outlet from
  // PosAccessService.outlet, and the target outlet is one it has just made itself.
  "pos/practice/pos-practice.service.ts:copyShop",
  "pos/practice/pos-practice.service.ts:fill",
  // Private helpers that only read. Every caller has already loaded this outlet (or its zone)
  // for its own shop.
  "delivery-zones/delivery-zones.service.ts:assertNotLastArea",
  "outlets/outlets.service.ts:validateDelivery",
  // Private read; findAll resolved the outlet with resolveOutletFilter, and it matches shopId too.
  "orders/orders.service.ts:justPaid",
  // Private read after PosAccessService.outlet, and it matches shopId too.
  "pos/pos-shifts.service.ts:tillsOf",
  // The branch check itself, and private reads with the outlet its callers took from the signed-in
  // person or from a paper of this shop. All of them match shopId too.
  "buying/buying-papers.service.ts:shopHead",
  "buying/supplier-bills.service.ts:assertBranch",
  "buying/supplier-bills.service.ts:openLines",
  // The checker reads a call in save() as a method; save() finds the outlet by its id and the shop's id.
  "buying/supplier-bills.service.ts:isOutletPinned",
  // Who is told about a quote: the outlet comes from the quote itself, read with its shopId.
  "company-sales/company-alerts.service.ts:staff",
  "company-sales/company-alerts.service.ts:tell",
  // Works out figures only. preview() and save() check the branch with assertOutlet first; the
  // others hand in the outlet of a quote or a repeating order that was read with its shopId.
  "company-sales/quotes.service.ts:price",
  "company-sales/quotes.service.ts:preview",
  // The checker reads a call in assembleOwn() as a method; it compares the draft's own outlet.
  "draft-orders/draft-orders.service.ts:Boolean",
  // The outlet comes from the locked bill or order, never from the request; it is the check.
  "pos/pos-shifts.service.ts:hold",
  // Locks the tables of an outlet its callers already resolved (the bill's or the table's own), and matches shopId too.
  "pos/pos-tables.service.ts:lockTables",
  // Kitchen tickets are written for the outlet of a bill or an order that was already read with its shopId;
  // syncOrders and what it calls get the outlet board() resolved.
  "pos/pos-kitchen.service.ts:sendIn",
  "pos/pos-kitchen.service.ts:newTicket",
  "pos/pos-kitchen.service.ts:newItem",
  "pos/pos-kitchen.service.ts:syncOrders",
  "pos/pos-kitchen.service.ts:followOrder",
  // Guests: the outlet comes from the table or the kiosk whose code was matched together with the
  // shop's id, never from the request. Staff's menu goes through PosAccess.outlet first.
  "pos/pos-catalogue.service.ts:build",
  "pos/pos-guests.service.ts:menu",
  "pos/pos-guests.service.ts:check",
  "pos/pos-guests.service.ts:put",
  // The checker reads the counts of waiting orders in orderAtTable as methods of their own.
  "pos/pos-guests.service.ts:Number",
  // Table bookings: the outlet of the request goes through bookable(), which finds it by its id and
  // the shop's id, or through PosAccess.outlet; the rest only get an outlet that came out of those.
  "pos/pos-bookings.service.ts:bookable",
  "pos/pos-bookings.service.ts:sitting",
  "pos/pos-bookings.service.ts:tellStaff",
  "pos/pos-bookings.service.ts:held",
  "pos/pos-bookings.service.ts:tableHere",
  "pos/pos-bookings.service.ts:Boolean",
  "pos/pos-bookings.service.ts:dateKeyInTimezone",
  "pos/pos-kitchen.service.ts:orderItemIn",
  // Order limits. overview goes through assertOutlet (which calls assertOwnOutlet); the
  // others get the outlet their caller already resolved for this shop, or only touch rows
  // that also match the shopId.
  "fulfilment-limits/fulfilment-limits.service.ts:rules",
  "fulfilment-limits/fulfilment-limits.service.ts:managesDates",
  "fulfilment-limits/fulfilment-limits.service.ts:availability",
  "fulfilment-limits/fulfilment-limits.service.ts:prepareClaim",
  "fulfilment-limits/fulfilment-limits.service.ts:ensureLockRow",
  "fulfilment-limits/fulfilment-limits.service.ts:pricing",
  "fulfilment-limits/fulfilment-limits.service.ts:openBySpecialHours",
  "fulfilment-limits/fulfilment-limits.service.ts:withinSpecialHours",
  "fulfilment-limits/fulfilment-limits.service.ts:planDay",
  "fulfilment-limits/fulfilment-limits.service.ts:staffClaim",
  "fulfilment-limits/fulfilment-limits.service.ts:staffOf",
  "fulfilment-limits/fulfilment-limits.service.ts:overview",
  "fulfilment-limits/fulfilment-limits.service.ts:removeDay",
  "fulfilment-limits/fulfilment-limits.service.ts:assertOutlet",
  // New-order notifications, READ only. The outletId is the one on the order row, and the
  // caller has already matched the person's shop to the order's shop.
  "push/new-order-push.service.ts:maySee",
  "push/new-order-push.service.ts:whoFor",
  // The phone home screen, READ only. HomeService.get resolves the outlet once through
  // resolveOutletFilter, and every query below it is also scoped by shopId.
  "dashboard/home.service.ts:can",
  "dashboard/home.service.ts:toAccept",
  "dashboard/home.service.ts:readyNoRider",
  "dashboard/home.service.ts:runningLow",
  "dashboard/home.service.ts:salesToday",
  // Rider settings of a branch, READ only and by (shopId, scopeKey). The outletId is
  // always the one on a shop-scoped order, offer or run row, never from the request.
  "riders/order-offers.service.ts:settingsFor",
  "riders/rider.service.ts:settings",
  // Udora (same shape as the Shopify entries below). withTrackingToken is a CALL
  // in UdoraImportService.create whose arguments include the linked Udora shop's
  // outletId, read from the stored, shop-scoped udorashoplink row (written only
  // through resolveOutlet below).
  "udora/udora-import.service.ts:withTrackingToken",
  // Returns the order's own outletId, read through OrdersService.findOne (shop-
  // and outlet-scoped for the caller); it takes no outletId from the client.
  "udora/udora-orders.service.ts:info",
  // dto.outletId goes only through resolveOutlet(), which is
  // `SELECT id FROM outlet WHERE id = ? AND shopId = ?` and 400s on a miss;
  // only that verified id is written (addConnection, linkShop). ensureAnchor and
  // insertLink are private helpers that receive that already-verified id.
  "udora/udora-connections.service.ts:addConnection",
  "udora/udora-connections.service.ts:linkShop",
  "udora/udora-connections.service.ts:ensureAnchor",
  "udora/udora-connections.service.ts:insertLink",
  // Not a method: a withTrackingToken((trackingToken) => c.query(...)) CALL in
  // ShopifyImportService.create, whose arguments include conn.outletId. That id
  // comes from the stored, shop-scoped Shopify channelconnection row.
  "shopify/shopify-import.service.ts:withTrackingToken",
  // Its outletId always comes from a row already scoped to the shop: the OAuth
  // state, a link code checked against outlet.shopId in ShopifyAppHomeService.link,
  // or the existing channelconnection (reauth heal).
  "shopify/shopify-oauth.service.ts:storeConnection",
  // Custom orders (draft orders). assertPermission only forwards the outletId to
  // BranchRolesService.assertPermission (a read of the caller's own override),
  // and every caller reaches it after assertOutlet()'s `outlet WHERE id AND shopId`.
  "draft-orders/draft-orders.service.ts:assertPermission",
  // Read-only stock warning: the query joins ingredient.shopId = ? and reads the
  // outlet's stock row by that id, so a foreign outletId reads nothing; callers pass
  // an outletId that assertOutlet() / the draft row already shop-checked.
  "draft-orders/draft-pricing.service.ts:stockWarnings",
  // Read-only staff pricing: loads the outlet with `WHERE id = ? AND shopId = ?`
  // and refuses (400) when it is not this shop's; nothing is written.
  "public/public.service.ts:priceForStaff",
  // Pagination of GET /products: read-only. The outletId is the one findAll already
  // resolved through resolveOutletFilter() and permission-checked (a branch user is
  // forced to their own outlet); here it only picks which outlet's stock figures are
  // attached to product ids that the shop-scoped page query just selected. Nothing is
  // written, and every row id came from `WHERE p.shopId = ?`.
  "products/product-catalog.service.ts:findPage",
  // E1: read-only lookup of an outlet's alert phone; the query is
  // `WHERE o.id = ? AND o.shopId = ?`, so a foreign outletId matches nothing.
  // Callers pass an outletId from a verified channelconnection / shop-scoped order.
  "orders/order-notifications.service.ts:resolveMerchantAlertRecipient",
  // INV-5 read-only helpers: every query joins outlet.shopId = ? (and ingredient.shopId),
  // and both are reached only after readableOutlet()/the createDrafts outlet row lock
  // (outlet WHERE id AND shopId) verified the id. They write nothing.
  "purchase-orders/reorder.service.ts:loadCandidates",
  "purchase-orders/reorder.service.ts:computeSuggestions",
  // SHP-5 driver dispatch. All three are read-only and every statement is also
  // AND-ed with the caller's shopId, so a foreign outletId can only ever match
  // zero rows. assertDriverUsable/checkOrders are private helpers called with
  // run.outletId (a run loaded through loadRun, i.e. shop- and outlet-scoped) or
  // with an outletId create() has just checked against `outlet WHERE id AND
  // shopId`; reconciliation() takes its outlet from resolveOutletFilter and
  // asserts the permission for it.
  "drivers/delivery-runs.service.ts:reconciliation",
  "drivers/delivery-runs.service.ts:assertDriverUsable",
  "drivers/delivery-runs.service.ts:checkOrders",
  // Private helpers only ever called with an outletId already verified by
  // their caller earlier in the same request (order.outletId from a
  // shop/outlet-scoped findOne, or a batch already checked up front) — not a
  // new entry point, so no independent check belongs here.
  "orders/orders.service.ts:findNegativeIngredientStock",
  "orders/orders.service.ts:adjustStockForOrder",
  // W5: the status CAS is AND-ed with shopId AND outletId (a foreign outlet matches
  // zero rows and throws 409); its one caller, DeliveryRunsService.dispatch, passes
  // the outletId of a run it loaded through the shop- and outlet-scoped loadRun.
  "orders/orders.service.ts:moveToOutForDeliveryTx",
  "products/product-order-items.service.ts:consumeForOrderItems",
  "products/product-import.service.ts:applyImportStock",
  // Private to the Shopify importer: only ever called from createProduct/
  // updateProduct with an outletId that classify() has already verified
  // against ctx.shopId (outlet WHERE id AND shopId) before any write is planned.
  "products/product-shopify-import.service.ts:applyStock",
  // Read-only: only SELECTs the current stock of an outletId that classify() has
  // already verified against ctx.shopId; it writes nothing.
  "products/product-shopify-import.service.ts:dropUnchangedStock",
  "dashboard/dashboard.service.ts:revenueAndCount",
  // Read-only batch-loader queries (post-mysql2-migration replacement for
  // the Prisma include/select builders these entries used to name) —
  // outletId only narrows a LEFT JOIN's own ON/WHERE clause for a stock
  // lookup, scoped underneath a product/ingredient id set already resolved
  // via its own shopId check. A foreign outletId here can only ever match
  // zero rows in that join (the id list also requires the exact
  // product/variant ids already fetched), never leak another shop's data.
  "ingredients/ingredients.service.ts:loadIngredientRows",
  "products/product-read.service.ts:loadProductsWithRelations",
  "products/product-read.service.ts:loadVariantsWithRelations",
  "products/product-read.service.ts:loadIngredientLinks",
  "public/public.service.ts:loadPublicProductsWithRelations",
  // Thin public wrapper over loadPublicProductsWithRelations (above) —
  // read-only, takes an explicit shopId that scopes its product query, and
  // only forwards outletId into that same allowlisted loader's stock join.
  "public/public.service.ts:getProductsByIds",
  // Read-only report/dashboard aggregates — outletId is always AND-ed
  // alongside shopId in the same where clause, so a foreign outletId
  // narrows to zero rows rather than leaking a different shop's rows.
  "reports/reports.service.ts:listGeneralOrders",
  "reports/reports.service.ts:listProductSales",
  // resolveEffectivePermissions/assertPermission look up a
  // useroutletrole row keyed on (ctx.userId, outletId) — scoped to the
  // caller's own identity, not an arbitrary lookup. A foreign-shop outletId
  // simply matches no row (returns null / falls through to base role
  // logic), it can't grant or reveal anything.
  "branch-roles/branch-roles.service.ts:resolveEffectivePermissions",
  "branch-roles/branch-roles.service.ts:assertPermission",
  // unassign checks ownership via a relation filter
  // (`user: { shopId: ctx.shopId }`) rather than a direct outlet.findFirst —
  // a real check, just a different marker shape than the others.
  "branch-roles/branch-roles.service.ts:unassign",
  // Storefront public product reads — outletId only narrows a nested stock
  // relation's own `where` underneath a product already resolved via
  // shopSlug -> shop.id, same reasoning as the products.service.ts include
  // builders above. A foreign outletId yields an empty nested stock read,
  // never another shop's product data.
  "public/public.service.ts:getTemplate",
  "public/public.service.ts:getCollectionBySlug",
  "public/public.service.ts:getHomepageTemplates",
  "public/public.service.ts:listProducts",
  "public/public.service.ts:getProduct",
  "public/public.service.ts:getProductBySlug",
  "public/public.service.ts:getRelatedProducts",
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".service.ts") && !entry.name.endsWith(".spec.ts")) out.push(full);
  }
}

const files = [];
walk(ROOT, files);

const CONTROL_KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "function", "return",
]);

const METHOD_START = /^\s*(private\s+|public\s+|protected\s+)?(static\s+)?(async\s+)?([a-zA-Z_$][\w$]*)\s*\(/;

function findMatchingBraceEnd(lines, startLine) {
  let depth = 0;
  let seenOpen = false;
  for (let i = startLine; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === "{") {
        depth++;
        seenOpen = true;
      } else if (ch === "}") {
        depth--;
        if (seenOpen && depth === 0) return i;
      }
    }
  }
  return lines.length - 1;
}

// A call-statement/array-element sitting alone on its own line (very common
// now that raw SQL params are one-per-line, e.g. `generateOpaqueToken(),`)
// closes its own parens and is immediately followed by `,`/`;` and nothing
// else — a real method declaration never does that (it either continues
// the signature onto more lines, or closes with `{` right there).
const CALL_STATEMENT_END = /\)\s*[,;]?\s*$/;

const flagged = [];
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split("\n");

  // Tracks whether line i *starts* inside a multi-line template literal
  // (backtick string) — SQL text spanning several lines (e.g. `VALUES (?,
  // ?, ?)` on its own continuation line) reads as plain text, not JS, and
  // must never be scanned for a method declaration. Approximate on purpose
  // (naive backtick parity, no ${...} awareness) — good enough given this
  // file's own "heuristic, not a real parser" philosophy.
  const startsInTemplate = new Array(lines.length).fill(false);
  let inTemplate = false;
  for (let i = 0; i < lines.length; i++) {
    startsInTemplate[i] = inTemplate;
    const backticks = (lines[i].match(/`/g) || []).length;
    if (backticks % 2 === 1) inTemplate = !inTemplate;
  }

  for (let i = 0; i < lines.length; i++) {
    if (startsInTemplate[i]) continue;
    if (CALL_STATEMENT_END.test(lines[i].trim()) && !lines[i].includes("{")) continue;
    const m = lines[i].match(METHOD_START);
    if (!m) continue;
    const methodName = m[4];
    if (CONTROL_KEYWORDS.has(methodName)) continue;
    if (ALLOWLIST.includes(`${rel}:${methodName}`)) continue;

    // Scan from the signature line to the opening `{` to find the parameter
    // list (may span multiple lines), then to the matching closing brace.
    let sigEnd = i;
    while (sigEnd < lines.length && !lines[sigEnd].includes("{")) sigEnd++;
    const signature = lines.slice(i, sigEnd + 1).join("\n");
    if (!/\boutletId\b/.test(signature)) continue;

    const bodyEnd = findMatchingBraceEnd(lines, sigEnd);
    const body = lines.slice(i, bodyEnd + 1).join("\n");
    if (OWNERSHIP_MARKERS.some((marker) => body.includes(marker))) continue;

    flagged.push({ rel, methodName, line: i + 1 });
  }
}

if (flagged.length === 0) {
  console.log("check-outlet-scoping: no violations — every method taking outletId has an adjacent ownership check or is allowlisted.");
  process.exit(0);
}

console.log(`check-outlet-scoping: ${flagged.length} method(s) accept outletId with no adjacent ownership check:\n`);
for (const { rel, methodName, line } of flagged) {
  console.log(`  ${rel}:${line} — ${methodName}()`);
}
console.log("\nEither add `await this.prisma.outlet.findFirst({ where: { id: outletId, shopId: ctx.shopId } })` (or equivalent) before using outletId in a write, or add an ALLOWLIST entry in tools/check-outlet-scoping.js with a one-line reason if this is a false positive.");
process.exit(1);
