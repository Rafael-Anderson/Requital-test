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

export const copy = {
  meta: {
    title: "Requital: sell online and deliver across the Gulf",
    description:
      "Sell online, deliver across the Gulf and run it from one place: your store, every order, card and Tabby payments, your drivers or Slider. Free to start.",
  },
  skip: "Skip to content",
  nav: {
    links: [
      { href: "#orders", label: "Orders" },
      { href: "#delivery", label: "Delivery" },
      { href: "#stock", label: "Stock" },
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
    trust: "Free to start, no card needed. Tabby, Tamara, Stripe and Nomod at checkout. Built in Dubai.",
    boardLabel:
      "The Requital order board with demo orders: new, preparing, out for delivery and delivered, each with its total in dirhams, payment and delivery slot.",
  },
  orders: {
    h2: "Every order on one board",
    intro:
      "Website orders land on the board by themselves, and so do orders from your Udora shop once we connect it. Orders you take on WhatsApp or the phone become custom orders with a pay link.",
    points: [
      {
        title: "Sends a pay link for phone orders",
        body: "Build the order, send the link, and it becomes a paid order the moment the customer pays by card or Tabby.",
      },
      {
        title: "Keeps the receiver and the card message",
        body: "The receiver's name and phone, the gift message and the delivery slot stay on the order.",
      },
      {
        title: "Prints invoices and packing slips",
        body: "Each order gets a VAT invoice and a packing slip that shows the driver the cash to collect.",
      },
    ] as Point[],
    visualLabel: "A demo custom order for a birthday cake with its pay link sent and then paid by Tabby.",
  },
  delivery: {
    h2: "Delivery by your drivers or a Slider rider",
    intro: "Set fees by area, let customers pick a slot, and see where every order is without calling anyone.",
    cards: [
      { title: "Charges by area or map circle", body: "Each zone has its own fee. A customer's pin or emirate picks the zone." },
      { title: "Offers delivery slots", body: "Customers choose a slot. Past slots and cut-offs follow your shop's time zone." },
      { title: "Gives drivers their run", body: "Drivers open the run on their phone, take a proof photo and record the cash." },
      { title: "Books Slider riders in the UAE", body: "Send an order to a Slider rider from the board and follow it to the door." },
    ] as Point[],
    visualLabels: [
      "Demo delivery zones with their fees in dirhams: Dubai Marina 25, Jumeirah 20, Sharjah 35.",
      "Demo delivery slots: a past slot crossed out, Today 4 to 6 PM chosen, and later slots open.",
      "A demo driver run: the first stop delivered with a photo, the second collecting cash, the third next.",
      "A demo Slider delivery: rider assigned, picked up, now at the drop-off.",
    ],
  },
  stock: {
    h2: "Stock that follows the recipe",
    intro:
      "A bouquet uses roses, wrap and ribbon. Requital takes each one out of stock with the order and puts it back if the order is cancelled.",
    points: [
      { title: "Reads supplier invoices", body: "Photograph an invoice. Requital reads the lines, you check them and add them to stock." },
      { title: "Keeps stock per branch", body: "Each branch has its own stock, staff and delivery settings." },
      { title: "Orders from suppliers", body: "Purchase orders, receiving and a movement history for every item." },
    ] as Point[],
    visualLabel: "A demo supplier invoice read into stock lines: red roses, kraft wrap and satin ribbon.",
  },
  store: {
    h2: "A storefront you can make your own",
    intro:
      "Start from one of four templates, edit it in the theme builder and publish it on your own domain.",
    points: [
      { title: "Uses your own domain", body: "Connect your domain with one DNS record. The certificate is issued for you." },
      { title: "Lists your products on Google", body: "Per-shop sitemaps, product data for search, and a Google Merchant Center feed." },
      { title: "Runs your promotions", body: "Discount codes, automatic discounts, gift cards and affiliate links." },
    ] as Point[],
    shotAlt: "The Requital theme builder editing a demo shop's home page, with the section list on the left and the live preview on the right.",
  },
  gulf: {
    h2: "Made for selling in the Gulf",
    intro: "Currency, tax, payments and addresses work the way your customers expect.",
    rows: [
      { term: "Currency", detail: "AED with the new Dirham symbol, or SAR, QAR, KWD, BHD, OMR and USD." },
      { term: "VAT", detail: "Tax classes per product (standard, zero-rated, exempt), VAT on every invoice line, credit notes." },
      { term: "Payments", detail: "Stripe or Nomod cards, Tabby and Tamara pay-later, PayPal, cash on delivery and pay at pickup." },
      { term: "Addresses", detail: "Emirates and governorates as real fields, with a map pin for the driver." },
    ] as Row[],
    invoiceLabel: "A demo tax invoice in dirhams with VAT on each line and a tax summary.",
  },
  security: {
    h2: "Your keys and customer data, protected",
    intro: "The parts that hold your money and your customers' details get the most care.",
    rows: [
      { term: "Payment keys", detail: "Your gateway and WhatsApp keys are encrypted with AES-256-GCM and never shown again." },
      { term: "Sign-in", detail: "Two-factor sign-in for staff, and a list of active sessions you can end." },
      { term: "Access log", detail: "Each time staff open a customer or an order, or export customer data, it is logged and kept for a year." },
      { term: "Backups", detail: "Daily encrypted backups of the database, restore-tested before each release." },
    ] as Row[],
    visualLabel: "A demo security page: two-factor sign-in on, two active sessions, and recent customer data views.",
  },
  faq: {
    h2: "Questions merchants ask",
    items: [
      {
        q: "What does Requital cost?",
        a: "Starting a store is free and needs no card. Paid plans are not published yet; email us to talk about pricing.",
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
          { href: "#orders", label: "Orders" },
          { href: "#delivery", label: "Delivery" },
          { href: "#stock", label: "Stock" },
          { href: "#store", label: "Storefront" },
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
