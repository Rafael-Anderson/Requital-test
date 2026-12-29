#!/usr/bin/env node
// Every text a shopper reads, with its Arabic beside its English, is in ONE file:
//   i18n/shopper-arabic.json   { "sections": { "Cart": { "English": "Arabic" } } }
// A native speaker checks i18n/shopper-arabic.csv (the same texts, opens in Excel).
// "new" in the json lists the texts added since the list was last given to a reader: they
// stand on top of the csv, marked NEW. Add yours there; empty it after a review.
//
//   node tools/arabic-texts.js --write        after changing the file: writes the copies the
//                                             storefront and the backend use, and the csv
//   node tools/arabic-texts.js --missing      lists the texts in the code without Arabic
//   node tools/arabic-texts.js --from-csv F   takes the corrected csv back into the file
//   node tools/arabic-texts.js                fails when a text has no Arabic, an Arabic text is
//                                             no longer used, a {placeholder} differs, or a copy
//                                             is out of date. Both apps' unit tests run this.
//
// A text is found in the code by the call around it: t('..'), tn(n, 'one', 'many'),
// msg('..') and heading('..'), in files that import shopper-text or lib/i18n.
// "Texts from the server" are messages the backend answers with; the storefront looks them
// up, so they are not found in its code and are never reported as unused.
// "Texts our theme templates start with" are words the owner has not changed yet. They live
// in saved themes, so they get their own list (THEME_TEXTS) that only theme texts are looked
// up in; themes/theme-arabic.spec.ts and the admin's sections test check that none is missing.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MASTER = path.join(ROOT, 'i18n/shopper-arabic.json');
const CSV = path.join(ROOT, 'i18n/shopper-arabic.csv');
const SERVER = 'Texts from the server';
const THEME = 'Texts our theme templates start with';
const APPS = {
  backend: {
    dirs: ['backend/src'],
    imports: /shopper-text'/,
    out: 'backend/src/common/arabic.generated.ts',
  },
  storefront: {
    dirs: ['storefront/app', 'storefront/components', 'storefront/lib', 'storefront/hooks'],
    imports: /lib\/i18n|\.\/i18n/,
    out: 'storefront/lib/i18n/arabic.generated.ts',
  },
};

const ts = () =>
  require(
    require.resolve('typescript', {
      paths: ['backend', 'storefront', 'admin'].map((a) => path.join(ROOT, a)),
    }),
  );

function files(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules') files(p, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.(spec|test|generated)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

// The place of the text among the arguments of each call.
const CALLS = { t: 0, msg: 0, heading: 0, inArabic: 0, tn: 2 };

function textsOf(app) {
  const T = ts();
  const found = new Map();
  for (const dir of APPS[app].dirs)
    for (const file of files(path.join(ROOT, dir))) {
      const code = fs.readFileSync(file, 'utf8');
      if (!APPS[app].imports.test(code)) continue;
      const tree = T.createSourceFile(file, code, T.ScriptTarget.Latest, true, file.endsWith('x') ? T.ScriptKind.TSX : T.ScriptKind.TS);
      const take = (n) => {
        if (!n) return;
        if (T.isStringLiteralLike(n)) {
          if (!found.has(n.text)) found.set(n.text, `${path.relative(ROOT, file)}:${tree.getLineAndCharacterOfPosition(n.pos).line + 1}`);
        } else if (T.isConditionalExpression(n)) {
          take(n.whenTrue);
          take(n.whenFalse);
        } else if (T.isParenthesizedExpression(n)) take(n.expression);
      };
      const walk = (n) => {
        if (T.isCallExpression(n) && T.isIdentifier(n.expression) && n.expression.text in CALLS) take(n.arguments[CALLS[n.expression.text]]);
        T.forEachChild(n, walk);
      };
      walk(tree);
    }
  return found;
}

const readMaster = () => JSON.parse(fs.readFileSync(MASTER, 'utf8'));
const allTexts = (m) => Object.values(m.sections).flatMap((s) => Object.entries(s));
const generated = (entries, theme) =>
  `// Written by tools/arabic-texts.js from i18n/shopper-arabic.json. Do not edit.\nexport const ARABIC: Record<string, string | Record<string, string>> = ${JSON.stringify(Object.fromEntries(entries), null, 2)};\n\nexport const THEME_TEXTS: Record<string, string> = ${JSON.stringify(theme, null, 2)};\n`;

function csvOf(m) {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const isNew = (where, en) => (m.new?.[where] ?? []).includes(en);
  const rows = [];
  for (const [where, texts] of Object.entries(m.sections))
    for (const [en, ar] of Object.entries(texts))
      for (const [form, value] of typeof ar === 'string' ? [['', ar]] : Object.entries(ar)) rows.push([isNew(where, en) ? 'NEW' : '', where, en, form, value, '']);
  // The new ones on top: somebody who read the list before starts there.
  rows.sort((a, b) => (b[0] ? 1 : 0) - (a[0] ? 1 : 0));
  rows.unshift(['New since the last list', 'Where', 'English', 'Form', 'Arabic', 'Your correction or comment']);
  return '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') rows.at(-1).push(cell), (cell = '');
    else if (c === '\n') rows.at(-1).push(cell), (cell = ''), rows.push([]);
    else if (c !== '\r' && c !== '\ufeff') cell += c;
  }
  if (cell) rows.at(-1).push(cell);
  return rows.filter((r) => r.length > 3);
}

