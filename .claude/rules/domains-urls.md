---
paths:
  - "backend/src/{domains,url-redirects,sitemap,seo}/**"
  - "backend/src/shop/*domain*"
  - "backend/src/common/storefront-url*"
  - "storefront/proxy*.ts"
  - "storefront/next.config.ts"
  - "storefront/lib/{api,api-origin,legacy-urls,old-url-fallback,redirect-map,seo,seo-files,platform-home,is-local-host}*"
  - "deploy/**"
---
# Domains and URLs

Background: `docs/reference/domains-urls.md`. Certificate triage: `docs/runbook.md`.

- A custom domain counts only when `customDomainStatus === 'verified'`: for routing, certificates, links and redirects. Some shops have claimed domains that belong to someone else.
- Backend links to a shop use `storefrontUrl(shop, path)`. Production addresses are hosts, never `/slug/...`. `STOREFRONT_URL` is a local-development escape hatch.
- Never pick a payment return host from `Host` or `X-Forwarded-Host`.
- Storefront links use `useShop().shopBasePath`, or they break on either the path form or the host form.
- One canonical host per shop, one hop: merchant redirects first, then old-platform rules, then the old-URL fallback, then the canonical-host 301. Token paths are never touched.
- A redirect target stays on the shop's own hosts and is validated on write, on resolve and again before `Location`. `Location` must be absolute in `proxy.ts`.
- Only 404 or 400 from `/domains/resolve` means an unknown host. On 429 or 5xx serve the last good answer.
- A new storefront route segment goes in `STOREFRONT_ROUTE_SEGMENTS` (backend) and `old-url-fallback.ts`.
- Nothing may list shops: no platform sitemap.
- Browser calls go to the relative `/api/*`, which Next rewrites to the backend. `INTERNAL_API_URL` is baked in at build time: rebuild, do not just restart. It must never leak into browser-visible URLs.
- `INTERNAL_API_SECRET` grants a rate-limit bucket, not access.
- Mirrored by hand: hostname validation and reserved subdomains (`admin/lib/validators.ts`), `is-local-host`.
- Caddy changes are applied by hand (`deploy/README.md`). `*.requital.io` uses one DNS-01 wildcard certificate; only custom domains use on-demand TLS.
