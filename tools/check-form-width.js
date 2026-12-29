#!/usr/bin/env node
// Static heuristic for the two *mechanically checkable* causes of a form
// section leaving dead space on the right: a hardcoded non-responsive
// `grid-cols-N` (N>=2), and a text-entry element with a fixed Tailwind
// width instead of `w-full`. Grep-based, not an AST parse — same "good
// enough for this repo's size" tradeoff as check-page-width.js, and the
// same honesty about it: this catches code-level antipatterns, NOT whether
// a PageShell variant is too narrow for its content (that's a rendered-
// width measurement, a design judgment a static regex can't make — see
// tools/screenshot/measure.js for the runtime check that actually caught
// the ProductForm.tsx `variant="form"` bug this script would have missed,
// since that file used `w-full` inputs and responsive grids throughout;
// the bug was which PageShell variant wrapped them, not any pattern below).
//
// Deliberate non-responsive grids (fixed-geometry widgets, not form sections)
// are listed in ALLOWLIST below, one entry per finding with a reason. An entry
// is keyed by file + the exact class string (line numbers drift), and an entry
// that no longer matches anything fails the run, so the list cannot rot.
//
// Run: node tools/check-form-width.js

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SCAN_DIRS = ["admin/app", "admin/components", "storefront/app", "storefront/components"];

const BREAKPOINT_PREFIX = /(?:^|\s)(?:sm|md|lg|xl|2xl):grid-cols-/;
const BARE_GRID_COLS = /(?:^|\s)grid-cols-([2-9]|1[0-9])\b/;

// Input types that are legitimately fixed-size, never full-width.
const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "range", "color", "file", "hidden", "button", "submit"]);
const FIXED_WIDTH_CLASS = /(?:^|\s)w-(\d+|\[[^\]]+\])(?!\S)/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(entry.name)) out.push(full);
  }
  return out;
}

function findClassNameStrings(src) {
  // className="..." or className={`...`} — only the literal/template parts;
  // a fully dynamic className (e.g. built entirely from a variable) isn't
  // visible to a grep-based check and is out of scope, same limitation
  // check-page-width.js accepts for raw max-w- detection.
  const strings = [];
  const re = /className\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g;
  let m;
  while ((m = re.exec(src))) strings.push({ text: m[1] ?? m[2] ?? m[3], index: m.index });
  return strings;
}

function lineOf(src, index) {
  return src.slice(0, index).split("\n").length;
}

function checkNonResponsiveGrid(file, src, violations) {
  for (const { text, index } of findClassNameStrings(src)) {
    if (!BARE_GRID_COLS.test(text)) continue;
    if (BREAKPOINT_PREFIX.test(text)) continue; // has a responsive override somewhere — fine
    violations.push({
      file,
      line: lineOf(src, index),
      kind: "non-responsive-grid-cols",
      detail: text.trim(),
    });
  }
}

