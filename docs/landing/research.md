# requital.io landing page: research

Collected 2026-12-13. Pages were fetched with `curl` (server-rendered HTML) or headless Chromium and
reduced to title, meta description, headings and button text. Every competitor line below is quoted
as served on that date; nothing from these pages is copied into the Requital page.

## 1. Competitor and reference pages

| Site | Hero headline (h1) | Subhead / meta description | CTA wording | Section order (as served) | Proof used | One thing worth stealing |
|---|---|---|---|---|---|---|
| [Shopify UAE](https://www.shopify.com/ae) | "Be the next AI all-star store they line up for" | "Try Shopify free. Build or grow your business fast with AI..." | "Start for free", "Pick a plan that fits" | hero, sell everywhere, grow worldwide, Sidekick AI, checkout, apps, "no better place to build", close | brand scale, "world's best-converting checkout" | One action ("Start for free") repeated in the nav, hero and close with the same words |
| Salla ([salla.com](https://salla.com/), bot-protected; read via [salla.com/ai-info](https://salla.com/ai-info/) and search snapshots) | (Arabic; not readable headless) | Launch an online store in minutes; payments, shipping and management in one place | (Arabic "create your store") | (not readable) | 68k+ active merchants, $13B+ 2025 sales (their own claim) | Pitches the whole job (store, payments, shipping) as one place, in Arabic first |
| [Zid (EN)](https://zid.sa/en/) / [Zid (AR)](https://zid.sa/) | Title: "Create Your Online Store Easily and Start Selling Within 24 Hours"; h1 "From Stories To Numbers" / "من القصص إلى الأرقام" | "integrated platform for creating an online store in minutes, with comprehensive solutions for payment, local and international shipping, inventory management, and effective marketing" | "Start for free", "Launch Store Now" ([Madfu page](https://zid.sa/en/madfu)) | stats, "for all shapes and sizes", features (builder, payments, shipping, marketing, themes, POS, support), merchant stories, "more than tools" | +13,500 / +10 billion / +15 million figures, merchant carousel | A time-bound promise ("within 24 hours") in the title; Arabic copy written natively and colloquially ("ميّزات تكمّل تجارتك من A إلى زد"), not translated |
| [Dukan / dukany.io](https://dukany.io) | "Build your E-Commerce success with dukany" | "Build your website, showcase products, track inventory, accept online payments..." | "Get Started", "Get Started Now" | partners, bio links, industries, themes, integrations, payments, services, clients | partner and client logos | Shows the payment and integration partners by name (only where live) |
| [Stripe](https://stripe.com) | "Financial infrastructure to grow your revenue" | "Accept payments, handle business banking, and implement custom revenue models..." | "Start now", "Contact sales" | hero, solutions grid, "backbone of global commerce" stats, businesses of all sizes, developers | 135+, $1.9T, 99.999%, 200M+ | Two CTAs with clearly different jobs (self-serve vs talk to us) |
| [Linear](https://linear.app) | "Where your teams plan, build, and review software" | "the product development system for teams and agents" | "Get started" | hero with a live-looking app window, intake/plan/build/review chapters | the product UI itself | The product UI as live HTML in the hero, readable at a glance, not a screenshot in a mock phone |
| [Vercel](https://vercel.com) | "Agentic Infrastructure" | "The autonomous stack for every app and agent." | (not in the server HTML) | agents, apps, platforms, recently shipped, stack lists | frameworks, platform scale | A short, category-first h1 |
| [Framer](https://www.framer.com) | "Framer is the pro website builder with a world-class design agent" | "The free website builder ... hosting, CMS, analytics, SEO, and AEO built in." | (not in the server HTML) | builder, agents, "Not just vibes, a full platform" (performance, CMS, SEO, hosting, security...), shipped with Framer, marketplace | sites built with it | "A full platform" grid that names the boring-but-decisive parts (hosting, SEO, security) |
| [Lemon Squeezy](https://www.lemonsqueezy.com) | "Sell digital products globally, now on Stripe" | "Payments, tax & subscriptions for software companies" | "Get started" | hero, FAQ of 13 real objections ("Do I need a credit card to sign up?", "How and when do I get paid?") | fees stated in the FAQ | An FAQ that answers the money and lock-in objections directly |
| [Raycast](https://www.raycast.com) (Godly/Awwwards regular) | "Your shortcut to everything." | "one shortcut for apps, files, windows... Free for Mac and Windows." | "Download for Mac" | hero, extensions, AI, store | product shown in motion | A CTA that names the exact thing you get ("Download for Mac") |
| [Mercury](https://mercury.com) (Godly regular) | "Radically different banking" | "Apply in 10 minutes for business banking..." | "Open account" | hero, product tabs, 450K+ customers, feature list | customer count | A time fact in the subhead ("Apply in 10 minutes") |
| [Resend](https://resend.com) (Awwwards/Godly regular) | "Email for developers" | "The best way to reach humans instead of spam folders." | "Get started" | hero, integrate (code tabs), features | customers (client-rendered) | Category + buyer as the whole h1 |

### How Salla and Zid pitch to Gulf merchants

- **Arabic first, natively written.** Zid's Arabic page is not a translation of the English one; it uses
  Gulf colloquial phrasing and wordplay on its own name. Salla serves Arabic by default (`lang="ar" dir="rtl"`).
- **Time to launch** is the hook (Zid: "within 24 hours"; Salla: "in minutes", "under 48 hours").
- **Everything in one place**: store, payments, shipping, inventory, marketing.
- **Scale proof** (merchant counts, billions in sales). Requital has no such figures to show and will not invent them.

## 2. Conversion guidance (verified and applied)

| Guidance | Source | How the page applies it |
|---|---|---|
| Outcome-focused headline understandable in five seconds; category first | taste-skill `copy.md` rule 1; Linear, Resend, Vercel h1s above | h1 names what Requital is and for whom |
| Specific CTA copy, a verb and the object you get | taste-skill `copy.md` rule 4; Raycast "Download for Mac", Mercury "Open account" | "Start your store free" (to admin signup), "Book a demo" (WhatsApp/email) |
| One page, one goal | Shopify uses one wording for its main action everywhere | Signup is the only filled button; the same words in nav, hero and close |
| Trust signals above the fold | Stripe, Mercury | One true line under the CTAs (no invented numbers) |
| 5 to 8 structured sections | taste-skill `sections.md` software plan | Hero, facts strip, problem/solution, feature chapters, Gulf, security, FAQ, close |
| Mobile first, tap targets of at least 48px with spacing | [Lighthouse tap targets](https://developer.chrome.com/docs/lighthouse/seo/tap-targets) (48x48, about 8px spacing); mobile share 58% of traffic in 2022 per [Web Almanac 2022](https://almanac.httparchive.org/en/2022/mobile-web), 79.4% median in CrUX per [Web Almanac 2021](https://almanac.httparchive.org/en/2021/mobile-web) | Buttons 48px tall, full width at 390, menu links 48px |
| Each extra second of load costs conversions | [Portent, "Site Speed is (Still) Impacting Your Conversion Rate"](https://www.portent.com/blog/analytics/research-site-speed-hurting-everyone.htm): e-commerce conversion 3.05% at 1s down to 0.67% at 4s, about 0.3 points per extra second. The commonly quoted "7% per second" figure could not be traced to a primary source and is not relied on. | Server-rendered page, near-zero JS, AVIF/WebP images, no third-party scripts |
| Core Web Vitals: LCP <= 2.5s, INP <= 200ms, CLS <= 0.1 (75th percentile) | [web.dev, defining Core Web Vitals thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds) | Measured with Lighthouse on a production build (see the PR) |
| FAQ answers the money and lock-in objections | Lemon Squeezy FAQ | FAQ covers cost, card, domains, payments, data export, Arabic, support |
| No invented proof | taste-skill `copy.md` "No invented proof" | Facts strip of true specifics; testimonial slot hidden until real quotes exist |

## 3. Takeaways for Requital

1. Say the category and the buyer in the h1; put the hard, true specifics (AED, VAT invoices, Tabby/Tamara, own riders) right under it.
2. Show the real admin UI (order board, delivery, Scan to Stock) as the hero visual, the way Linear does, built in HTML so it stays crisp.
3. Gulf merchants are pitched "everything in one place" and "fast to launch" by Salla and Zid. Requital's true differentiator is the day-to-day operations they talk less about: the order board, own riders plus Slider, recipe-based stock, receipt scanning, Shopify/Udora orders in the same board.
4. No merchant counts, no stars, no logos of customers until they are real and permitted.
5. Arabic must be written by a native speaker, as Zid's is; the page ships English with a dictionary ready for Arabic.

## Sources

- https://www.shopify.com/ae
- https://salla.com/ai-info/ and https://salla.com/ (bot-protected at fetch time)
- https://zid.sa/en/ , https://zid.sa/ , https://zid.sa/en/madfu
- https://dukany.io
- https://stripe.com
- https://linear.app
- https://vercel.com
- https://www.framer.com
- https://www.lemonsqueezy.com
- https://www.raycast.com
- https://mercury.com
- https://resend.com
- https://www.portent.com/blog/analytics/research-site-speed-hurting-everyone.htm
- https://web.dev/articles/defining-core-web-vitals-thresholds
- https://developer.chrome.com/docs/lighthouse/seo/tap-targets
- https://almanac.httparchive.org/en/2022/mobile-web and https://almanac.httparchive.org/en/2021/mobile-web
