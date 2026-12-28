#!/usr/bin/env node
// An online order that is not paid yet is not an order (order.awaitingPayment = 1).
// Every statement in backend/src that touches the `order` table must therefore either
//   - say so in its own SQL (mention awaitingPayment), or
//   - be listed in tools/unpaid-orders-allowlist.txt with a reason.
//
// The allowlist is one line per file and enclosing function:
//   path/from/backend/src.ts#functionName  reason
// so moving code inside a function does not break it, and a new function has to decide.
//
// Usage: node tools/check-unpaid-orders.js [--list]
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'backend', 'src');
const ts = require(path.join(ROOT, 'backend', 'node_modules', 'typescript'));
const LIST = path.join(__dirname, 'unpaid-orders-allowlist.txt');

const TOUCHES = /\b(FROM|JOIN|UPDATE)\s+`order`/i;

function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return filesIn(full);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [full] : [];
  });
}

// Raw text of a string or template, with `${...}` kept as written.
function sqlOf(node, source) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  if (ts.isTemplateExpression(node))
    return node.getText(source).replace(/\\`/g, '`');
  return null;
}

function ownerOf(node) {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name)
      return n.name.getText();
    if (ts.isVariableDeclaration(n) && n.parent?.parent?.parent && ts.isSourceFile(n.parent.parent.parent))
      return n.name.getText();
  }
  return '(file)';
}

function findStatements() {
  const found = [];
  for (const file of filesIn(SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('`order')) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      const sql = sqlOf(node, source);
      if (sql !== null && TOUCHES.test(sql)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push({
          key: `${path.relative(SRC, file).replace(/\\/g, '/')}#${ownerOf(node)}`,
          line: line + 1,
          sql,
          ok: /awaitingPayment|EXCLUDE_CANCELLED/.test(sql),
        });
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

const allow = new Map();
if (fs.existsSync(LIST)) {
  for (const raw of fs.readFileSync(LIST, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [key, ...reason] = line.split(/\s+/);
    allow.set(key, reason.join(' '));
  }
}

const statements = findStatements();
const open = statements.filter((s) => !s.ok && !allow.has(s.key));
if (process.argv.includes('--list')) {
  for (const s of open) console.log(`${s.key}:${s.line}\n${s.sql.replace(/^/gm, '    ')}\n`);
  console.log(`${open.length} open of ${statements.length}`);
  process.exit(0);
}
const used = new Set(statements.filter((s) => !s.ok).map((s) => s.key));
const problems = [
  ...open.map((s) => `${s.key} (line ${s.line}) reads or writes the order table without saying what happens to an order that is not paid yet`),
  ...[...allow].filter(([k]) => !used.has(k)).map(([k]) => `${k} is on the allowlist but no longer needs to be`),
  ...[...allow].filter(([, r]) => r.length < 8).map(([k]) => `${k} has no reason on the allowlist`),
];
if (problems.length) {
  console.error(problems.join('\n'));
  console.error('\nAdd "awaitingPayment = 0" to the query, or a line with a reason to tools/unpaid-orders-allowlist.txt.');
  process.exit(1);
}
console.log(`ok: ${statements.length} statements on the order table, all decided`);