// What each app gets, and everything that is wrong.
function build(only) {
  const m = readMaster();
  const theme = m.sections[THEME] ?? {};
  const entries = allTexts({ sections: { ...m.sections, [THEME]: {} } });
  const master = new Map();
  const problems = [];
  for (const [en, ar] of Object.entries(theme)) if (!ar.trim()) problems.push(`empty: ${en}`);
  for (const [en, ar] of entries) {
    if (master.has(en)) problems.push(`twice in the file: ${en}`);
    master.set(en, ar);
    const holes = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
    const forms = typeof ar === 'string' ? [ar] : Object.values(ar);
    if (typeof ar !== 'string' && !ar.other) problems.push(`no "other" form: ${en}`);
    for (const f of forms) {
      if (!f.trim()) problems.push(`empty: ${en}`);
      if (/[\u0660-\u0669\u06f0-\u06f9\u2014]/.test(f)) problems.push(`use the digits 0 to 9 and no long dash: ${f}`);
      if (typeof ar === 'string' ? holes(f) !== holes(en) : holes(f).replace(/\{n\},?/, '') !== holes(en).replace(/\{n\},?/, ''))
        problems.push(`placeholders differ: ${en} -> ${f}`);
    }
  }
  const server = new Set(Object.keys(m.sections[SERVER] ?? {}));
  for (const [where, texts] of Object.entries(m.new ?? {}))
    for (const en of texts) if (!(en in (m.sections[where] ?? {}))) problems.push(`marked new but not in "${where}": ${en}`);
  const used = new Set();
  const missing = [];
  const out = {};
  for (const app of Object.keys(APPS)) {
    const found = textsOf(app);
    for (const [en, where] of found) {
      used.add(en);
      if (!master.has(en) && (!only || only === app)) missing.push(`${where}  ${JSON.stringify(en)}`);
    }
    out[APPS[app].out] = generated(entries.filter(([en]) => found.has(en) || (app === 'storefront' && server.has(en))), theme);
  }
  for (const en of master.keys()) if (!used.has(en) && !server.has(en)) problems.push(`no longer used: ${en}`);
  // The theme builder shows the owner which of our words are used until they write their own.
  out['admin/lib/theme/arabic-starter.generated.ts'] = `// Written by tools/arabic-texts.js from i18n/shopper-arabic.json. Do not edit.\nexport const THEME_TEXTS: Record<string, string> = ${JSON.stringify(theme, null, 2)};\n`;
  out[path.relative(ROOT, CSV)] = csvOf(m);
  return { m, out, missing, problems };
}

function main(args) {
  if (args[0] === '--from-csv') {
    const m = readMaster();
    let changed = 0;
    const [head, ...rows] = parseCsv(fs.readFileSync(args[1], 'utf8'));
    // An older list has no column for what is new.
    const at = Math.max(0, head.indexOf('Where'));
    for (const [where, en, form, ar] of rows.map((r) => r.slice(at))) {
      const s = m.sections[where];
      if (!s || !(en in s) || !ar.trim()) continue;
      if ((form ? s[en][form] : s[en]) !== ar) changed++;
      if (form) s[en][form] = ar;
      else s[en] = ar;
    }
    fs.writeFileSync(MASTER, JSON.stringify(m, null, 2) + '\n');
    console.log(`${changed} texts changed. Now run: node tools/arabic-texts.js --write`);
    return 0;
  }
  const { out, missing, problems } = build();
  if (args[0] === '--missing') {
    console.log(missing.join('\n') || 'none');
    return 0;
  }
  if (args[0] === '--write') {
    for (const [f, text] of Object.entries(out)) {
      fs.mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true });
      fs.writeFileSync(path.join(ROOT, f), text);
    }
  }
  for (const [f, text] of Object.entries(out)) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) problems.push(`${f} is out of date: node tools/arabic-texts.js --write`);
  }
  for (const x of missing) problems.push(`no Arabic: ${x}`);
  if (problems.length) {
    console.error(problems.join('\n'));
    return 1;
  }
  console.log('Every shopper text has Arabic.');
  return 0;
}

module.exports = { build, readMaster, MASTER };
if (require.main === module) process.exit(main(process.argv.slice(2)));
