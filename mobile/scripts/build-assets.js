#!/usr/bin/env node
// Builds the app's icon and splash picture on both phones from brand/svg, so the
// brand files stay the only source. Uses the sharp that the storefront installs:
//   (cd ../storefront && npm ci) && npm run assets
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const sharp = require(path.join(root, "storefront", "node_modules", "sharp"));
const mark = fs.readFileSync(path.join(root, "brand", "svg", "requital-icon-dark.svg"));
const white = Buffer.from(mark.toString().replace(/#[0-9a-f]{6}/gi, "#FFFFFF"));
const INK = "#0A1618";
const res = path.join(__dirname, "..", "android", "app", "src", "main", "res");
const ios = path.join(__dirname, "..", "ios", "App", "App", "Assets.xcassets");

// The mark, `share` of the picture's height, centred. No background = transparent.
async function draw(file, size, share, { background, svg = mark, round = 0 } = {}) {
  const height = Math.round(size * share);
  const logo = await sharp(svg, { density: 1200 }).resize({ height }).png().toBuffer();
  let image = sharp({ create: { width: size, height: size, channels: 4, background: background ?? { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: logo }]);
  if (round) {
    const mask = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * round}"/></svg>`);
    image = sharp(await image.png().toBuffer()).composite([{ input: mask, blend: "dest-in" }]);
  }
  // Apple refuses an icon with see-through parts.
  if (background && !round) image = sharp(await image.png().toBuffer()).flatten({ background });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await image.png({ compressionLevel: 9 }).toFile(file);
}

(async () => {
  const scales = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [name, s] of Object.entries(scales)) {
    const dir = path.join(res, `mipmap-${name}`);
    // Android cuts the 108 dp layer to a circle of 72 at the least.
    await draw(path.join(dir, "ic_launcher_foreground.png"), 108 * s, 0.38);
    await draw(path.join(dir, "ic_launcher_monochrome.png"), 108 * s, 0.38, { svg: white });
    await draw(path.join(dir, "ic_launcher.png"), 48 * s, 0.56, { background: INK, round: 0.22 });
    await draw(path.join(dir, "ic_launcher_round.png"), 48 * s, 0.5, { background: INK, round: 0.5 });
  }
  // The splash icon is 288 dp, of which the inner circle of 192 is sure to show.
  await draw(path.join(res, "drawable-xxhdpi", "splash_icon.png"), 864, 0.36);
  await draw(path.join(ios, "AppIcon.appiconset", "AppIcon-512@2x.png"), 1024, 0.56, { background: INK });
  for (const s of [1, 2, 3]) await draw(path.join(ios, "Splash.imageset", `splash@${s}x.png`), 160 * s, 0.75);
})();
