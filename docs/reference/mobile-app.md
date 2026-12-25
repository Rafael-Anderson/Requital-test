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

## Alerts

They ring with the app closed and the phone locked. `backend/src/push/` decides who hears what; the phone only shows it.

- **Keys:** Platform admin > Settings > Environment variables > Phone notifications. Android: `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_ANDROID_CONFIG`. iPhone: `APPLE_PUSH_KEY`, `APPLE_PUSH_KEY_ID`, `APPLE_TEAM_ID`. Without them the switch says it is not available yet and everything else works. There is no key in the app: it gets the public part of the Firebase project when a person turns alerts on.
- **Who:** the person is still signed in on that phone, active, and may see that order in that branch. All of it is read again for every message, so signing out, removing somebody or a new role counts at once.
- **What each person wants:** `alertchoice` holds the topics they switched off (`marketplace`, `orders`, `offers`, `deliveries`) and a mute with an end. It counts on every device, the website too.
- **Once:** an order is claimed before it is announced (`staffPushedAt`), and every message about one order has the same tag. A person with the app and the website on one kind of phone hears the app only; if the app cannot be reached the website still gets it.
- **Again:** a marketplace order nobody has answered rings a second time when half of the marketplace's time is gone (`channelorder.staffRungAgainAt`). Not after it was accepted, rejected or cancelled, and not where the marketplace gives no deadline (Talabat).
- **Text:** number, items, pickup or delivery, branch, minutes left to accept. Never a name, phone, address or amount.
- **Tap:** opens that order, that marketplace order, or that offer.
- Android: a "ring" channel for orders and offers, a quiet one for the rest. The person can change both in the phone's own settings; the app says so when alerts are blocked or silent. An app that was "Force stopped" in the phone's settings gets nothing until it is opened.
- iPhone alerts need the paid Apple account and a signed build.

## Lock

Fingerprint, face or the phone's own code, off by default (Settings > Security, or Me for a rider). The switch is kept on the phone. The lock is asked at start and after 5 minutes away. The Requital password always works too (`POST /auth/confirm-password`, the same limit on wrong tries as signing in), and so does signing out.

## Camera, barcodes, vibration

- Photos: "Take photo" opens the phone's camera, "Choose from gallery" the pictures. `lib/smaller-photo.ts` shrinks a large one before it is sent and removes its location.
- Barcodes: `BarcodeCamera` reads from the live picture on the phone; nothing is uploaded. Used for finding a product, receiving stock, filling in a barcode, and picking a Deliveroo order.
- `buzz()` in `lib/native.ts`: a short tick on accept, scan and pack, a longer one on a refusal.

## A rider without a signal

Accept, picked up, photo, delivered, failed and cash are first written down on the phone (`lib/rider-queue.ts`, IndexedDB, one list per person), then sent in order. The screens say "Waiting for signal" until the server has answered.

- The server answers a repeat with what already happened, so a step whose answer got lost is sent again without harm. When it really happened is sent as "seconds ago", because a phone clock can be wrong.
- An accept without a signal says "Not yours yet" until the server confirms it. If it was too late, the rider is told who won.
- A refusal (the order was cancelled, given to somebody else, closed by the shop) drops the later steps of that delivery and tells the rider in plain words. Nothing on the server is overwritten. If the shop had already closed it with different cash, the rider is told that too.
- Signing out with steps still waiting asks first.
- Only in the app. The website works as before.
- **Opened with no signal** (Android, app 1.2): the start screen opens `/deliveries?saved=1`. The empty screens come from the app's own worker (`/sw.js?app=1`), the deliveries as last loaded from the encrypted vault (`admin/lib/saved-rider.ts`, `SessionVault`), marked "Deliveries as saved 2:05 pm". They are at most a day old, and signing out, or an ended session, deletes them. A shop owner who delivers starts there only while they have deliveries. iPhone: not yet, its web view allows such a worker only with App-Bound Domains, which needs a signed build to try.

## Where a rider is

- Asked with the reason first, at the first pick-up. "Not now" is remembered and nothing depends on it; Me changes it.
- From "picked up" until the last delivery ends, every 20 seconds, also with the screen off (Android shows "Delivery under way" the whole time, if the rider allowed notifications). The phone reports with a key of its own that can do nothing else (`driverlocation.keyHash`).
- One row per rider with the newest place only: no route, no history. It is deleted when the delivery ends, at sign-out, and after 60 minutes at the latest. Staff see it for at most 15 minutes without news.
- Staff who may see that branch's deliveries see it on Orders > Riders and on the order. Customers do not.
- The same promise is on the rider's screen (`PlaceSharing.tsx`), in the app's permission texts and on `/legal/privacy`. Change them together.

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
REQUITAL_ADMIN_URL=http://127.0.0.1:3001 REQUITAL_API_URL=http://127.0.0.1:3000 npx cap sync android
cd android && ./gradlew assembleDebug
```

`adb reverse tcp:3001 tcp:3001` and `adb reverse tcp:3000 tcp:3000` give the phone your computer's ports. Start the admin with `NEXT_PUBLIC_API_URL=http://127.0.0.1:3000` and the backend with that admin address in `ADMIN_ORIGINS` (see `e2e/app/backend.sh`). Run `npx cap sync` again without the two addresses before you commit.

The phone tests in `e2e/app/`: `shell` (sign-in and out, links, back button), `alerts` (app closed, tap, sign-out), `rider` (offer to cash, no signal, a cancelled order, location), `features` (every role's first screen, camera, barcode, lock). An alert there is a message handed to the app the way Google's own service hands it over; Google itself is not part of the test. No signal is flight mode plus a closed door to those two ports.

A new version: change `version` in `mobile/package.json`, and `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in the Xcode project. Icons and splash come from `brand/`: `npm run assets`.
