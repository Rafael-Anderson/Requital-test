# Landing page v2: reference study (2026-12-13)

Why: the owner judged the live page (PR #369) a base, not yet professional. A
review at 1440 and 390 found a flat white ground, no scroll motion, 300 to 450px
dead gaps from the one-section-per-screen rule, lopsided splits, one repeated
section template, a broken-looking hero board, an off-brand theme-builder
screenshot and a 12,500px phone page. These notes are what v2 takes from the
best SaaS landing pages before redesigning.

How: each site was loaded in headless Chromium (Playwright) at 1440x900, given
6 s to settle, captured at the first screen and again after a slow scroll to
45% of the page, and measured in the browser (h1 size, weight, tracking and
face, page height, scroll-timeline and sticky rules in its CSS, canvas and
video count). The screenshots are third-party material and stay out of git
(`docs/landing/references/` is gitignored); only these notes are committed.
Awwwards refused automated requests, so the three award picks come from Godly
(now recent.design), whose "SaaS" filter lists them: Shopify Editions Winter
'26, Interfere and Mintlify.

## Measurements

| Site | Page height | h1 | Ground | Scroll-timeline rules | Sticky rules | canvas / video |
|---|---|---|---|---|---|---|
| Linear | 8,819 | 44px / 590, -0.01em, Inter Variable | near-black #08090a | 6 | 2 | 0 / 0 |
| Stripe | 15,000 | 48px / 300, -0.02em, Sohne | white with the WebGL gradient | 0 | 0 | 7 / 0 |
| Vercel | 5,486 | 64px / 400, -0.06em, Geist | #fafafa, hairline grid | 2 | 3 | 1 / 0 |
| Raycast | 16,065 | 64px / 600, -0.02em, Inter | #07080a | 1 | 1 | 1 / 0 |
| Resend | 13,384 | 96px / 400, -0.01em, Domaine (serif) | #000 | 3 | 2 | 1 / 5 |
| Attio | 17,627 | 64px / 600, -0.02em, Inter Display | white, one #101010 band | 1 | 1 | 2 / 0 |
| Mercury | 11,618 | 120px / 500, Arcadia Display | ink-violet hero, then white | 3 | 1 | 1 / 4 |
| Framer | 12,438 | 54px / 500, -0.04em, GT Walsheim | #000 | 1 | 3 | 0 / 1 |
| Arc | 6,102 | 76px / 600, -0.057em, Exposure (serif) | #0b0b0b then white | 1 | 1 | 0 / 0 |
| Shopify Editions W26 | 54,129 | (art-directed, h1 is a small label) | full-bleed paintings | 0 | 0 | 2 / 12 |
| Interfere | 7,262 | 56px / 550, -0.01em, Inter | white, pink-to-peach glow | 1 | 0 | 0 / 0 |
| Mintlify | 8,413 | 50px / 400, -0.04em, Arizona Flare (serif) | white, green line-field | 1 | 1 | 14 / 0 |

Ten of the twelve use CSS scroll timelines or sticky positioning; only Stripe
and Shopify drive scroll by script. Every page except Arc is between 5,500 and
17,600px at 1440, so a long page is normal; what differs is whether the space
is used.

## Site by site

**Linear.** Background: near-black with a soft vertical light falloff behind
the product, no texture. Sections alternate quiet text-only beats ("Review
more than just code.") with large product panels. Motion: product panels rise
and their inner UI builds as they enter (CSS view timelines). Product UI:
the real app, full width, slightly cropped at the bottom edge inside a darker
frame, so it reads as a window into a bigger app. Type: modest 44px h1 with a
huge jump to tiny UI text; the contrast is between headline and product, not
headline size. **Adopt:** quiet one-line text beats between product panels, so
the page breathes without dead space.

**Stripe.** Background: the animated WebGL gradient behind the hero, white
below. Sections alternate white and pale grey, with a dark band for the
developer section. Motion: logo marquee, small UI tiles that animate when
seen. Product UI: real cards (customer stories, payment UIs) in a bento with
mixed sizes. Type: light 300 weight at 48px, a two-tone headline (ink then
muted). **Adopt:** the bento of mixed tile sizes with a live micro-moment in
each tile; not the gradient (it is a WebGL canvas and their signature).

**Vercel.** Background: off-white with a faint hairline grid that fades at the
edges; the triangle sits in a soft shadow. Sections alternate with full-width
hairline dividers. Motion: almost none on scroll; the grid and the logo strip
carry it. Product UI: framed screenshots with stats. Type: very tight tracking
(-0.06em) at 64px. **Adopt:** a fading line grid as a structure texture.

**Raycast.** Background: black with one diagonal red light streak, grain on
the streak. Sections: centred two-line headings ("Don't repeat yourself.") with
a feature card grid beneath, cards on lit gradient panels. Motion: keyboard
keys press, cards light up on hover. **Adopt:** a single coloured light source
in the hero instead of a uniform glow.

**Resend.** Background: pure black with a 3D object and a soft spotlight. Type:
a 96px serif display at weight 400, the largest contrast of the set. Sections:
dark throughout, each a product card group with a coloured glow behind one
metric. **Adopt:** a glow placed behind the one number that matters.

**Attio.** Background: white with a faint grid that frames the product and a
soft blue wash under the hero app; one dark band mid-page. Sections: a framed
app window, then a centred statement with a two-tone line ("Live from day one.
Connect your inbox..."), then panels. Motion: the app's inner UI animates;
the page itself is still. **Adopt:** a light page with exactly one deliberate
dark band in the middle, and statements set in two tones.

**Mercury.** Background: deep ink-violet hero with a radial light from below
and a curved horizon; then warm white. Type: the strongest scale on the list,
120px / 500 with 108px line height. Sections: editorial splits with an
animated illustration on one side, text and a hairline list on the other, both
columns the same height. **Adopt:** a dark hero with a radial glow from below
the headline, and very large display type.

**Framer.** Background: black, the product window with a glowing blue outline.
Sections: product panels full width, the agent conversation beside the canvas.
Motion: the canvas builds a page live as you scroll in. **Adopt:** a coloured
edge light on the product frame (as a hairline, not a blur blob).

**Arc (farewell page).** Background: dark with handwritten names as a texture,
then white with a torn paper edge. Type: a serif display at 76px with -0.057em
tracking. Sections: an editorial timeline and paired product shots. **Adopt:**
nothing structural (the page is a goodbye letter); the reminder that one
texture can carry a hero.

**Shopify Editions Winter '26 (Godly).** Commerce, art-directed: full-bleed
paintings, a pinned table of contents, video everywhere; 54,000px tall.
Too heavy for a 20 KB budget, but it proves commerce can be told as a story
told in chapters. **Adopt:** a pinned index that tracks the chapter you are in
(our "Follow an order" steps).

**Interfere (Godly, SaaS).** Background: white with a pink-to-peach light from
the bottom-left behind the app. Sections: the app window shown again later
with a different state selected, text left, app right, both bottom-aligned.
Type: 56px / 550, tight. **Adopt:** reusing the same product window in a new
state further down, so the product tells one continuous story.

**Mintlify (Godly, SaaS).** Background: white with a green line-field drawn
across the hero. Sections: a statement, then a bento of customer results with
one photo tile and one colour tile. **Adopt:** line-field as a quiet signature;
for us the brand teal.

## The three that fit Requital best

1. **Linear**: dark, product-first, and its scroll moment is the product
   building itself rather than decoration. Requital's strongest asset is the
   order board, so the page should stage it the same way: large, framed, lit,
   and coming alive as you scroll. Taken: the dark hero with the product as the
   light source, the quiet text beats between product panels, and the inner UI
   building on scroll (our "Follow an order").
2. **Stripe**: the closest buyer (merchants taking payments) and the best bento.
   Taken: the payment partners as a quiet text strip, the bento of mixed tile
   sizes, each tile with its own small looping UI moment, light page with a
   dark band.
3. **Mercury**: the brief's colour logic (deep ink with a radial light) and its
   type scale. Taken: a 96 to 112px display headline with tight leading, the
   radial glow rising from behind the product, warm off-white light sections,
   and splits whose two columns are the same height.

Not taken from any: logos of customers (we have none we may show), numbers we
cannot prove, WebGL canvases (budget), video (budget), serif display faces
(Host Grotesk is the brand face).
