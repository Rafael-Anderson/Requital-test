// The paper receipt, 80 mm wide, printed by the browser. Black on white only, no pictures:
// a thermal printer has nothing else.
import { formatAmount, formatMoney } from "./money";
import { ticketAbout, ticketTitle } from "./kitchen";
import { courseName, METHOD_LABEL, type KitchenTicket, type PosDay, type PosMethodLine, type PosSale, type PosShiftReport } from "./pos-types";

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
      if (l.chosen) return row(`<span class="s">&nbsp;&nbsp;${l.quantity > 1 ? `${l.quantity} x ` : ""}${esc([l.name, l.variantLabel].filter(Boolean).join(", "))}</span>`, Number(l.unitPrice) > 0 ? money(Number(l.unitPrice) * l.quantity) : "");
      const about = [l.variantLabel, l.note].filter(Boolean).map((t) => `<br><span class="s">${esc(t)}</span>`).join("");
      return row(`${l.quantity} x ${esc(l.name)}${about}${l.quantity > 1 ? `<br><span class="s">${money(l.unitPrice)} each</span>` : ""}`, money(Number(l.unitPrice) * l.quantity));
    })
    .join("");
  const taxes = sale.taxes.filter((t) => Number(t.rate) > 0);
  const signed = (n: string) => (Number(n) < 0 ? `-${money(-Number(n))}` : money(n));
  const paid = sale.payments
    .flatMap((p) => [row(esc(METHOD_LABEL[p.method] ?? p.method), money(p.amount)), ...(p.rounding ? [row("Cash rounding", signed(p.rounding)), row("Cash to pay", money(Number(p.amount) + Number(p.rounding)))] : []), ...(p.tendered !== null && Number(p.change) > 0 ? [row("Cash given", money(p.tendered)), row("Change", money(p.change!))] : [])])
    .join("");
  const back = sale.refunds.map((r) => row(`Refunded, ${esc(METHOD_LABEL[r.method] ?? r.method).toLowerCase()}<br><span class="s">${esc(when(r.at))}</span>`, `-${money(r.amount)}`) + (r.rounding ? row("Cash rounding", signed(String(-Number(r.rounding)))) : "")).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${esc(sale.number)}</title><style>${PAPER_CSS}</style></head><body>
<h1>${esc(sale.shop.name)}</h1>
<p class="c">${esc(sale.shop.outlet)}</p>
${sale.shop.phone ? `<p class="c">${esc(sale.shop.phone)}</p>` : ""}
${sale.shop.trn ? `<p class="c">TRN ${esc(sale.shop.trn)}</p>` : ""}
<hr>
<p class="b">Receipt ${esc(sale.number)}</p>
<p>${esc(when(sale.at))}${sale.staff ? `, served by ${esc(sale.staff)}` : ""}</p>
${sale.table ? `<p>Table ${esc(sale.table)}${sale.guests ? `, ${sale.guests} ${sale.guests === 1 ? "guest" : "guests"}` : ""}</p>` : ""}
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
${sale.priceList && Number(sale.priceList.saved) > 0 ? `<p class="s">${esc(sale.priceList.name)} prices, you saved ${money(sale.priceList.saved)}</p>` : ""}
<hr>
<table>${paid}${back}</table>
${sale.shop.footer ? `<hr><p class="c" style="white-space:pre-line">${esc(sale.shop.footer)}</p>` : ""}
</body></html>`;
}

const pair = (a: string, b: string, cls = "") => `<tr${cls ? ` class="${cls}"` : ""}><td>${a}</td><td>${b}</td></tr>`;
const stamp = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(at));
const paper = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAPER_CSS}</style></head><body>${body}</body></html>`;

const methodRows = (lines: PosMethodLine[], money: (n: string) => string) =>
  lines
    .map((m) =>
      [
        pair(`<b>${esc(METHOD_LABEL[m.method] ?? m.method)}</b>`, ""),
        pair("Taken", money(m.taken)),
        Number(m.refunded) > 0 ? pair("Given back", `-${money(m.refunded)}`) : "",
        pair("Expected", money(m.expected)),
        m.counted === null ? "" : pair("Counted", money(m.counted)),
        m.difference === null ? "" : pair("Difference", money(m.difference)),
      ].join(""),
    )
    .join("");
const roundingRow = (n: string | undefined, money: (n: string) => string) => (Number(n ?? 0) === 0 ? "" : pair("Cash rounding, included above", money(n!)));
const totalRows = (r: Pick<PosShiftReport, "sales" | "discounts" | "tax" | "refunds">, money: (n: string) => string) =>
  [pair(`Sales, ${r.sales.count}`, money(r.sales.total)), pair("Discounts given", money(r.discounts)), pair("Tax in these sales", money(r.tax)), pair(`Refunds, ${r.refunds.count}`, money(r.refunds.total))].join("");

