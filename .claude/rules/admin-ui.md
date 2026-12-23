---
paths:
  - "admin/{app,components,lib}/**/*.{ts,tsx,css}"
---
# Admin UI

Background: `docs/reference/admin-ui.md`.

**Data**
- Client components fetch through `lib/api.ts`. No server actions, route handlers or SWR. `lib/types.ts` mirrors backend DTOs by hand.
- Each request is its own promise chain with a stale-response guard, ending in `LoadFailed` with Try again. Do not gate a page on `Promise.all`: one failure leaves a skeleton forever. This shape also adds no `set-state-in-effect` lint finding.
- A list request passes `page`/`pageSize` or `limit`.
- The outlet switcher is convenience only; the server enforces scope.

**Pages**
- Every page's outer wrapper is `PageShell` with the variant that fits the content. No hand-rolled `max-w-*`.
- A new settings page must be in `lib/settings-registry.ts`, and a new theme setting in `theme-builder-registry.ts` and `theme-builder-panel.ts`, or nobody can reach it.
- Settings: sections in `Card`; short fields in a 1/2/3-column grid that collapses to one; `Toggle` for on/off (grey when off, not red), `Checkbox` for multi-select.
- Below `md`, a list with a primary action renders `CardList`; other wide tables scroll in `ScrollFade`. Never hide overflow on `html` or `body`.
- Put a switch for an unbuilt feature under Coming Soon, and move it out when it works.
- Simple mode trims Customers, Dashboard and the product form, never the order screens, and never removes a capability.

**Components**
- Use `components/ui/` before writing a new one. `useToast()`, `confirmDialog()`, `promptDialog()` instead of browser dialogs. Cancelling an order always uses `CancelOrderDialog`.
- Modals go through `ui/Modal` and close by button or Escape, not by backdrop. Actions go in `footer` with `form="<id>"`, never a sticky row inside the body. `ui/Sheet` is the phone bottom sheet: that one closes on a backdrop tap, so never put a long form in it.
- Row actions are icon buttons with an `aria-label`. `BackButton` takes a fixed parent route.
- Money renders with `<Money>`; use `formatMoney()` where an SVG cannot go. The Dirham symbol has one source, `lib/dirham-symbol.ts`, identical in both apps.
- Credentials use `SecretField` (masked, Replace).

**Styling**
- Tailwind v4: a bare `border` is `currentColor`, so add a colour. A custom property in a Tailwind namespace (`--radius-*`, `--color-*`, ...) redefines that whole utility family.
- Dark mode is the `.dark` class; light is the default. Change the accent in `globals.css`, not at call sites. Requital's logo is `components/brand/RequitalLogo.tsx`.
- No font or other network fetch at build or dev time.
