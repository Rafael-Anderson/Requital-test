// One page per role: what the owner prints and hangs beside the till. The pictures are of the
// sample restaurant in practice mode (admin/public/guides). When a screen changes, change its
// words here and take its picture again.
export type GuideRole = "owner" | "cashier" | "waiter" | "kitchen";

export interface Guide {
  title: string;
  about: string;
  steps: { title: string; text: string; picture: string }[];
  trouble: { when: string; then: string }[];
}

export const GUIDE_ROLES: GuideRole[] = ["owner", "cashier", "waiter", "kitchen"];

export const GUIDES: Record<GuideRole, Guide> = {
  owner: {
    title: "Owner",
    about: "Set it up once. After that, look at one report a day.",
    steps: [
      { title: "Say how you sell", text: "Settings, Point of sale. Choose At a counter or At tables. For tables, press Draw your tables.", picture: "sell" },
      { title: "Practise first", text: "Press Set up practice mode and choose a sample. Nothing in it counts. Clear practice empties it.", picture: "setup" },
      { title: "Give everyone their own login", text: "Settings, Team, Add a person. Cashiers, waiters and the kitchen see only their own work.", picture: "team" },
      { title: "Set the limits", text: "Decide the biggest discount a cashier may give, and whether they may give money back.", picture: "limits" },
      { title: "Open and close each day", text: "Whoever opens the till counts the cash first. At the end, press Count and close.", picture: "shift" },
      { title: "Read the day report", text: "Sales, cash that should be there and any difference, for each branch and day.", picture: "day" },
    ],
    trouble: [
      { when: "Money back", then: "Finished sales, choose the sale, then the refund. Say if the items go back into stock." },
      { when: "Who did that?", then: "Activity log. Discounts, refunds, cash in and out and cleared bills are all there." },
      { when: "Kitchen screen", then: "Settings, Point of sale. Add a screen and choose what it makes. Without one, nothing is sent." },
    ],
  },
  cashier: {
    title: "Cashier",
    about: "Open the till, sell, take the money, count at the end.",
    steps: [
      { title: "Open the till", text: "Count the cash in the drawer, type the amount and press Open the till.", picture: "open" },
      { title: "Fill the bill", text: "Tap a product or scan its barcode. Tap a line on the bill to change how many or add a note.", picture: "order" },
      { title: "Take the payment", text: "Press Pay and choose how. For cash, type what you were given and the change is shown.", picture: "pay" },
      { title: "Give the change", text: "Take the money before you press Cash received. Print the receipt if they want it.", picture: "done" },
      { title: "Cash in and out", text: "Money you add or take from the drawer: The till, then Put cash in or Take cash out.", picture: "shift" },
      { title: "Count and close", text: "Type how many of each note and coin you have. Then you see if the drawer is right.", picture: "count" },
    ],
    trouble: [
      { when: "No internet", then: "Go on filling bills. They are kept and sent later. Payments wait until it is back." },
      { when: "No answer after paying", then: "Do not take the money again. Press Check again: a payment counts only once." },
      { when: "Customer steps away", then: "Press Hold. You find the bill again at the top, under Bills on hold." },
    ],
  },
  waiter: {
    title: "Waiter",
    about: "Your screen is the room. White is free, filled has ordered.",
    steps: [
      { title: "Choose a table", text: "Tap it. If guests already sit there, their bill opens.", picture: "floor" },
      { title: "Say how many people", text: "Tap the number and press Open the table.", picture: "seat" },
      { title: "Take the order", text: "Choose the course, then tap the dishes. A note is for allergies and wishes.", picture: "order" },
      { title: "Send to the kitchen", text: "Press Send to the kitchen. Starters begin at once. Later, call the mains from the bill.", picture: "kitchen" },
      { title: "Bring what is ready", text: "It rings. Tap the bell at the top, carry it out and press Brought to the table.", picture: "ready" },
      { title: "Move, join or split", text: "Open the table and tap its name on the bill. Everything they ordered moves with it.", picture: "table" },
    ],
    trouble: [
      { when: "Not sent yet", then: "Yellow words on the bill mean the kitchen does not know about it. Press Send." },
      { when: "Wrong dish", then: "Tap it on the bill and take it off. The kitchen sees that it is taken off." },
      { when: "The bill", then: "The cashier takes the money at the till. You can too, if the owner allows it." },
    ],
  },
  kitchen: {
    title: "Kitchen",
    about: "Every order comes in by itself. Tell the waiters when it is ready.",
    steps: [
      { title: "Choose your screen", text: "Tap Kitchen or Bar at the top to see only your part. Turn the sound on.", picture: "screens" },
      { title: "Watch the time", text: "The minutes count from the order. Yellow is late, red is very late.", picture: "changed" },
      { title: "Cook what is black", text: "Grey dishes under Mains, not yet have to wait. The waiter calls them.", picture: "kitchen" },
      { title: "Tick what is ready", text: "Tap a dish when it is ready, or All ready for the whole order. The waiter is told.", picture: "item" },
      { title: "Look at changes", text: "Changed means a dish was taken off or added. Read it, then press Seen.", picture: "changed" },
      { title: "Bring one back", text: "Marked by mistake? Tap the clock at the top, then Bring back.", picture: "finished" },
    ],
    trouble: [
      { when: "No sound", then: "Tap the screen once after you open it. A tablet stays silent until somebody touches it." },
      { when: "No internet", then: "New orders do not arrive. Ask the waiters. What you tick is kept and sent later." },
      { when: "Paper tickets", then: "Tap the printer on an order. Under This screen you can print every new one by itself." },
    ],
  },
};

/** One A4 page. */
export function guideHtml(role: GuideRole, from: string): string {
  const g = GUIDES[role];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${g.title} guide</title><style>
@page{size:A4;margin:9mm 10mm}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;color:#0A1618;background:#fff;font:11.5px/1.4 ui-sans-serif,system-ui,"Segoe UI",Roboto,Arial,sans-serif}
header{display:flex;align-items:baseline;gap:5mm;border-bottom:.8mm solid #008080;padding-bottom:2.5mm;margin-bottom:4mm}
h1{margin:0;font-size:30px;line-height:1;letter-spacing:-.02em}
header p{margin:0;font-size:14px}
ol{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:4mm 6mm}
li{break-inside:avoid}
img{display:block;width:100%;aspect-ratio:1.72;object-fit:cover;border:1px solid #C9D3D3;border-radius:2.5mm}
h2{margin:1.8mm 0 .4mm;font-size:15px;line-height:1.25;display:flex;gap:2mm;align-items:center}
h2 b{flex:none;width:6mm;height:6mm;border-radius:50%;background:#008080;color:#fff;font-size:12px;display:grid;place-items:center}
li p{margin:0;padding-inline-start:8mm}
dl{margin:4.5mm 0 0;padding:3mm 4mm;background:#E6F2F2;border-radius:2.5mm;display:grid;grid-template-columns:38mm 1fr;gap:1mm 3mm}
dt{font-weight:700}dd{margin:0}
</style></head><body><header><h1>${g.title}</h1><p>${g.about}</p></header><ol>${g.steps
    .map((s, i) => `<li><img src="${from}/guides/${s.picture}.webp" alt=""><h2><b>${i + 1}</b>${s.title}</h2><p>${s.text}</p></li>`)
    .join("")}</ol><dl>${g.trouble.map((t) => `<dt>${t.when}</dt><dd>${t.then}</dd>`).join("")}</dl></body></html>`;
}
