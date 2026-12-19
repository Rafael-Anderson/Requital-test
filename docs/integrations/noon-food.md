# Noon Food: not covered by the noon marketplace integration

The noon partner API documented at https://noon-docs.noonpartners.dev is for the
**noon.com marketplace** (Fulfilled by Partner, FBPI). All 108 pages were read on
2026-12-19: none mentions Noon Food, restaurants, menus or food delivery. The only
storefronts named are noon, Namshi and Dubai Mall. Noon Food is a separate
business with its own merchant onboarding, so the integration in
`noon-marketplace.md` does not reach it.

Requital's florists and gift shops may be listed on Noon Food (like Talabat and
Deliveroo). Before building anything, ask Noon Food:

1. Is there a **partner or POS integration API** for Noon Food merchants, and is it
   open to a platform like Requital (one integration, many merchants)?
2. **Order delivery**: webhook or polling? Payload format, signature or
   authentication, retries, and the acceptance deadline (auto-reject time).
3. **Accept / reject / ready / picked-up** calls and the prep-time model; who
   dispatches the rider (always Noon Food, or can the merchant deliver?).
4. **Menu / catalogue sync**: can items, modifiers, prices and availability be
   pushed by API, or only edited in their portal? Item-level out-of-stock?
5. **Store status**: open / busy / closed and opening hours by API.
6. **Scheduled orders** (common for flowers): supported, and is there a
   confirmation step?
7. **Money**: are totals, commission, VAT and discounts in the order payload;
   payout reports; currency and decimals.
8. **Customer data**: what is shared (name, phone, address) and the retention
   rules.
9. **Sandbox** and test merchants; rate limits; support contact for integrators.
10. **Credentials model**: per merchant (merchant creates a key) or per
    integrator (approval process, timeline)?

If Noon Food has an API, it would follow the existing channel framework
(`backend/src/channels/`, like Deliveroo and Talabat), not the FBPI module.
