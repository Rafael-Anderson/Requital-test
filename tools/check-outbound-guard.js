#!/usr/bin/env node
/*
 * Outbound guardrail. Outside production the backend must not be able to reach
 * a real third party by accident, so every provider call goes through
 * backend/src/common/outbound-guard.ts (`outboundFetch('<provider>')`). This
 * fails when backend/src reaches the network any other way:
 *   - a bare fetch(...) or globalThis.fetch
 *   - an HTTP library import (http, https, axios, undici, got, node-fetch)
 *   - new Stripe(...) / new Anthropic(...) outside the one file that guards them
 * Spec files are ignored. An ALLOW entry needs a reason.
 *
 *   node tools/check-outbound-guard.js [--self-test]
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'backend', 'src');
const ALLOW = {
  'common/outbound-guard.ts': 'the guard itself',
  'common/safe-fetch.ts': 'downloads a merchant-supplied image URL, not a provider; has its own SSRF rules',
  'ready-to-sell/web-look.ts': 'opens a shop\'s own public pages, not a provider; public addresses only in production',
  'common/nominatim.ts': 'public address lookup: no account, sends no order or merchant record',
  'common/password-policy/breach-check.ts': 'k-anonymity range lookup: no account, sends five hash characters',
  'common/error-tracking/http-error-tracking.provider.ts': 'our own webhook, called only when its URL is set',
  'shopify/shopify-app-home.page.ts': 'fetch inside a page script that runs in the merchant\'s browser',
  'payments/providers/stripe-payment.provider.ts': 'builds the Stripe client after assertOutboundAllowed',
  'billing/billing-stripe.service.ts': 'builds the Stripe client after assertOutboundAllowed; a loopback fake skips it, never in production',
  'scan/extractors/anthropic-client.ts': 'builds the Anthropic client after assertOutboundAllowed',
};
const RULES = [
  [/(?<![\w.$])fetch\s*\(/, 'bare fetch(...)'],
  [/\bglobal(This)?\.fetch\b/, 'globalThis.fetch'],
  [/(from|require\()\s*['"](node:)?(https?|axios|undici|got|node-fetch)['"]/, 'HTTP library import'],
  [/\bnew (Stripe|Anthropic)\s*\(/, 'provider SDK client'],
];

function findings(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, '').replace(/\s\/\/ .*$/, '');
    for (const [re, what] of RULES) if (re.test(code)) out.push({ line: i + 1, what });
  });
  return out;
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [p] : [];
  });
}

if (process.argv.includes('--self-test')) {
  const cases = [
    ['const r = await fetch(url, {', 1],
    ['  (i) => globalThis.fetch(i),', 1],
    ["import axios from 'axios';", 1],
    ["import * as https from 'node:https';", 1],
    ['const s = new Stripe(key);', 1],
    ["const r = await outboundFetch('slider')(url);", 0],
    ['  // under test nothing calls fetch() here', 0],
    ['const r = await this.fetchImpl(url);', 0],
    ['const r = await safeFetch(url);', 0],
  ];
  for (const [src, want] of cases) {
    const got = findings(src).length;
    if (got !== want) {
      console.error(`self-test failed (${got} != ${want}): ${src}`);
      process.exit(1);
    }
  }
  console.log(`self-test ok (${cases.length} cases)`);
  process.exit(0);
}

let bad = 0;
const used = new Set();
for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file).split(path.sep).join('/');
  const hits = findings(fs.readFileSync(file, 'utf8'));
  if (!hits.length) continue;
  if (ALLOW[rel]) {
    used.add(rel);
    continue;
  }
  for (const h of hits) {
    bad++;
    console.error(`backend/src/${rel}:${h.line} ${h.what}: use outboundFetch('<provider>') from common/outbound-guard.ts`);
  }
}
for (const rel of Object.keys(ALLOW))
  if (!used.has(rel)) {
    bad++;
    console.error(`stale allowlist entry: ${rel}`);
  }
if (bad) process.exit(1);
console.log('outbound guard: every third-party call goes through it');
