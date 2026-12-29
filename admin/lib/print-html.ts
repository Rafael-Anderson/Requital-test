import { PRACTICE_PAPER, practising } from "./practice";

// Prints a page the server made, from a hidden frame. The frame is sandboxed
// without scripts, so whatever a customer typed into an address or a note can
// only ever be text on the paper.
export function printHtml(html: string, about: "sale" | "guide" = "sale"): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    frame.setAttribute("aria-hidden", "true");
    frame.title = "Print";
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;inset-block-end:0;inset-inline-end:0";
    frame.onload = () => {
      const page = frame.contentWindow;
      if (!page) {
        frame.remove();
        reject(new Error("No print window"));
        return;
      }
      // Some browsers return from print() before the dialog closes.
      page.addEventListener("afterprint", () => frame.remove());
      setTimeout(() => frame.remove(), 5 * 60_000);
      page.focus();
      page.print();
      resolve();
    };
    // Paper from practice mode must never pass for a real one.
    frame.srcdoc = about === "sale" && practising() ? html.replace("<body>", `<body><p style="margin:0 0 6px;border:2px solid #000;padding:4px;text-align:center;font-weight:700">${PRACTICE_PAPER}</p>`) : html;
    document.body.appendChild(frame);
  });
}
