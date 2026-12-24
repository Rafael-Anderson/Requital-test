# Mobile app: plan

One app for everyone, iPhone and Android. How step 1 works: `docs/reference/mobile-app.md`.

## The plan (given to the owner with the mobile report, December 2026)

1. **Shell:** one iPhone and Android app around these same screens. Your role decides what you see, so riders get Today, My orders, Cash and Me.
2. **Phone features:** proper push alerts, camera, staying signed in, and links that open in the app.
3. **Riders:** location while on a delivery, and actions that wait and send when the signal returns.
4. **Trial:** testadmin first, then one shop you choose, then the app stores. You would need Apple and Google developer accounts.

## Step 1: the shell

Built: login, secure staying signed in, full sign-out, back button and swipe back, keyboard, notch, dark mode, links to an order, the no-connection screen, the update screen, icon and splash, CI builds.

Decisions:

| Choice | Why |
|---|---|
| Capacitor 8 around the live admin | The phone screens already exist. An admin deploy reaches the app without a store review. React Native would mean building every screen twice. Capacitor 9 needs Xcode 27 and Node 24. |
| App id `io.requital.app` | It cannot change after the first store upload. |
| iPhone only, upright, Android 7 and up, iOS 15 and up | iPad needs its own layout and its own store pictures. |
| No sign-up in the app | An app that creates accounts must also delete them in the app, and selling a plan there brings in store payment rules. Shops sign up on the website. |
| Follows the phone's dark mode until the person picks one | What a phone app is expected to do. |
| Versions are separate: 1.0.0 = build 10000 | One number for both phones, in `mobile/package.json`. |

## Step 2: phone features

- **Push alerts that ring when the app is closed.** The main reason it is more than a website. Needs a Firebase project (free) for Android and an APNs key from the Apple account. New orders with the shop's sound, a rider's new offer, tap opens the order. Nothing private in the text of an alert. Until then the app rings only while it is open.
- **Camera** in the delivery-photo and product-photo steps (today the phone's own picker opens, which already offers the camera).
- Fingerprint or face to open the app; vibration on accept, scan and pack; barcode scanning for stock.
- Links from emails and WhatsApp open the app: fill in `admin/lib/app-links.ts` once the accounts exist.

## Step 3: riders

Location only while a delivery is under way, with the reason shown before the phone asks. Accept, picked up, delivered and cash wait on the phone when there is no signal and are sent once, each with its own key so a repeat does nothing.

## Step 4: trial and stores

1. testadmin on the owner's own phones (Android test build from CI; iPhone through TestFlight).
2. One shop the owner picks.
3. Store listing, then review.

## Store rules this plan is built around (checked December 2026)

**Apple**
- 4.2: an app has to be more than a repackaged website, and 4.2.2 not mainly web pages. This is the biggest risk. Do not submit before step 2: push, camera, face or fingerprint, vibration and the rider's offline actions are the answer to it. Describe them in the review notes.
- 2.1: reviewers need a working demo login with sample data, no 2FA, while the backend is up.
- 5.1.1(i): a privacy policy link in the store and in the app (it is on the app's login page).
- 5.1.1(v): deleting an account in the app is needed only if the app creates accounts.
- 4.5.4: push must not be required and must not carry private data.
- 3.1.3: no price, plan or link to buy in the app.
- 4.8 does not apply (no Google or Facebook login).
- Uploads need Xcode 26 and the iOS 26 SDK or later.

**Google**
- New apps must target Android 16 (API 36). This one does.
- A personal account opened after 13 November 2023 must first run a closed test with at least 12 people for 14 days in a row. A company account does not.
- The spam policy also refuses an app that only shows a website.
- A data safety form and a link to the privacy policy.

**Costs:** Apple 99 USD a year. Google 25 USD once. A company account on either needs a D-U-N-S number, which is free. Firebase push is free.
