# The phone app

`mobile/` is one Capacitor 8 app for iPhone and Android. It opens the live admin (`admin.requital.io`) in its own window, so an admin deploy changes the app at once. The plan and the store rules are in `docs/plans/mobile-app.md`.

## The parts

| Where | What |
|---|---|
| `mobile/www/` | The start screen, stored in the app. Checks the connection and the version, then opens the admin. Shown again when there is no connection at start, or the version is too old. |
| `mobile/shell-plugin/` | Our own native code (Java and Swift): the session vault, light and dark bars, printing, which addresses stay in the app. |
| `mobile/capacitor.config.js` | The addresses, the app id. The version comes from `package.json` and is added to the browser name as `RequitalApp/1.0.0`. |
| `admin/lib/native.ts` | The admin's side: the only file that talks to the phone. |
| `admin/components/AppBridge.tsx` | Back button, links, dark mode, the no-connection screen, the version check. Renders nothing in a browser. |
| `backend/src/app-version/` | `GET /app/version`: is this version still supported? |
| `e2e/app/` | The test on a virtual Android phone. |

## Staying signed in

In a browser the 30-day refresh token is an HttpOnly cookie for `/auth/refresh`. In the app the same cookie would sit in the web view's cookie file, so the shell moves it:

1. After login the page calls `stow`. The shell reads the cookie, encrypts it (Android Keystore, AES-GCM; iPhone Keychain, this device only) and deletes it from the cookie jar.
2. To renew, the page calls `arm`: the token goes back in the jar, the renewal request runs, `stow` locks away the new one.
3. Sign-out ends the session on the server (`POST /auth/refresh/logout`), then `forget` empties the vault and the cookies.

The page never sees the token. The 15-minute access cookie stays in the app's private cookie store. The files are excluded from phone backups.

`POST /auth/refresh/logout` is the same route as `/auth/logout`. It exists because the refresh cookie is only ever sent to paths under `/auth/refresh`: the old address never received it, so signing out left the session open on the server.

No answer, a 429 or a 5xx keeps the person signed in. Only a 401 from the renewal signs them out. If the signal drops at the exact moment a renewal's answer is on its way, the server has already replaced the token and the person has to sign in again: that is the server's protection against stolen tokens, and it was left as it is.

## Connection lost

`AppBridge` watches the phone's connection and failed requests, then asks the backend. No answer shows "No connection" over the page, with "Keep reading this page". It asks again every few seconds and closes by itself; `LoadFailed` tries again at the same moment. If the app is opened without a connection, the start screen does the same job.

## An old version

Platform settings, group "Phone app": `APP_MIN_VERSION_ANDROID`, `APP_MIN_VERSION_IOS`, `APP_STORE_URL_ANDROID`, `APP_STORE_URL_IOS`. Empty means every version is fine. A lower version sees "Update Requital" at start and within 15 minutes of coming back to the app. Raise it only once the new version is in that store.

## Links that open in the app

`requital://orders/12` works in every build. A normal `https://admin.requital.io/orders/12` link opens the app only once the phone can check that the site and the app belong together:

- **Android:** Play Console, Test and release, App integrity, App signing. Copy the SHA-256 fingerprint of the app signing key, and of the upload key for builds installed by hand. Put them in `ANDROID_CERTIFICATES` in `admin/lib/app-links.ts`.
- **iPhone:** the ten-character Team ID from the Membership page goes in `APPLE_TEAM_ID`. In Xcode add the Associated Domains capability with `applinks:admin.requital.io` (it needs a paid account, so it is not in the project yet).

Then deploy the admin and open `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association`. Both answer 404 until they are filled. The values are public, not secrets.

## Builds

`.github/workflows/mobile.yml`, not part of the five required checks:

- **Android test build:** on every app change, and on main. Artifact `requital-android-test`. Signed with a debug key kept in the Actions cache; if that cache is lost, remove the old test app from the phone first.
- **iPhone build:** unsigned, for the simulator. Only when iPhone files changed in that push, or with the label `iphone-build`.
- **Phone test:** the label `phone-test`, or Run workflow. Real app, real Android, local backend and admin.

On your own machine, with Android Studio or the SDK:

```bash
cd mobile && npm ci
npm test
REQUITAL_ADMIN_URL=http://10.0.2.2:3001 REQUITAL_API_URL=http://10.0.2.2:3000 npx cap sync android
cd android && ./gradlew assembleDebug
```

10.0.2.2 is your computer as the emulator sees it. Start the admin with `NEXT_PUBLIC_API_URL=http://10.0.2.2:3000` and the backend with that admin address in `ADMIN_ORIGINS` (see `e2e/app/backend.sh`). Run `npx cap sync` again without the two addresses before you commit.

A new version: change `version` in `mobile/package.json`, and `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in the Xcode project. Icons and splash come from `brand/`: `npm run assets`.
