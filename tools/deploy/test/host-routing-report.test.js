'use strict';
// The read-only host routing report: it asks the LOCAL storefront by Host
// header (never Caddy or the internet), GET only, and prints status, page kind,
// redirect target and a verdict; a custom domain is named by shop id only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { DEPLOY_DIR } = require('./helpers');

function run({ landingOnApex = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostrep-'));
  const calls = path.join(dir, 'calls.log');
  // Fake curl: answers by Host header like the new storefront proxy does.
  fs.writeFileSync(path.join(dir, 'curl'), `#!/bin/bash
out=""; hdr=""; host=""; url=""
while [ $# -gt 0 ]; do case "$1" in
  -o) out="$2"; shift 2 ;; -D) hdr="$2"; shift 2 ;; -H) host="\${2#Host: }"; shift 2 ;;
  -w|--max-time) shift 2 ;; -s) shift ;; *) url="$1"; shift ;; esac; done
echo "$host $url" >> "${calls}"
path="/\${url#http://127.0.0.1:*/}"; [ "$path" = "/http://127.0.0.1:3002" ] && path=/
case "$host$path" in
  "requital.io/") ${landingOnApex ? `printf 'HTTP/1.1 200 OK\\r\\n\\r\\n' > "$hdr"; echo '<!DOCTYPE html><html lang="en"><body class="lp"><h1>x</h1>' > "$out"; printf 200` : `printf 'HTTP/1.1 301\\r\\nLocation: https://admin.requital.io/\\r\\n\\r\\n' > "$hdr"; : > "$out"; printf 301`} ;;
  "requital.io/robots.txt") printf 'HTTP/1.1 200 OK\\r\\n\\r\\n' > "$hdr"; echo 'User-agent: *' > "$out"; printf 200 ;;
  "requital.io/login") printf 'HTTP/1.1 301\\r\\nLocation: https://admin.requital.io/login\\r\\n\\r\\n' > "$hdr"; : > "$out"; printf 301 ;;
  "www.requital.io/") printf 'HTTP/1.1 301\\r\\nLocation: https://requital.io/\\r\\n\\r\\n' > "$hdr"; : > "$out"; printf 301 ;;
  *) printf 'HTTP/1.1 200 OK\\r\\n\\r\\n' > "$hdr"; echo '<!DOCTYPE html><html><body><title>Some Shop</title>' > "$out"; printf 200 ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'mysql'), `#!/bin/bash\nprintf '7\\tshop-domain.example\\n'\n`, { mode: 0o755 });
  const r = cp.spawnSync(
    'bash',
    ['-c', `. "${path.join(DEPLOY_DIR, 'lib/common.sh')}" >/dev/null 2>&1; SMOKE_SLUG=testadmin; host_routing_report now`],
    { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PORT_STOREFRONT: '3002' } },
  );
  const log = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, calls: log };
}

test('host routing report: landing on requital.io, redirects kept, shops still shops', () => {
  const { out, calls } = run();
  assert.match(out, /requital\.io \/\s+200\s+landing\s+-\s+OK/);
  assert.match(out, /requital\.io \/robots\.txt\s+200\s+text\s+-\s+OK/);
  assert.match(out, /requital\.io \/login\s+301\s+empty\s+https:\/\/admin\.requital\.io\/login OK/);
  assert.match(out, /www\.requital\.io \/\s+301\s+empty\s+https:\/\/requital\.io\/ OK/);
  assert.match(out, /shop subdomain \(smoke shop\) \/\s+200\s+other-html\s+-\s+OK/);
  assert.match(out, /custom domain of shop 7 \/\s+200\s+other-html\s+-\s+OK/);
  // Only the local storefront is asked, and the merchant's domain is never printed.
  for (const line of calls.trim().split('\n')) assert.match(line, / http:\/\/127\.0\.0\.1:3002\//);
  assert.doesNotMatch(out, /shop-domain\.example/);
  assert.doesNotMatch(out, /Some Shop/);
});

test('host routing report: an old storefront (apex still redirects) is flagged UNEXPECTED', () => {
  const { out } = run({ landingOnApex: false });
  assert.match(out, /requital\.io \/\s+301\s+empty\s+https:\/\/admin\.requital\.io\/ UNEXPECTED/);
});