/** One till, from opening to closing. */
export function shiftHtml(r: PosShiftReport): string {
  const money = (n: string) => esc(formatAmount(n, r.currency));
  return paper(
    "Till report",
    `<h1>${esc(r.shop)}</h1><p class="c">${esc(r.outlet)}</p><hr>
<p class="b">Till report, ${esc(r.till)}</p>
<p>Opened ${esc(stamp(r.openedAt, r.timezone))}${r.openedBy ? `, ${esc(r.openedBy)}` : ""}</p>
<p>${r.closedAt ? `Closed ${esc(stamp(r.closedAt, r.timezone))}${r.closedBy ? `, ${esc(r.closedBy)}` : ""}` : "Still open"}</p>
<p>Amounts in ${esc(r.currency)}</p><hr>
<table>${pair("Opened with", money(r.openingCash))}${r.moves.map((m) => pair(`${m.direction === "in" ? "In" : "Out"}: ${esc(m.reason)}`, `${m.direction === "out" ? "-" : ""}${money(m.amount)}`)).join("")}</table><hr>
<table>${methodRows(r.methods, money)}${roundingRow(r.rounding, money)}</table><hr><table>${totalRows(r, money)}</table>
${r.note ? `<hr><p>${esc(r.note)}</p>` : ""}<hr><p>Signed:</p><br><br>`,
  );
}

/** Every till of one day at one branch. */
export function dayHtml(d: PosDay, shop: string, outlet: string): string {
  return paper(
    "Day report",
    `<h1>${esc(shop)}</h1><p class="c">${esc(outlet)}</p><hr><p class="b">Day report, ${esc(d.date)}</p>
${d.shifts.some((s) => !s.closedAt) ? "<p>A till is still open: this can change.</p>" : ""}
${d.sums
  .map((s) => {
    const money = (n: string) => esc(formatAmount(n, s.currency));
    return `<p>Amounts in ${esc(s.currency)}</p><hr><table>${methodRows(s.methods, money)}${roundingRow(s.rounding, money)}</table><hr>
<table>${pair("Tills opened with", money(s.openingCash))}${pair("Cash put in", money(s.cashIn))}${pair("Cash taken out", `-${money(s.cashOut)}`)}</table><hr><table>${totalRows(s, money)}</table>`;
  })
  .join("<hr>")}`,
  );
}

/** What a cook needs on paper: big, no prices. One ticket after the other, cut between them. */
export function kitchenHtml(tickets: KitchenTicket[], screen: string, now = new Date()): string {
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(now);
  const css = `.t{break-after:page}.t:last-child{break-after:auto}h1{font-size:24px;text-align:start}.i{font-size:17px;font-weight:700;margin-top:6px}.n{font-size:14px;font-weight:700;margin-inline-start:26px}.o{font-size:14px;margin-inline-start:26px}`;
  const line = (i: KitchenTicket["items"][number], under: boolean) =>
    `<p class="${under ? "o" : "i"}">${i.quantity > 0 ? `${under && i.quantity === 1 ? "" : `${i.quantity} x `}${esc([i.name, i.variantLabel].filter(Boolean).join(", "))}` : `TAKEN OFF: <s>${i.cancelled} x ${esc(i.name)}</s>`}</p>${i.quantity > 0 && i.cancelled > 0 && i.changed ? `<p class="n">${i.cancelled} taken off</p>` : ""}${i.note ? `<p class="n">${esc(i.note)}</p>` : ""}${i.with ? `<p class="o">with ${esc(i.with)}</p>` : ""}`;
  const body = tickets
    .map((t) => {
      const top = t.items.filter((i) => !t.items.some((x) => x.id === i.parent));
      const courses = [...new Set(top.map((i) => i.course))].sort((a, b) => (a ?? 0) - (b ?? 0));
      return `<div class="t"><p>${esc(screen)}, ${esc(time)}</p><h1>${esc(ticketTitle(t))}</h1><p>${esc(ticketAbout(t))}</p>${t.items.some((i) => i.changed) ? '<p class="b">CHANGE</p>' : ""}<hr>${courses
        .map((c) => `${c === null ? "" : `<p class="b">${esc(courseName(c))}</p>`}${top.filter((i) => i.course === c).map((i) => line(i, false) + t.items.filter((x) => x.parent === i.id).map((x) => line(x, true)).join("")).join("")}`)
        .join("<hr>")}${t.note ? `<hr><p class="b">${esc(t.note)}</p>` : ""}<br><br></div>`;
    })
    .join("");
  return paper("Kitchen ticket", body).replace("</style>", `${css}</style>`);
}
