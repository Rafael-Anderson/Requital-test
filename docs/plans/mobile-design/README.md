# Approved phone design (owner, 2026-12-23)

`approved.webp`: nine screens. Match layout, spacing, sizes and hierarchy closely. Used by the rider screens and "Send to a rider" first, then by the whole phone admin. **Desktop stays exactly as it is.**

- Tokens from `admin/app/globals.css`: accent `#008080`, ink `#0A1618`, page `#F7F8F8`, border `#E4E7E7`, accent tint `#E6F2F2`. Mint `#00D2B4` only on ink surfaces.
- Top bar on phones: `RequitalLogo` variant `wordmark-r`, white, 64 px high, with view store, alerts and account at the end. Inner pages show back + title instead.
- Bottom bar: Home, Orders, Products, Delivery, More; the active item sits in a tint pill. Riders: Today, My orders, Cash, Me.
- Cards: white, 1 px border, 18 px corners, no heavy shadows. Main buttons 48 to 66 px high. No plain grey boxes or default components.
- At most one ink card per screen, for the key numbers.
- Lucide icons. Money always uses the Dirham symbol component.
- Real product photos where the design shows drawings; no photo: a clean tint tile with an icon.
- The rider map is a drawing: use the maps we have. No map or route available: a clean version without it, never an error box.
- Names, prices and numbers in the picture are samples, never hardcoded. "Up on last week" only when it can really be calculated.
- Dark, loading, empty, error and offline states in the same style.
- Before a screen is called done: put a 390 px screenshot next to the design and fix the differences.