function checkFixedWidthInputs(file, src, violations) {
  // Matches <input ...>, <textarea ...>, <select ...> — including
  // self-closing and multi-line attribute lists (JSX rarely puts a bare
  // `>` inside an attribute value in this codebase's style).
  const tagRe = /<(input|textarea|select)\b([^>]*)>/gis;
  let m;
  while ((m = tagRe.exec(src))) {
    const [, tag, attrs] = m;
    const typeMatch = attrs.match(/\btype\s*=\s*["']([a-z]+)["']/i);
    if (typeMatch && NON_TEXT_INPUT_TYPES.has(typeMatch[1].toLowerCase())) continue;

    const classMatch = attrs.match(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/);
    if (!classMatch) continue; // no literal class to check — e.g. relies on a shared wrapper component
    const cls = classMatch[1] ?? classMatch[2] ?? classMatch[3];
    if (/(?:^|\s)w-full\b/.test(cls)) continue;
    if (!FIXED_WIDTH_CLASS.test(cls)) continue;

    violations.push({
      file,
      line: lineOf(src, m.index),
      kind: "fixed-width-input",
      detail: `<${tag}> class="${cls.trim()}"`,
    });
  }
}

const ALLOWLIST = [
  { file: "storefront/app/[shop]/orders/[token]/page.tsx", detail: "grid grid-cols-5 gap-1", reason: "order progress stepper, one column per status step, labels are short and wrap" },
  { file: "admin/app/affiliate/page.tsx", detail: "grid grid-cols-3 text-center", reason: "three stat tiles (approved/pending/rejected), a summary strip not a form" },
  { file: "admin/components/rider/OfferScreen.tsx", detail: "mt-5 grid grid-cols-3 gap-2.5", reason: "three short figures (cash, items, latest time) on the phone-only offer screen, from the approved design" },
  { file: "admin/components/pos/BookingsPage.tsx", detail: "grid grid-cols-3 gap-2", reason: "times to choose from, short words on big buttons" },
  { file: "admin/components/pos/BookingsPage.tsx", detail: "grid grid-cols-2 gap-3", reason: "number of guests beside the day, both short" },
  { file: "storefront/components/guest/BookTable.tsx", detail: "grid grid-cols-3 gap-2 min-[400px]:grid-cols-4", reason: "the next seven days, a short name and a date each" },
  { file: "storefront/components/guest/KioskPage.tsx", detail: "grid grid-cols-3 gap-2.5", reason: "number pad, always three columns" },
  { file: "admin/components/pos/FloorView.tsx", detail: "grid flex-1 grid-cols-4 content-start gap-3 p-4", reason: "grey squares while the tables load" },
  { file: "admin/components/pos/QuestionsCard.tsx", detail: "grid grid-cols-2 gap-3", reason: "two short numbers, at least and at most" },
  { file: "admin/components/pos/sheets.tsx", detail: "grid grid-cols-4 gap-1.5", reason: "the four courses in one row, checked at 320 px" },
  { file: "admin/components/pos/table-sheets.tsx", detail: "grid grid-cols-4 gap-2", reason: "number of guests, 1 to 8" },
  { file: "admin/components/pos/BillPanel.tsx", detail: "grid grid-cols-3 gap-1 px-2 pt-1", reason: "three short buttons with icons under the bill (discount, hold, clear)" },
  { file: "admin/components/pos/PayScreen.tsx", detail: "grid grid-cols-2 gap-2", reason: "payment methods, four big buttons, two by two on every screen" },
  { file: "admin/components/pos/PayScreen.tsx", detail: "grid grid-cols-3 gap-2", reason: "split shares (1 of 2, 1 of 3, 1 of 4)" },
  { file: "admin/components/pos/SalesList.tsx", detail: "grid grid-cols-2 gap-2", reason: "two short buttons side by side, and the refund reasons" },
  { file: "admin/components/pos/TillApp.tsx", detail: "grid grid-cols-2 gap-2 px-1 pb-4", reason: "category buttons in the phone sheet" },
  { file: "admin/components/pos/parts.tsx", detail: "grid grid-cols-3 gap-2", reason: "number pad, always three columns" },
  { file: "admin/components/pos/sheets.tsx", detail: "grid grid-cols-2 gap-2", reason: "sizes and colours to choose from, big buttons" },
  { file: "admin/components/pos/sheets.tsx", detail: "grid grid-cols-3 gap-2", reason: "discount kind: percent, amount, code" },
  { file: "admin/components/pos/sheets.tsx", detail: "grid grid-cols-4 gap-2", reason: "quick percentages: 5, 10, 15, 20" },
  { file: "admin/app/buying/bills/[id]/page.tsx", detail: "grid grid-cols-2 gap-4", reason: "short facts of a bill (dates, numbers), two by two, checked at 320 px" },
  { file: "admin/app/buying/orders/[id]/page.tsx", detail: "grid grid-cols-2 gap-4", reason: "short facts of an order, two by two, checked at 320 px" },
  { file: "admin/app/buying/suppliers/[id]/page.tsx", detail: "grid grid-cols-2 gap-4", reason: "short facts and the supplier's record, two by two, checked at 320 px" },
  { file: "admin/components/buying/BillForm.tsx", detail: "grid grid-cols-2 items-end gap-3", reason: "total and tax as they are on the paper, side by side to compare" },
  { file: "admin/components/buying/SupplierModals.tsx", detail: "grid grid-cols-2 gap-3", reason: "pairs of short fields (unit and quantity, price and currency, from and to), checked at 320 px" },
  { file: "admin/components/buying/parts.tsx", detail: "grid grid-cols-5", reason: "the five steps of a purchase in one row, checked at 320 px" },
  { file: "admin/components/company/CompanyPayModal.tsx", detail: "grid grid-cols-2 gap-4", reason: "short fields of one payment (amount and day, how and reference), checked at 320 px" },
  { file: "admin/components/company/StatementBox.tsx", detail: "mb-4 grid max-w-md grid-cols-2 gap-3", reason: "from and to, checked at 320 px" },
  { file: "storefront/app/[shop]/company-invoice/[token]/page.tsx", detail: "mt-4 grid grid-cols-2 gap-x-8 gap-y-3 text-sm", reason: "short facts of an invoice, two by two, checked at 320 px" },
  { file: "storefront/components/company/QuoteActions.tsx", detail: "mb-3 inline-grid grid-cols-2 rounded-lg border border-stroke p-1", reason: "a switch between two short words, type or draw" },
  { file: "storefront/components/company/QuoteSheet.tsx", detail: "mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm", reason: "short facts of a quote, two by two, checked at 320 px" },
  { file: "admin/components/PresetThumbnails.tsx", detail: "grid grid-cols-3 gap-1 flex-1", reason: "fixed 3x3 thumbnail of a layout preset" },
  { file: "admin/components/theme-builder/DesignPanel.tsx", detail: "grid grid-cols-2 gap-2.5", reason: "two template pictures side by side in the 340px panel, and on a phone" },
  { file: "admin/components/theme-builder/fields/FieldControl.tsx", detail: "grid aspect-[16/9] w-full max-w-56 grid-cols-3 max-md:aspect-auto max-md:h-36 max-md:max-w-64 overflow-hidden rounded-xl border border-border bg-page dark:border-white/15 dark:bg-white/5", reason: "3x3 position picker drawn as a small photo" },
  { file: "admin/components/theme-builder/fields/FieldControl.tsx", detail: "grid grid-cols-4 gap-1.5 max-md:grid-cols-3", reason: "picture choices, already three columns on a phone" },
  { file: "admin/components/theme-builder/fields/HeaderLayoutField.tsx", detail: "grid grid-cols-2 gap-2", reason: "small drawings of the header layouts" },
  { file: "admin/components/ui/ColorPicker.tsx", detail: "grid grid-cols-8 gap-1", reason: "swatch palette popover, fixed geometry" },
  { file: "admin/components/ui/DateTimePicker.tsx", detail: "grid grid-cols-7 gap-y-1 text-center text-xs text-text-faint mb-1", reason: "calendar weekday header, always 7 columns" },
  { file: "admin/components/ui/DateTimePicker.tsx", detail: "grid grid-cols-7 gap-y-1 text-center text-sm mb-3", reason: "calendar day grid, always 7 columns" },
  { file: "storefront/components/checkout/DeliveryDateCalendar.tsx", detail: "grid grid-cols-7 gap-1 mb-1", reason: "calendar weekday header, always 7 columns" },
  { file: "storefront/components/checkout/DeliveryDateCalendar.tsx", detail: "grid grid-cols-7 gap-1 max-md:gap-0", reason: "calendar day grid, always 7 columns" },
];

const files = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)));
const found = [];
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  checkNonResponsiveGrid(file, src, found);
  checkFixedWidthInputs(file, src, found);
}
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, "/");
const used = new Set();
const violations = found.filter((v) => {
  const i = ALLOWLIST.findIndex((a) => a.file === rel(v.file) && a.detail === v.detail);
  if (i < 0) return true;
  used.add(i);
  return false;
});
const stale = ALLOWLIST.filter((_, i) => !used.has(i));
if (stale.length) {
  console.log("check-form-width: stale ALLOWLIST entries (no longer match anything, remove them):");
  for (const a of stale) console.log(`  ${a.file}  ${a.detail}`);
  process.exit(1);
}

if (violations.length === 0) {
  console.log("check-form-width: no violations — no bare multi-column grid-cols- or fixed-width text inputs found.");
  process.exit(0);
}

console.log(`check-form-width: ${violations.length} possible violation(s):\n`);
for (const v of violations) {
  console.log(`${rel(v.file)}:${v.line}  [${v.kind}]  ${v.detail}`);
}
process.exit(1);
