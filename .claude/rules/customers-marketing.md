---
paths:
  - "backend/src/{customers,customer-crm,customer-merge,customer-segments,customer-account,store-credit,loyalty,campaigns,newsletter,sending-domains,shop-analytics,reviews,abandoned-carts,notify-subscriptions,whatsapp,email}/**"
  - "backend/src/orders/order-notifications.service.ts"
  - "storefront/lib/{analytics,consent,redact-token-url}*"
---
# Customers and marketing

Background: `docs/reference/customers-marketing.md`.

- A shop has one GUEST record per phone, and any number of accounts (`UNIQUE (shopId, phone, guestSlot)`). Find a customer by phone only through `findCustomerByPhone`: it never returns an account that merely typed the number. Phones are stored as typed, so spellings of one number are different customers. A merged phone resolves through `customermerge`.
- **Consent unknown is no.** No row or NULL sends nothing, checked when queued and again when sent. Imports, checkout and orders never write consent. Anonymising withdraws it.
- No provider script or click id before the shopper accepts. Pixels do not load on token pages.
- Server-side conversions dedupe on `capi:purchase:<orderId>`. Hash email and phone after normalising. Wire formats for Meta, TikTok and Snap are unverified.
- Campaigns: `campaign-audience.ts` is the only audience definition, and segments only narrow it. Send only from the shop's verified domain. Unsubscribe mutates on POST, never GET, because scanners open links. The same holds for any consent or verification link.
- Mail for a shop without a verified domain says "<Shop> via Requital". Requital's own emails use `common/brand-email.ts`; shop emails never do.
- Segments compile to bound SQL from fixed operator and column lists. Spend is per currency.
- Store credit is an append-only ledger in minor units, spent inside the checkout transaction. The client sends a boolean, never an amount.
- Loyalty redeem must stay off until the owner chooses what happens when clawed-back points were already spent (`docs/open-follow-ups.md`).
- Reviews shown on a storefront need the shopper's explicit consent and the merchant's approval. Never invent one.
- Customer WhatsApp confirmations need an approved template: free text only arrives inside a 24-hour window. The merchant alert is a separate, platform-owned account and falls back to email. Never email a driver message to the owner.
- A gift recipient never signed up: use their details only to deliver, never for campaigns, segments or pixels. A gift's hidden prices and sender stay off every paper, message and rider screen (`docs/reference/gifts.md`).
- A cart is recovered only by an order that is paid or placed with cash, never by a visit to a payment page. Before a reminder, email or WhatsApp, check again that this person has not ordered since. Recovered details stay in memory in the browser, never in its storage.
- New customer-owned data joins the PDPL export and the anonymiser.
