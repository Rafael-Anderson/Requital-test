// Every word on the requital.io landing page, in one dictionary so an Arabic
// version can be added as copy.ar.ts by a native speaker (never machine
// translated). Each claim here is listed with the code that proves it in
// docs/landing/facts.md; add a claim there before adding it here.
//
// No em dashes in this file (CLAUDE.md, user-facing copy).

export const SIGNUP_URL = "https://admin.requital.io/signup";
export const LOGIN_URL = "https://admin.requital.io/login";
export const SUPPORT_EMAIL = "info.requital.support@gmail.com";
/** Requital's WhatsApp number for demo requests: international format, digits only. */
export const WHATSAPP_NUMBER = "971525320247";
export const DEMO_MESSAGE = "Hi, I'd like a demo of Requital for my shop.";
/** Strict RFC 3986 encoding: encodeURIComponent leaves ! ' ( ) * as they are. */
const encodeText = (t: string) => encodeURIComponent(t).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** "Book a demo" opens WhatsApp with the message already typed. */
export const DEMO_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeText(DEMO_MESSAGE)}`;
export const PRIVACY_URL = "https://admin.requital.io/legal/privacy";
export const SUPPORT_URL = "https://admin.requital.io/support";
export const SITE_URL = "https://requital.io";

export type Point = { title: string; body: string };
export type Row = { term: string; detail: string };
export type Qa = { q: string; a: string };

export type Step = { status: string; title: string; body: string; chip: string; meta: string };
export type Tile = { id: string; title: string; body: string; label: string };

export const copy = {
  meta: {
    title: "Requital: sell online and deliver across the Gulf",
    description:
      "Sell online, deliver across the Gulf and run it from one place: your store, every order, card and Tabby payments, your drivers or Slider. Free to start.",
  },
  skip: "Skip to content",
  nav: {
    links: [
      { href: "#follow", label: "Orders" },
      { href: "#features", label: "Delivery and stock" },
      { href: "#store", label: "Storefront" },
      { href: "#faq", label: "Questions" },
    ],
    login: "Log in",
    homeLabel: "Requital home",
  },
  cta: { main: "Start your store free", demo: "Book a demo on WhatsApp" },
  hero: {
    // Owner's headline (2026-12-13): three sentences, rendered one per line from 640px up.
    // \u00a0 keeps "the Gulf", "Run it" and "one place" together when a line wraps.
    h1: ["Sell online.", "Deliver across the\u00a0Gulf.", "Run\u00a0it from one\u00a0place."],
    lead: "An online store, one board for every order, card and Tabby payments, and delivery by your drivers or Slider.",
    trust: "Free to start, no card needed. Built in Dubai.",
    boardLabel:
      "The Requital order board with demo orders: new, preparing, out for delivery and delivered, each with its total in dirhams, payment and delivery slot.",
    boardHint: "Swipe the board to see every column.",
  },
  partners: {
    label: "Works with",
    names: ["Stripe", "Nomod", "Tabby", "Tamara", "PayPal", "Slider", "Udora"],
  },
  follow: {
    h2: "Follow one order from the first message to the door",
    intro:
      "Website orders land on the board by themselves, and so do orders from your Udora shop once we connect it. This one started on WhatsApp.",
    stepsLabel: "The four steps of one order",
    swipe: "Swipe for the next step.",
    boardLabel: "A demo order, number 1047, moving across the order board from New to Delivered.",
    steps: [
      {
        status: "New",
        title: "The pay link gets paid",
        body: "Build a custom order from the chat and send the pay link. The order shows as paid the moment the customer pays by card.",
        chip: "Paid, card",
        meta: "Receiver: Sara, card message added",
      },
      {
        status: "Preparing",
        title: "Stock follows the recipe",
        body: "Accept it and Requital takes 12 roses, one wrap and one ribbon out of the branch's stock. Cancel it and they go back.",
        chip: "Stock taken",
        meta: "12 roses, 1 wrap, 1 ribbon",
      },
      {
        status: "Out for delivery",
        title: "A Slider rider is on the way",
        body: "In the UAE, book a Slider rider from the order, or add it to your own driver's run. The rider's progress shows on the board.",
        chip: "Slider rider",
        meta: "Picked up, Al Barsha",
      },
      {
        status: "Delivered",
        title: "Delivered, with proof",
        body: "The card moves to Delivered when Slider drops it off. Your own drivers add a proof photo and the cash they collected.",
        chip: "Delivered",
        meta: "Today, 4:52 PM",
      },
    ] as Step[],
  },
  features: {
    h2: "Delivery, stock and invoices in the same place",
    intro: "Everything that happens around an order, set up once and running every day.",
    listLabel: "Delivery, stock and invoice features",
    swipe: "Swipe for more.",
    tiles: [
      {
        id: "zones",
        title: "Delivery fees by area or map circle",
        body: "Each zone has its own fee. The customer's pin or emirate picks the zone at checkout.",
        label: "Demo delivery zones on a map with their fees in dirhams: Dubai Marina 25, Jumeirah 20, Sharjah 35.",
      },
      {
        id: "slots",
        title: "Slots in your time zone",
        body: "Customers choose a slot. Past slots and cut-offs close by themselves.",
        label: "Demo delivery slots: a past slot crossed out, Today 4 to 6 PM chosen, later slots open.",
      },
      {
        id: "slider",
        title: "Slider riders in the UAE",
        body: "Book a rider from the board and follow it to the door, once we set up your Slider account.",
        label: "A demo Slider delivery: rider assigned, picked up, at the drop-off, delivered.",
      },
      {
        id: "run",
        title: "A run for every driver",
        body: "Drivers open their stops on the phone, take a proof photo and record the cash.",
        label: "A demo driver run: the first stop delivered with a photo, the second collecting cash, the third next.",
      },
      {
        id: "scan",
        title: "Supplier invoices read into stock",
        body: "Photograph an invoice. Requital reads the lines, you check them and add them to the branch's stock. Purchase orders and receiving too.",
        label: "A demo supplier invoice read into stock lines: red roses, kraft wrap and satin ribbon.",
      },
      {
        id: "vat",
        title: "VAT invoices and packing slips",
        body: "VAT on every line with a tax summary, credit notes for returns, and a packing slip that shows the driver the cash to collect.",
        label: "A demo tax invoice in dirhams with VAT on each line and a tax summary.",
      },
    ] as Tile[],
  },
  store: {
    h2: "A storefront that looks like your shop",
    intro: "Start from one of four templates, change it in the theme builder and publish it on your own domain.",
    points: [
      { title: "Your own domain", body: "Connect it with one DNS record. The certificate is issued for you." },
      { title: "Found on Google", body: "Sitemaps, product data for search and a Google Merchant Center feed." },
      { title: "Your promotions", body: "Discount codes, automatic discounts, gift cards and affiliate links." },
    ] as Point[],
    mockLabel:
      "A demo storefront called Demo Flowers on a laptop and a phone: a home page with bouquets priced in dirhams, and a product page with a delivery slot and a Tabby option.",
  },
  gulf: {
    h2: "Made for selling in the Gulf",
    intro: "Currency, tax, payments and addresses work the way your customers expect.",
    currencies: ["AED", "SAR", "QAR", "KWD", "BHD", "OMR", "USD"],
    currenciesLabel: "Sell in any of seven currencies",
    rows: [
      { term: "Currency", detail: "AED with the new Dirham symbol, or SAR, QAR, KWD, BHD, OMR and USD." },
      { term: "VAT", detail: "Tax classes per product (standard, zero-rated, exempt), VAT on every invoice line, credit notes." },
      { term: "Payments", detail: "Stripe or Nomod cards, Tabby and Tamara pay-later, PayPal, cash on delivery and pay at pickup." },
      { term: "Addresses", detail: "Emirates and governorates as real fields, with a map pin for the driver." },
    ] as Row[],
  },
  security: {
    h2: "Your keys and customer data, protected",
    intro: "The parts that hold your money and your customers' details get the most care.",
    rows: [
      { term: "Encrypted keys", detail: "Your payment and WhatsApp keys are encrypted with AES-256-GCM and never shown again." },
      { term: "Two-factor sign-in", detail: "Authenticator codes for staff, and a list of active sessions you can end." },
      { term: "Access log", detail: "Each time staff open a customer or an order, or export customer data, it is logged and kept for a year." },
      { term: "Daily backups", detail: "Encrypted copies of the database, restore-tested before each release." },
    ] as Row[],
  },
  faq: {
    h2: "Questions merchants ask",
    intro: "Short answers about price, payments, delivery and moving your shop.",
    helpTitle: "Still have a question?",
    helpBody: "Message us on WhatsApp and we will show you Requital with your own products.",
    items: [
      {
        q: "What does Requital cost?",
        a: "Starting a store is free and needs no card. Paid plans are not published yet; message us to talk about pricing.",
      },
      {
        q: "Which payment methods can my customers use?",
        a: "Stripe or Nomod cards, Tabby, Tamara, PayPal, cash on delivery and pay at pickup, on your own payment accounts.",
      },
      {
        q: "Can I use my own domain?",
        a: "Yes. Add one DNS record and Requital issues the certificate. Your store also has a requital.io address.",
      },
      {
        q: "Who delivers the orders?",
        a: "Your drivers, with the driver app, proof photos and cash collection. In the UAE, also Slider riders once we set up your Slider account.",
      },
      {
        q: "Can I move from Shopify?",
        a: "Yes. Import your Shopify product CSV with variants and images, and redirect old links to the new pages.",
      },
      {
        q: "Is the storefront available in Arabic?",
        a: "Not yet. Storefronts are in English today, with your currency and Gulf address fields.",
      },
      {
        q: "Can I run more than one branch?",
        a: "Yes. Each branch has its own stock and delivery settings; branch staff see only their branch.",
      },
      {
        q: "How do VAT invoices work?",
        a: "Each product has a tax class. Invoices show VAT per line and a tax summary; returns get credit notes.",
      },
      {
        q: "Can I take my data with me?",
        a: "Yes. Export orders, customers, products and inventory as CSV at any time.",
      },
      {
        q: "How do I get help?",
        a: `Message us on WhatsApp with the demo button, or email ${SUPPORT_EMAIL}, about setup, payments or delivery.`,
      },
    ] as Qa[],
  },
  close: {
    h2: "Start your store today",
    line: "Set up your products, payments and delivery, then share your link.",
  },
  footer: {
    columns: [
      {
        title: "Product",
        links: [
          { href: "#follow", label: "Orders" },
          { href: "#features", label: "Delivery and stock" },
          { href: "#store", label: "Storefront" },
          { href: "#faq", label: "Questions" },
        ],
      },
      {
        title: "Company",
        links: [
          { href: SUPPORT_URL, label: "Support" },
          { href: `mailto:${SUPPORT_EMAIL}`, label: "Email us" },
        ],
      },
      {
        title: "Account",
        links: [
          { href: SIGNUP_URL, label: "Create an account" },
          { href: LOGIN_URL, label: "Log in" },
        ],
      },
    ],
    privacy: "Privacy",
    legal: "Requital, Dubai",
    trademarks: "Product names are trademarks of their owners.",
  },
};

// Real customer quotes only, each with written permission. Empty means the
// section does not render at all (components/Testimonials).
export type Testimonial = { quote: string; name: string; role: string };
export const TESTIMONIALS: Testimonial[] = [];
