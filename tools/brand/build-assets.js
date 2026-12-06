#!/usr/bin/env node
/*
 * Builds every Requital brand file from the designer's vector sources in
 * brand/source/ (never edited here). Output: brand/svg, brand/png, brand/ico,
 * plus the copies the admin serves (admin/app metadata files and
 * admin/public/brand).
 *
 *   node tools/brand/build-assets.js          write everything
 *   node tools/brand/build-assets.js --check  exit 1 if a committed file differs
 *
 * Rasters are rendered with sharp (libvips/librsvg), resolved from the
 * storefront's node_modules where Next already installs it, so this script
 * needs no dependency of its own. Run `npm ci` in storefront/ first.
 *
 * Geometry is taken from the designer's paths, unchanged. The horizontal
 * lockup and the four app tiles were only delivered as a raster brand sheet
 * (brand/source/brand-sheet.jpg), so they are assembled here from the same
 * paths with the proportions measured on that sheet (see LOCKUP and TILE).
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "brand", "source");
const CHECK = process.argv.includes("--check");

// Brand colours (brand sheet): teal, near-black, white. On a dark background
// the designer's own files use mint and off-white instead.
const C = {
  teal: "#008080",
  ink: "#0A1618",
  white: "#FFFFFF",
  mint: "#00D2B4",
  offWhite: "#E6F7F5",
};
const LIGHT = { ink: C.ink, accent: C.teal }; // for light backgrounds
const DARK = { ink: C.offWhite, accent: C.mint }; // for dark backgrounds

// Measured on brand-sheet.jpg (px on the 1240 wide sheet): the R icon is 185
// tall, the wordmark's capitals 75 (0.405 of the icon), the gap between them
// 53 (0.286), capitals centred on the icon's vertical centre.
const LOCKUP = { capsToIcon: 0.405, gapToIcon: 0.286 };
// Tiles on the sheet are 170 square, corner radius 18 (0.106), the R 125 tall
// (0.735), the outlined tile's border 4 (0.024).
const TILE = { radius: 0.106, iconHeight: 0.735, stroke: 0.024 };
// "R" wordmark (2026-12-06): the R mark (with its two dots) IS the first letter
// of the word, followed by EQUITAL from the designer's wordmark. Option A of the
// three previews: the mark's letter body (the R path without its dots) scaled to
// exactly the capital height and set on the same baseline, so its stems line up
// with E, U, I, T, A and L; the dots overshoot the cap line and the baseline as
// they do in the mark. The gap from the R's bowl to the E is the designer's own
// R-to-E gap in the wordmark (7.75 units at cap height 104.52).
const WORDMARK_R = { gapToE: 7.75 };

function sharp() {
  const p = path.join(ROOT, "storefront", "node_modules", "sharp");
  try {
    return require(p);
  } catch {
    throw new Error("sharp not found: run `npm ci` in storefront/ first");
  }
}

// ---- read the designer's paths ------------------------------------------

function readSource(name) {
  return fs.readFileSync(path.join(SRC, name), "utf8");
}

function classFills(svg) {
  const fills = {};
  for (const m of svg.matchAll(/\.(st\d+)\s*\{\s*fill:\s*([^;]+);/g)) fills[m[1]] = m[2].trim();
  return fills;
}

// Every <path>/<circle>/<ellipse> with its class, in document order.
function shapes(svg) {
  const out = [];
  for (const m of svg.matchAll(/<(path|circle|ellipse)\s+([^>]*?)\/>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([a-z]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    out.push({ tag: m[1], attrs });
  }
  return out;
}

function shapeXml(s, fill) {
  const keep = Object.entries(s.attrs)
    .filter(([k]) => k !== "class")
    .map(([k, v]) => `${k}="${v}"`)
    .join(" ");
  return `<${s.tag} fill="${fill}" ${keep}/>`;
}

// Stacked logo: the icon is the last <g> (R path + two dots), the wordmark the
// eight letter paths before it. Class st1 is the accent (teal) in that file.
const stacked = readSource("logo-stacked-color-transparent.svg");
const stackedFills = classFills(stacked);
const stackedShapes = shapes(stacked);
const accentClass = Object.keys(stackedFills).find((k) => /teal|#008080/i.test(stackedFills[k]));
const WORD = stackedShapes.slice(0, 8);
const ICON = stackedShapes.slice(8);
if (WORD.length !== 8 || ICON.length !== 3) throw new Error("unexpected stacked logo structure");

// 24px favicon source, hinted by the designer for small sizes.
const fav24 = readSource("favicon-r-24-color-on-dark.svg");
const fav24Shapes = shapes(fav24).filter((s) => s.tag !== "rect");

function role(s, accentCls) {
  return s.attrs.class === accentCls ? "accent" : "ink";
}

function group(list, colours, accentCls, transform) {
  const body = list.map((s) => shapeXml(s, colours[role(s, accentCls)])).join("");
  return transform ? `<g transform="${transform}">${body}</g>` : body;
}

// ---- bounding boxes (exact enough: rendered at 8x, trimmed) ---------------

async function bbox(list, viewBox) {
  const [, , w, h] = viewBox;
  const scale = 8;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.join(" ")}" width="${w * scale}" height="${h * scale}">${group(list, { ink: "#000", accent: "#000" }, accentClass)}</svg>`;
  const { info } = await sharp()(Buffer.from(svg)).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true });
  const x = viewBox[0] + -info.trimOffsetLeft / scale;
  const y = viewBox[1] + -info.trimOffsetTop / scale;
  return { x, y, w: info.width / scale, h: info.height / scale };
}

const r2 = (n) => Math.round(n * 100) / 100;
const vb = (b, pad = 0) => [r2(b.x - pad), r2(b.y - pad), r2(b.w + 2 * pad), r2(b.h + 2 * pad)].join(" ");

function svgDoc(viewBox, body, { title = "Requital", width, height } = {}) {
  const size = width ? ` width="${width}" height="${height}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"${size} role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;
}

// ---- build ----------------------------------------------------------------

async function build() {
  const files = new Map(); // relative path -> Buffer|string
  const VB = [0, 0, 1080, 1080];
  const iconBox = await bbox(ICON, VB);
  const wordBox = await bbox(WORD, VB);
  const stackBox = await bbox([...ICON, ...WORD], VB);
  // Capitals top/bottom: the R/E/U/I/T/A/L stems run from 679.39 to 783.91.
  const capsTop = 679.39;
  const capsH = 783.91 - 679.39;

  // Horizontal lockup, in the icon's own units.
  const s = (LOCKUP.capsToIcon * iconBox.h) / capsH;
  const wx = iconBox.x + iconBox.w + LOCKUP.gapToIcon * iconBox.h;
  const wy = iconBox.y + (iconBox.h - capsH * s) / 2;
  const wordT = `translate(${r2(wx - wordBox.x * s)} ${r2(wy - capsTop * s)}) scale(${r2(s * 10000) / 10000})`;
  const horizBox = {
    x: iconBox.x,
    y: Math.min(iconBox.y, wy),
    w: wx + wordBox.w * s - iconBox.x,
    h: Math.max(iconBox.y + iconBox.h, wy + (wordBox.y + wordBox.h - capsTop) * s) - Math.min(iconBox.y, wy),
  };

  // "R" wordmark: mark body (ICON[0], the R path) fitted to the capitals.
  const markBody = await bbox([ICON[0]], VB);
  const capsBottom = capsTop + capsH;
  const eLeft = (await bbox([WORD[1]], VB)).x;
  const rs = capsH / markBody.h;
  const rtx = eLeft - WORDMARK_R.gapToE - (markBody.x + markBody.w) * rs;
  const rty = capsBottom - (markBody.y + markBody.h) * rs;
  const wordmarkRT = `translate(${r2(rtx)} ${r2(rty)}) scale(${r2(rs * 100000) / 100000})`;
  const EQUITAL = WORD.slice(1); // drop the wordmark's own R
  const equitalBox = await bbox(EQUITAL, VB);
  const markX = iconBox.x * rs + rtx;
  const markTop = iconBox.y * rs + rty;
  const markBottom = (iconBox.y + iconBox.h) * rs + rty;
  const wordRBox = {
    x: markX,
    y: Math.min(markTop, equitalBox.y),
    w: equitalBox.x + equitalBox.w - markX,
    h: Math.max(markBottom, equitalBox.y + equitalBox.h) - Math.min(markTop, equitalBox.y),
  };
  const wordmarkR = (col) => group(ICON, col, accentClass, wordmarkRT) + group(EQUITAL, col, accentClass);

  const variants = { light: LIGHT, dark: DARK };
  const svgs = {};
  for (const [name, col] of Object.entries(variants)) {
    svgs[`requital-logo-stacked-${name}`] = svgDoc(vb(stackBox), group([...ICON, ...WORD], col, accentClass));
    svgs[`requital-logo-horizontal-${name}`] = svgDoc(
      vb(horizBox),
      group(ICON, col, accentClass) + group(WORD, col, accentClass, wordT),
    );
    svgs[`requital-icon-${name}`] = svgDoc(vb(iconBox), group(ICON, col, accentClass));
    svgs[`requital-wordmark-${name}`] = svgDoc(vb(wordBox), group(WORD, col, accentClass));
    svgs[`wordmark-r-${name}`] = svgDoc(vb(wordRBox), wordmarkR(col));
  }

  // App tiles (square, 0 0 100 100).
  const tileIcon = (fills) => {
    const k = (TILE.iconHeight * 100) / iconBox.h;
    const tx = 50 - (iconBox.x + iconBox.w / 2) * k;
    const ty = 50 - (iconBox.y + iconBox.h / 2) * k;
    return group(ICON, fills, accentClass, `translate(${r2(tx)} ${r2(ty)}) scale(${r2(k * 100000) / 100000})`);
  };
  const rad = r2(TILE.radius * 100);
  const sw = TILE.stroke * 100;
  const tiles = {
    "requital-tile-dark": `<rect width="100" height="100" rx="${rad}" fill="${C.ink}"/>` + tileIcon({ ink: C.white, accent: C.teal }),
    "requital-tile-outline": `<rect x="${sw / 2}" y="${sw / 2}" width="${100 - sw}" height="${100 - sw}" rx="${r2(rad - sw / 2)}" fill="${C.white}" stroke="${C.ink}" stroke-width="${sw}"/>` + tileIcon({ ink: C.ink, accent: C.teal }),
    "requital-tile-teal-white": `<rect width="100" height="100" rx="${rad}" fill="${C.teal}"/>` + tileIcon({ ink: C.white, accent: C.white }),
    "requital-tile-teal-dark": `<rect width="100" height="100" rx="${rad}" fill="${C.teal}"/>` + tileIcon({ ink: C.ink, accent: C.ink }),
  };
  for (const [name, body] of Object.entries(tiles)) svgs[name] = svgDoc("0 0 100 100", body);

  // Favicon: the designer's 24px hinted mark, off-white and mint on a rounded
  // near-black square, so it reads on light and dark browser tabs alike.
  const fav24Fills = classFills(fav24);
  const fav24Accent = Object.keys(fav24Fills).find((k) => /00d2b4/i.test(fav24Fills[k]));
  const faviconBody = `<rect width="24" height="24" rx="5" fill="${C.ink}"/>` + group(fav24Shapes, DARK, fav24Accent);
  svgs["favicon"] = svgDoc("0 0 24 24", faviconBody);

  for (const [name, doc] of Object.entries(svgs)) files.set(`brand/svg/${name}.svg`, doc);

  // ---- rasters ----
  const S = sharp();
  const png = async (svg, w, h, { background } = {}) => {
    let img = S(Buffer.from(svg)).resize(w, h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } });
    if (background) img = img.flatten({ background });
    return img.png({ compressionLevel: 9, adaptiveFiltering: true, palette: false }).toBuffer();
  };
  const sized = (svg, w, h) => svg.replace("<svg ", `<svg width="${w}" height="${h}" `);

  // Full-bleed square app icon (no rounding: iOS, Android and Shopify round it
  // themselves). icon at `scale` of the side, off-white and mint on ink.
  const squareIcon = (side, scale) => {
    const k = (scale * side) / iconBox.h;
    const tx = side / 2 - (iconBox.x + iconBox.w / 2) * k;
    const ty = side / 2 - (iconBox.y + iconBox.h / 2) * k;
    return svgDoc(
      `0 0 ${side} ${side}`,
      `<rect width="${side}" height="${side}" fill="${C.ink}"/>` + group(ICON, DARK, accentClass, `translate(${r2(tx)} ${r2(ty)}) scale(${r2(k * 100000) / 100000})`),
      { width: side, height: side },
    );
  };

  const faviconPng = {};
  for (const n of [16, 32, 48]) faviconPng[n] = await png(sized(svgs.favicon, n, n), n, n);
  files.set("brand/png/favicon-16.png", faviconPng[16]);
  files.set("brand/png/favicon-32.png", faviconPng[32]);
  files.set("brand/png/favicon-48.png", faviconPng[48]);
  files.set("brand/ico/favicon.ico", ico([16, 32, 48].map((n) => ({ size: n, data: faviconPng[n] }))));

  files.set("brand/png/apple-touch-icon-180.png", await png(squareIcon(180, 0.6), 180, 180));
  files.set("brand/png/icon-192.png", await png(sized(svgs["requital-tile-dark"].replace(C.white, C.offWhite).replaceAll(`fill="${C.teal}"`, `fill="${C.mint}"`), 192, 192), 192, 192));
  files.set("brand/png/icon-512.png", await png(sized(svgs["requital-tile-dark"].replace(C.white, C.offWhite).replaceAll(`fill="${C.teal}"`, `fill="${C.mint}"`), 512, 512), 512, 512));
  // Maskable: the mark inside the 80% safe circle (icon 50% of the side).
  files.set("brand/png/icon-maskable-192.png", await png(squareIcon(192, 0.5), 192, 192));
  files.set("brand/png/icon-maskable-512.png", await png(squareIcon(512, 0.5), 512, 512));
  files.set("brand/png/shopify-app-icon-1200.png", await png(squareIcon(1200, 0.6), 1200, 1200));

  // Open Graph 1200x630: the R wordmark (dark variant) centred on ink.
  {
    const W = 1200, H = 630;
    const logoW = 760;
    const k = logoW / wordRBox.w;
    const tx = (W - logoW) / 2 - wordRBox.x * k;
    const ty = (H - wordRBox.h * k) / 2 - wordRBox.y * k;
    const og = svgDoc(
      `0 0 ${W} ${H}`,
      `<rect width="${W}" height="${H}" fill="${C.ink}"/><g transform="translate(${r2(tx)} ${r2(ty)}) scale(${r2(k * 100000) / 100000})">${wordmarkR(DARK)}</g>`,
      { width: W, height: H },
    );
    files.set("brand/png/og-admin-1200x630.png", await png(og, W, H));
  }

  // Email logos, 2x: horizontal lockup 360x(…) px, shown at 180 wide. One for
  // white backgrounds (ink + teal), one for dark (off-white + mint).
  for (const [name] of Object.entries(variants)) {
    const w = 360;
    const h = Math.round((horizBox.h / horizBox.w) * w);
    files.set(`brand/png/email-logo-${name}@2x.png`, await png(sized(svgs[`requital-logo-horizontal-${name}`], w, h), w, h));
  }
  // Email logos for the R wordmark, 2x: 400 px wide, shown at 200.
  for (const [name] of Object.entries(variants)) {
    const w = 400;
    const h = Math.round((wordRBox.h / wordRBox.w) * w);
    files.set(`brand/png/email-wordmark-r-${name}@2x.png`, await png(sized(svgs[`wordmark-r-${name}`], w, h), w, h));
  }
  // Generic logo PNGs (2x of a 240 wide stacked logo) for documents.
  for (const [name] of Object.entries(variants)) {
    const w = 480;
    const h = Math.round((stackBox.h / stackBox.w) * w);
    files.set(`brand/png/logo-stacked-${name}@2x.png`, await png(sized(svgs[`requital-logo-stacked-${name}`], w, h), w, h));
  }

  // ---- copies served by the admin ----
  files.set("admin/app/favicon.ico", files.get("brand/ico/favicon.ico"));
  files.set("admin/app/icon.svg", svgs.favicon);
  files.set("admin/app/apple-icon.png", files.get("brand/png/apple-touch-icon-180.png"));
  files.set("admin/app/opengraph-image.png", files.get("brand/png/og-admin-1200x630.png"));
  for (const f of [
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-192.png",
    "icon-maskable-512.png",
    "email-logo-light@2x.png",
    "email-logo-dark@2x.png",
    "email-wordmark-r-light@2x.png",
    "email-wordmark-r-dark@2x.png",
  ]) files.set(`admin/public/brand/${f}`, files.get(`brand/png/${f}`));
  for (const n of [
    "requital-logo-horizontal-light",
    "requital-logo-horizontal-dark",
    "requital-logo-stacked-light",
    "requital-logo-stacked-dark",
    "requital-icon-light",
    "requital-icon-dark",
    "wordmark-r-light",
    "wordmark-r-dark",
  ]) files.set(`admin/public/brand/${n}.svg`, svgs[n]);

  // Paths for the admin's inline <RequitalLogo> (admin/components/brand).
  const toTs = (list) =>
    "[" + list.map((s0) => `{ tag: "${s0.tag}", accent: ${s0.attrs.class === accentClass}, attrs: ${JSON.stringify(Object.fromEntries(Object.entries(s0.attrs).filter(([k]) => k !== "class")))} }`).join(",\n  ") + "]";
  files.set(
    "admin/lib/brand-logo-paths.ts",
    `// GENERATED by tools/brand/build-assets.js from brand/source. Do not edit.
export interface BrandShape {
  tag: "path" | "circle" | "ellipse";
  accent: boolean;
  attrs: Record<string, string>;
}
export const BRAND_ICON: BrandShape[] = ${toTs(ICON)};
export const BRAND_WORDMARK: BrandShape[] = ${toTs(WORD)};
export const BRAND_VIEWBOX = {
  icon: "${vb(iconBox)}",
  wordmark: "${vb(wordBox)}",
  stacked: "${vb(stackBox)}",
  horizontal: "${vb(horizBox)}",
  "wordmark-r": "${vb(wordRBox)}",
} as const;
export const BRAND_HORIZONTAL_WORDMARK_TRANSFORM = "${wordT}";
// The R wordmark: the mark drawn with this transform, then EQUITAL (BRAND_WORDMARK minus its R).
export const BRAND_WORDMARK_R_MARK_TRANSFORM = "${wordmarkRT}";
`,
  );

  // The Shopify App Home page (backend) shows the logo as a data: image.
  files.set(
    "backend/src/common/brand-logo-svg.ts",
    `// GENERATED by tools/brand/build-assets.js from brand/source. Do not edit.
// Requital's R wordmark for light backgrounds (ink #0A1618, teal #008080).
export const REQUITAL_WORDMARK_R_LIGHT_SVG =
  '${svgs["wordmark-r-light"].trim().replace(/'/g, "&#39;")}';
`,
  );

  return { files, geometry: { iconBox, wordBox, stackBox, horizBox, markBody, wordRBox, wordmarkRT } };
}

// ICO container holding PNG images (supported by every current browser).
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach((img, i) => {
    const o = i * 16;
    dir.writeUInt8(img.size >= 256 ? 0 : img.size, o);
    dir.writeUInt8(img.size >= 256 ? 0 : img.size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(img.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += img.data.length;
  });
  return Buffer.concat([header, dir, ...images.map((i) => i.data)]);
}

build()
  .then(({ files, geometry }) => {
    let bad = 0;
    for (const [rel, content] of files) {
      const abs = path.join(ROOT, rel);
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
      if (CHECK) {
        // SVGs must match byte for byte; rasters only need to exist (libvips
        // versions can differ by a byte of compression between machines).
        if (!fs.existsSync(abs) || (/\.(svg|ts)$/.test(rel) && !fs.readFileSync(abs).equals(buf))) {
          console.error(`out of date: ${rel}`);
          bad++;
        }
        continue;
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
      console.log(`${String(buf.length).padStart(7)}  ${rel}`);
    }
    if (!CHECK) console.log(JSON.stringify(geometry));
    if (bad) process.exit(1);
  })
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
