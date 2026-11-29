#!/usr/bin/env node
// House rule: no native browser dialogs (window.confirm / alert / prompt) in the
// admin or the storefront. They cannot be styled, ignore RTL, block the page and
// read as a scam prompt on a shop. Use admin/lib/dialogs.tsx (confirmDialog /
// promptDialog, built on the shared Modal) or an in-page component instead.
//
// Parses each source file with TypeScript, so comments and strings never count,
// and a local binding with the same name (a prop called `prompt`, a method
// `adapter.confirm(...)`) is not a native dialog. Flags:
//   - window.confirm / globalThis.alert / self.prompt / top.confirm ... (any of
//     window, globalThis, self, top, parent, frames), dotted or ["bracketed"];
//   - a bare confirm / alert / prompt reference when the file declares no
//     binding of that name (so it can only be the global).
// Tests (*.test.* / *.spec.*), .d.ts, node_modules, .next and public/ are skipped.
// Uses backend's `typescript` (CI installs only backend).
//
//   node tools/check-native-dialogs.js            scan
//   node tools/check-native-dialogs.js --self-test prove the scanner works
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ts = require(path.join(ROOT, 'backend', 'node_modules', 'typescript'));

const NAMES = new Set(['confirm', 'alert', 'prompt']);
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self', 'top', 'parent', 'frames']);

// repo-relative path -> reason this file may keep a native dialog.
// A stale entry (file no longer has a hit) fails the run.
const ALLOWLIST = {};

const ROOTS = ['admin', 'storefront'];

function scriptKind(file) {
  if (/\.tsx$/.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(file)) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function findHits(file, src) {
  if (!/\b(confirm|alert|prompt)\b/.test(src)) return [];
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, scriptKind(file));

  // Every binding name the file declares (variables, destructured names,
  // parameters, functions, classes, imports). A bare reference to one of these
  // is the local, not the global.
  const declared = new Set();
  const collect = (n) => {
    if (
      (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n) ||
        ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassDeclaration(n) ||
        ts.isImportSpecifier(n) || ts.isImportClause(n) || ts.isNamespaceImport(n) ||
        ts.isImportEqualsDeclaration(n)) &&
      n.name && ts.isIdentifier(n.name) && NAMES.has(n.name.text)
    ) {
      declared.add(n.name.text);
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  const lines = [];
  const at = (n) => lines.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
  const isGlobalObject = (e) => ts.isIdentifier(e) && GLOBAL_OBJECTS.has(e.text);

  const visit = (n) => {
    if (ts.isPropertyAccessExpression(n) && NAMES.has(n.name.text) && isGlobalObject(n.expression)) {
      at(n);
    } else if (
      ts.isElementAccessExpression(n) && isGlobalObject(n.expression) &&
      ts.isStringLiteralLike(n.argumentExpression) && NAMES.has(n.argumentExpression.text)
    ) {
      at(n);
    } else if (ts.isIdentifier(n) && NAMES.has(n.text) && !declared.has(n.text) && isValueReference(n)) {
      at(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lines;
}

// True when this identifier is used as a value (a call, an argument, a JSX
// expression), not as a property name, a member name or a declaration.
function isValueReference(id) {
  const p = id.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false; // x.confirm
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) ||
    ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p) ||
    ts.isEnumMember(p)) && p.name === id) return false; // { confirm: ... }, confirm() {}
  if (ts.isJsxAttribute(p)) return false; // <X confirm={...} />
  if (ts.isBindingElement(p) && p.propertyName === id) return false; // { confirm: ok } = ...
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isQualifiedName(p) || ts.isTypeReferenceNode(p)) return false;
  return true;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.next' || e.name === 'public' || e.name.startsWith('.')) continue;
      walk(p, out);
    } else if (
      /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(e.name) &&
      !/\.(spec|test)\.[cm]?[jt]sx?$/.test(e.name) &&
      !e.name.endsWith('.d.ts')
    ) {
      out.push(p);
    }
  }
  return out;
}

function selfTest() {
  const cases = [
    ['window.confirm', 'a.ts', 'if (window.confirm("x")) go();', 1],
    ['window.alert', 'a.ts', 'window.alert("x");', 1],
    ['window.prompt', 'a.ts', 'const u = window.prompt("Link URL");', 1],
    ['globalThis.confirm', 'a.ts', 'globalThis.confirm("x");', 1],
    ['self.alert', 'a.ts', 'self.alert("x");', 1],
    ['bracketed window["confirm"]', 'a.ts', 'window["confirm"]("x");', 1],
    ['bare confirm', 'a.ts', 'if (!confirm("Delete?")) return;', 1],
    ['bare alert', 'a.ts', 'alert("x");', 1],
    ['bare prompt', 'a.ts', 'const v = prompt("x");', 1],
    ['bare reference passed as handler', 'a.tsx', 'const b = <button onClick={() => alert("x")} />;', 1],
    ['aliased reference', 'a.ts', 'const ask = window.confirm; ask("x");', 1],
    ['member call on another object', 'a.ts', 'await adapter.confirm(code);', 0],
    ['local function named confirm', 'a.ts', 'async function confirm() {} confirm();', 0],
    ['destructured prop named prompt', 'a.tsx', 'function C({ prompt }: { prompt: (s: string) => string }) { return <p>{prompt("x")}</p>; }', 0],
    ['object key and JSX attribute', 'a.tsx', 'const o = { confirm: 1, alert() {} }; const e = <X prompt="a" />;', 0],
    ['comment ignored', 'a.ts', '// window.confirm("x")\n/* alert("y") */ const a = 1;', 0],
    ['string ignored', 'a.ts', 'const s = "window.confirm(x)";', 0],
    ['confirmDialog is fine', 'a.ts', 'await confirmDialog({ message: "x" });', 0],
  ];
  let bad = 0;
  for (const [name, file, src, want] of cases) {
    const got = findHits(file, src).length;
    if (got !== want) { console.error(`self-test FAIL: ${name} (want ${want}, got ${got})`); bad++; }
  }
  if (bad) process.exit(1);
  console.log(`self-test ok (${cases.length} cases)`);
}

if (process.argv.includes('--self-test')) { selfTest(); process.exit(0); }

const hitsByFile = {};
for (const f of ROOTS.flatMap((r) => walk(path.join(ROOT, r)))) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  const lines = findHits(f, fs.readFileSync(f, 'utf8'));
  if (lines.length) hitsByFile[rel] = lines;
}

let fail = false;
for (const [rel, lines] of Object.entries(hitsByFile)) {
  if (ALLOWLIST[rel]) continue;
  fail = true;
  console.error(`native browser dialog: ${rel}:${lines.join(',')}`);
}
for (const rel of Object.keys(ALLOWLIST)) {
  if (!hitsByFile[rel]) { fail = true; console.error(`stale ALLOWLIST entry (no hit left): ${rel}`); }
}
if (fail) {
  console.error('\nUse confirmDialog / promptDialog from admin/lib/dialogs.tsx (or an in-page component) instead of window.confirm, alert or prompt.');
  process.exit(1);
}
console.log('no-native-dialogs: ok');
