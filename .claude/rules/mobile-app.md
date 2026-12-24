---
paths:
  - "mobile/**"
  - "admin/lib/native.ts"
  - "admin/lib/app-links.ts"
  - "admin/lib/connection.ts"
  - "admin/components/AppBridge.tsx"
  - "backend/src/app-version/**"
  - "e2e/app/**"
  - ".github/workflows/mobile.yml"
---
# Phone app

Full page: `docs/reference/mobile-app.md`. Plan: `docs/plans/mobile-app.md`.

- One app for every role. It shows the live admin in its own window; `mobile/` holds only what a website cannot do. Build a screen in `admin/`, never in the app.
- Phones keep old app versions for months. The admin must work with every version from `APP_MIN_VERSION_*` up: a new call to the phone's side has to fail quietly in an app that lacks it. Raise the minimum only when an old version cannot be made to work, and only after the new one is in both stores.
- `admin/lib/native.ts` is the only file that talks to the phone. In a browser `isApp()` is false and nothing in it may run.
- The 30-day token lives in the phone's secure storage and in the cookie jar only while a renewal is under way. It never reaches the page, a log or `localStorage`. The cookie name is mirrored in both `SessionVault` files.
- No answer, a 429 or a 5xx never signs anyone out of the app. Only a real 401 from the renewal does.
- No sign-up, price or "buy" link in the app (Apple 3.1.3 and 5.1.1). It talks only to our own hosts; every other address opens outside it.
- `linkPath` is mirrored by hand in `admin/lib/native.ts` and `mobile/www/start.js` (a test compares them).
- Signing keys, `google-services.json` and Apple files never go in the repository.
- An alert is read on a locked screen: never a customer's name, phone, address or an amount. Who may hear it is decided again for every message (`push.service.ts`).
- A rider's step is written on the phone first and may arrive twice or hours late: a new step needs a server route that answers a repeat, refuses with a `code`, and never overwrites what the shop did meanwhile.
- A rider's place is kept only while a delivery is under way, newest only, and is never shown to a customer. The times are said on the rider's screen, in the docs and on the privacy page.
- Mac minutes count ten times: `tools/ci/mobile-scope.js` decides what is built. Labels on a pull request: `iphone-build`, `phone-test`.
