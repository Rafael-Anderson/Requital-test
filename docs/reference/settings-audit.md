# Settings audit (2026-12-23)

Every shop setting, checked for a reader in the backend, storefront and admin. A setting that is not listed under "Read by nothing" or "Used less than the name suggests" does what its label says.

## Read by nothing

Taken off the screens. The columns and saved values stay, and a save no longer sends them.

| Setting | Was on |
|---|---|
| External delivery, pre-orders, WhatsApp notifications, "as soon as possible", birthday discount, customer confirmation, dynamic theme builder, delivery calendar | Store Configuration, "Coming Soon" |
| Business type | Store Configuration (still asked at signup) |
| Preparation + delivery time, preparation + pickup time | Fulfilment > Delivery and Pickup. Removed, not wired up: "Estimated delivery time" already tells the customer the same thing |
| Website URL, operating model, branch count | Signup only, no edit screen |

## Used less than the name suggests

The screens now say so.

| Setting | What it really does |
|---|---|
| Delivery preparation time | Target in the preparation time report. Does not block early slots |
| Pickup preparation time | The same, and the text on the tracking page |
| Business hours (shop) | When the daily sales summary email goes out. Delivery and pickup hours are separate |
| Default language | Order emails right to left, and which WhatsApp template is used |
| Default delivery fee | Charged when no delivery zone matches |
| Product editor mode | The product form, and greys out Reports on the home page |
| Checkout layout | Read by the storefront, no control in the admin |

## Settings and where they are

| Page | Settings |
|---|---|
| Business > Business Information | Name, logo, contact, address, published |
| Business > Store Configuration | Language, business hours, cart and buy now, customer survey |
| Business > Domain, Sending domain, Online presence, SEO, Policy pages | As named |
| Selling > Money & Tax | Currency, tax rate and type, tax on delivery, tax text, TRN (printed on new invoices and credit notes) |
| Selling > Products and stock | Auto-deduct ingredient stock, product editor mode |
| Fulfilment > Delivery | Default fee, same and next day, payment methods, hours, slot gap, preparation, estimated time, cutoff, delivery photo |
| Fulfilment > Pickup | Payment methods, hours, slot gap, preparation |
| Selling > Gifts | Gift options at checkout with saved recipients; date reminders by email (`gifts.md`). Both off until the owner turns them on |
| Fulfilment > Order limits | Orders per slot and day, notice, smallest order, closed and special dates (`order-limits.md`) |
| Fulfilment > Delivery and riders | How orders go to riders, accept, time, limits, proof (`order-offers.md`) |
| Outlets | Zones, areas, opening hours and availability per branch |
| Storefront > Display, Redirects | Product layout, zoom, collection menu, old addresses |
| Team and roles, Security | Staff accounts; sessions, password, two-factor |
| Notifications | New orders on this device (each person decides, needs the platform's push key), customer emails, abandoned carts, low stock, daily and weekly summaries |

Business Information and Store Configuration keep a "Moved" card for what left them, so an old bookmark still leads somewhere.

## Missing and worth building

- Storefront language.
