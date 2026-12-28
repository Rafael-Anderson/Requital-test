// The paper receipt, 80 mm wide, printed by the browser. Black on white only, no pictures:
// a thermal printer has nothing else.
import { formatAmount, formatMoney } from "./money";
import { METHOD_LABEL, type PosSale } from "./pos-types";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const PAPER_CSS = `@page{size:80mm auto;margin:3mm}
*{box-sizing:border-box}
body{margin:0;width:74mm;color:#000;background:#fff;font:12px/1.4 ui-sans-serif,system-ui,Arial,sans-serif}
h1{margin:0;font-size:16px;text-align:center}
p{margin:0}
.c{text-align:center}.s{font-size:11px}.b{font-weight:700}
hr{border:0;border-top:1px dashed #000;margin:6px 0}
table{width:100%;border-collapse:collapse}
td{padding:1px 0;vertical-align:top}
td:last-child{text-align:end;white-space:nowrap;padding-inline-start:6px}
.big td{font-size:16px;font-weight:700;padding-top:3px}`;

export function receiptHtml(sale: PosSale): string {
  const money = (n: string | number) => esc(formatAmount(n, sale.currency));
  const row = (a: string, b: string, cls = "") => `<tr${cls ? ` class="${cls}"` : ""}><td>${a}</td><td>${b}</td></tr>`;
  const when = (at: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: sale.timezone }).format(new Date(at));
  const lines = sale.lines
    .map((l) => {
      const about = [l.variantLabel, l.note].filter(Boolean).map((t) => `<br><span class="s">${esc(t)}</span>`).join("");
      return row(`${l.quantity} x ${esc(l.name)}${about}${l.quantity > 1 ? `<br><span class="s">${money(l.unitPrice)} each</span>` : ""}`, money(Number(l.unitPrice) * l.quantity));
    })
    .join("");
  const taxes = sale.taxes.filter((t) => Number(t.rate) > 0);
  const paid = sale.payments
    .flatMap((p) => [row(esc(METHOD_LABEL[p.method] ?? p.method), money(p.amount)), ...(p.tendered !== null && Number(p.change) > 0 ? [row("Cash given", money(p.tendered)), row("Change", money(p.change!))] : [])])
    .join("");
  const back = sale.refunds.map((r) => row(`Refunded, ${esc(METHOD_LABEL[r.method] ?? r.method).toLowerCase()}<br><span class="s">${esc(when(r.at))}</span>`, `-${money(r.amount)}`)).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${esc(sale.number)}</title><style>${PAPER_CSS}</style></head><body>
<h1>${esc(sale.shop.name)}</h1>
<p class="c">${esc(sale.shop.outlet)}</p>
${sale.shop.phone ? `<p class="c">${esc(sale.shop.phone)}</p>` : ""}
${sale.shop.trn ? `<p class="c">TRN ${esc(sale.shop.trn)}</p>` : ""}
<hr>
<p class="b">Receipt ${esc(sale.number)}</p>
<p>${esc(when(sale.at))}${sale.staff ? `, served by ${esc(sale.staff)}` : ""}</p>
${sale.customer ? `<p>${esc(sale.customer.name)}</p>` : ""}
<hr>
<table>${lines}</table>
<hr>
<table>
${row("Items", money(sale.subtotal))}
${sale.discount && Number(sale.discount.amount) > 0 ? row(sale.discount.code ? `Discount, code ${esc(sale.discount.code)}` : "Discount", `-${money(sale.discount.amount)}`) : ""}
${sale.taxInclusive ? "" : taxes.map((t) => row(`Tax ${Number(t.rate)}% on ${money(t.taxable)}`, money(t.tax))).join("")}
${row("Total", esc(formatMoney(sale.total, sale.currency)), "big")}
${sale.taxInclusive ? taxes.map((t) => row(`<span class="s">Includes tax ${Number(t.rate)}% on ${money(t.taxable)}</span>`, `<span class="s">${money(t.tax)}</span>`)).join("") : ""}
</table>
<hr>
<table>${paid}${back}</table>
${sale.shop.footer ? `<hr><p class="c" style="white-space:pre-line">${esc(sale.shop.footer)}</p>` : ""}
</body></html>`;
}
