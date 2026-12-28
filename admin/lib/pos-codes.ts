import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { QRCodeSVG } from "qrcode.react";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Cards for the tables: six on an A4 page, to cut out. Black on white, so every phone reads them. */
export function codesHtml(shop: string, cards: { title: string; url: string }[], says: string[]): string {
  const qr = (value: string) => renderToStaticMarkup(createElement(QRCodeSVG, { value, size: 180, level: "M", marginSize: 2 }));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>QR codes</title><style>
@page{size:A4;margin:10mm}
*{box-sizing:border-box}
body{margin:0;color:#000;background:#fff;font:14px/1.4 ui-sans-serif,system-ui,Arial,sans-serif;display:grid;grid-template-columns:1fr 1fr}
div{border:1px dashed #999;height:92mm;padding:5mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;text-align:center;break-inside:avoid}
svg{width:46mm;height:46mm}
b{font-size:20px}h2{margin:0;font-size:26px}p{margin:0}
</style></head><body>${cards.map((c) => `<div><b>${esc(shop)}</b>${qr(c.url)}<h2>${esc(c.title)}</h2>${says.map((s) => `<p dir="auto">${esc(s)}</p>`).join("")}</div>`).join("")}</body></html>`;
}
