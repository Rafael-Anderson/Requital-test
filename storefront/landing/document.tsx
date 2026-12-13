// The whole requital.io home page as one static HTML document. It is rendered
// from these React components by landing/landing.generate.test.tsx into
// public/landing-assets/index.html (committed; the same test fails when the
// file no longer matches the components), and proxy.ts serves that file for
// requital.io's "/". It ships no framework JavaScript: the page has nothing to
// hydrate (the FAQ is <details>, motion is CSS), and skipping React on the
// client saves the ~160 KB gzip framework runtime and its main-thread cost on
// phones. It also stays out of the storefront's root layout, so none of the
// shop fonts or shop CSS load here.
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Landing } from "./Landing";
import { SITE_URL, copy } from "./copy.en";
import { landingJsonLd } from "./json-ld";

const FONTS = `
@font-face{font-family:"Host Grotesk";src:url(/landing-assets/fonts/host-grotesk-latin-var.woff2) format("woff2");font-weight:400 700;font-display:swap;unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Host Grotesk Fallback";src:local("Arial");ascent-override:95.95%;descent-override:29.78%;line-gap-override:0%;size-adjust:105.78%}
@font-face{font-family:"Plex Sans Arabic";src:url(/landing-assets/fonts/plex-sans-arabic-400.woff2) format("woff2");font-weight:400;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+0870-089F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF}
@font-face{font-family:"Plex Sans Arabic";src:url(/landing-assets/fonts/plex-sans-arabic-500.woff2) format("woff2");font-weight:500;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+0870-089F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:#0a1618}
.lp{--font-landing:"Host Grotesk","Host Grotesk Fallback";--font-landing-ar:"Plex Sans Arabic"}
`;

/** landing.css, read at build time and inlined, comments and runs of whitespace removed. */
export function landingCss(): string {
  const raw = readFileSync(path.join(__dirname, "landing.css"), "utf8");
  return raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/\s*([{};,>])\s*/g, "$1").replace(/:\s+/g, ":").trim();
}

/** Deferred (a module), about 0.5 KB: marks .lp-reveal elements .lp-seen once they enter the screen
 * (a timed rise, landing.css), and toggles .lp-in on [data-loop] tiles while they are on screen. */
export const LOOP_SCRIPT =
  'const d=document,R=d.documentElement;R.classList.add("lp-js");' +
  'const v=new IntersectionObserver(e=>{for(const x of e)if(x.isIntersecting){x.target.classList.add("lp-seen");v.unobserve(x.target)}},{rootMargin:"0px 0px -8% 0px"});' +
  'for(const t of d.querySelectorAll(".lp-reveal"))v.observe(t);' +
  'const o=new IntersectionObserver(e=>{for(const x of e)x.target.classList.toggle("lp-in",x.isIntersecting)},{rootMargin:"0px 0px -15% 0px"});' +
  'for(const t of d.querySelectorAll("[data-loop]"))o.observe(t)';

function Head() {
  const t = copy.meta.title;
  const d = copy.meta.description;
  const og = `${SITE_URL}/landing-assets/og.png`;
  return (
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{t}</title>
      <meta name="description" content={d} />
      <link rel="canonical" href={`${SITE_URL}/`} />
      <meta name="robots" content="index, follow" />
      <meta name="theme-color" content="#0a1618" />
      <meta name="color-scheme" content="light dark" />
      <meta name="page-type" content="software" />
      <meta name="site-kind" content="software" />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="Requital" />
      <meta property="og:url" content={`${SITE_URL}/`} />
      <meta property="og:title" content={t} />
      <meta property="og:description" content={d} />
      <meta property="og:image" content={og} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content="Requital: sell online, deliver across the Gulf, run it from one place" />
      <meta property="og:locale" content="en_AE" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={t} />
      <meta name="twitter:description" content={d} />
      <meta name="twitter:image" content={og} />
      <link rel="icon" href="/landing-assets/favicon.svg" type="image/svg+xml" />
      <link rel="icon" href="/landing-assets/favicon-32.png" sizes="32x32" type="image/png" />
      <link rel="apple-touch-icon" href="/landing-assets/apple-touch-icon-180.png" />
      <link rel="preload" href="/landing-assets/fonts/host-grotesk-latin-var.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      {/* The hero's entrance runs only when this line ran (design-taste-frontend's
          m-enter head line): without script the page shows at rest. */}
      <script dangerouslySetInnerHTML={{ __html: 'document.documentElement.classList.add("m-enter")' }} />
      <style dangerouslySetInnerHTML={{ __html: FONTS + landingCss() }} />
    </head>
  );
}

export function renderLandingDocument(): string {
  const html = renderToStaticMarkup(
    <html lang="en" dir="ltr" data-type="software" data-radius="soft" data-buttons="tonal">
      <Head />
      <body className="lp">
        <Landing />
        {/* The only page script (see LOOP_SCRIPT). */}
        <script type="module" dangerouslySetInnerHTML={{ __html: LOOP_SCRIPT }} />
        <script
          type="application/ld+json"
          // JSON.stringify output with "<" escaped, so no string in the copy can close the script.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(landingJsonLd()).replace(/</g, "\\u003c") }}
        />
      </body>
    </html>,
  );
  return `<!DOCTYPE html>${html}`;
}
