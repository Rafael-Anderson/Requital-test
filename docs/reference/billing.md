# Billing: shops paying Requital

Built from `docs/plans/phase3-billing.md` (the design, October 2026). Where the two differ, this page and the code are right; the differences are listed at the end.

## The one switch

Platform admin > Billing > "Charge shops for Requital" (`merchant_billing`). `BillingAccessService` is the only gate:

- **Off** (default): `GET /billing` answers 404 `billing_off`, the owner page is the old read-only one, no trial starts, no sweep acts and nothing calls Stripe.
- **On with test keys** (`sk_test_`, `rk_test_`): only a shop with the feature override `billing_test` sees anything. No trial starts at signup. So no real owner can "pay" with a test card.
- **On with live keys**: every shop.

It refuses to go on without a key, a webhook secret and one price on sale. Going on gives every shop that has no subscription row a legacy one. Going off lifts every `billing` suspension; a shop whose plan was cancelled stays closed. Stripe itself keeps charging shops that already pay, so cancel those in Stripe first if billing must stop for good.

## Legacy shops are free for good

`source = 'legacy'` on `shopsubscription`. Four independent guards: a database CHECK (legacy means active, no price, no Stripe id, no dates), every sweep's own `WHERE source`, `BillingLifecycleService.apply` (refuses a legacy row unless the owner acknowledged leaving), and `BillingSyncService` (a Stripe subscription for a legacy shop without that acknowledgement is reported, not applied). A missing row counts as legacy. `test/billing-life.e2e-spec.ts` runs every sweep, message and notice against legacy shops and shops with no row, and compares them before and after. The only way back is Platform admin > shop > "Free for good".

## States

`source` is who gives the plan (`legacy`, `trial`, `stripe`, `comp` = free from us) and `status` where it stands (`trialing`, `active`, `past_due`, `suspended`, `cancelled`). `BillingLifecycleService.apply` is the only writer: compare-and-swap on `version`, one `subscriptionevent` row, and `shop.suspendedAt` in the same transaction.

| From | When | To |
|---|---|---|
| signup | live keys | trial, 14 days, plan "Tier 2" |
| trial over | no plan chosen | past_due, still online, 7 days |
| payment failed | Stripe says `past_due` or `unpaid` | past_due, still online, 14 days |
| past_due over | still unpaid | suspended: store offline, admins can sign in, pay, export |
| suspended | paid | active, online at once |
| suspended | 16 days | cancelled, the open bill is voided |

All numbers are in Platform admin > Billing > Rules. A shop outside the UAE, or with no price that fits, is never reminded, limited or taken offline: its trial simply stays open. Data is kept; nothing deletes it.

A shop that Requital staff suspended by hand (`suspensionReason = 'platform'`) is never touched by billing.

## Money

Prices live in `planprice`, never in code, and are append-only: a new amount is for new buyers, shops that pay keep theirs. Stripe products and prices are made on first use and remembered in `billingstripeobject` per mode. VAT is the percentage in the rules, added on top, UAE only. The amount shown before a change comes from Stripe's own preview; the confirm sends it back (`expectedTotal`) and is refused with `look_again` when it moved. A dearer plan starts now and charges the difference; a cheaper one, or a shorter interval, starts at the end of the period.

## Messages from Stripe

`POST /billing/webhook`, signature checked against `BILLING_STRIPE_WEBHOOK_SECRET`, one row per event id in `billingwebhookevent`. **A message is only a hint**: the handler asks Stripe for the shop's current subscription and invoices and stores that, so twice, late and out of order all end the same. A failed message answers 500 and Stripe sends it again.

Select these events (`BILLING_EVENTS`): `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.pending_update_expired`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.voided`, `invoice.marked_uncollectible`.

Every night at 02:23 UTC `BillingCheckService` does the same for every paying shop and reports what differed, what it fixed and what needs a person. It never moves money.

## Screens

- Owner: `admin/components/billing/`. `PlanPage` chooses between the old page, the phone app's page and `PlanBilling`. `BillingBanner` is the strip above every page. `ShopClosed` is all an admin of an offline shop sees (`RequireAuth`; the API answers `billing_locked` elsewhere).
- **The phone app shows no price, plan or link to buy** (Apple 3.1.1): only the order count, and "Your shop is not active" when offline.
- Only the owner changes the plan. Any admin sees it and may pay. Two-factor is asked for only when saved billing details change.
- Requital: `admin/app/platform/billing/` and the Billing card on a shop.

## Trying it on your own computer

```bash
# backend/
npx ts-node test/helpers/fake-billing-stripe.ts          # a pretend Stripe on port 12112
BILLING_FAKE_STRIPE_URL=http://127.0.0.1:12112 BILLING_STRIPE_SECRET_KEY=sk_live_pretend0123456789 \
  BILLING_STRIPE_WEBHOOK_SECRET=whsec_local npm run start:dev
```

Set a price and turn the switch on. The pretend pages have a good and a refused card. The same class drives the tests, with a clock.

## Going live

1. Do the test-mode steps in `docs/runbook.md` ("Charging shops").
2. Replace both keys with the live ones. Test subscriptions are ignored from then on.
3. **Never swap to a different Stripe account in the same mode.** `billingstripeobject` and `billingcustomer` hold ids of the old one, and every call would fail. If it must happen, delete the rows of that mode first, while no shop is paying.

## Where the design was wrong or changed

- Period dates sit on the subscription item, not the subscription, and tax lines are `total_taxes` in the API version we pin.
- A downgrade uses a Stripe subscription schedule and undoing it releases the schedule; cancelling a schedule would cancel the subscription.
- Tax is a Stripe tax rate made from the percentage in the rules, not Stripe Tax.
- Reminders are email and a strip in the admin. WhatsApp was not built.
- Two-factor is not asked for when cancelling: cancelling must be as easy as joining.
