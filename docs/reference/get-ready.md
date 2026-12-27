# A new owner's first day

From sign-up to an open shop. The aim: five products, delivery, a look and a test order in under 20 minutes, on a phone, without help.

## Sign-up

Two steps (`admin/components/AccountSetup*.tsx`): the person (first name, email, phone, password) and the shop (its name and country). Everything else that sign-up used to ask is in Settings. A confirmation link opened a second time answers "confirmed" again when the address already is.

## The list on Home

`GET /shop/get-ready` (`backend/src/shop/get-ready.service.ts`), owner only. Eight steps in the order to do them: products, delivery, payment, look, policies, email, open, test order.

- Nothing is ticked by hand. Each step is read from the shop itself on every request.
- `shop.getReadySince` is written at sign-up. It is NULL for every shop from before the list, so those shops never see it.
- `shop.getReadyDoneAt` is written once, when every step is done or the owner hides the list. The answer that completes it still says `active: true`, so the owner sees "You are ready" once. After that it never comes back.
- `getShopBasics().gettingReady` drives the shorter menus: `useGettingReady()` hides empty tiles on Home and keeps Settings to the pages marked `dayOne` in `admin/lib/settings-registry.ts`, with "Show all settings" below. Search still finds every page.
- Products ticks at one product (the note recommends five). Payment ticks because cash on delivery is on from the start.

## Delivery on one page

`/get-ready/delivery` sets the areas and their fees, the days and hours, and collecting, for the first outlet. It writes the same delivery zones and outlet fields as the full pages.

An outlet can deliver when it has either its own circle (radius and centre) or at least one active area. The last active area of an outlet that delivers and has no circle cannot be removed or switched off: without it the outlet would deliver anywhere for the default fee.

## Policies

"Write a first draft" (`admin/lib/policy-drafts.ts`) fills the editor from what the shop already told us. It is saved only when the owner presses Save. The drafts promise no delivery time and no refund the law does not already give, and they are not legal advice.

A theme made from a template has `footer.settings.showPolicyLinks` on, and its footer links to the policies that are written. The setting is off when it is missing, so a theme from before it does not change.

## Settings pages

`admin/lib/settings-about.ts` holds the line or two shown at the top of each settings and integration page. A test fails when a page has none.
