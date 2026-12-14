// The product UI shown on the landing page, drawn in HTML so it stays sharp at
// any pixel density and weighs a few kilobytes. Every shop, order, product and
// person here is demo data invented for the page. Each visual is one labelled
// image (role="img"), so a screen reader hears one sentence, not 60 chips.
import { DIRHAM_SYMBOL_PATH, DIRHAM_SYMBOL_VIEWBOX_WIDTH } from "@/lib/dirham-symbol";
import type { Step } from "./copy.en";

/** One definition of the Dirham symbol and the product drawings for the whole page. */
export function AedDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <defs>
        <symbol id="lp-aed" viewBox={`0 0 ${DIRHAM_SYMBOL_VIEWBOX_WIDTH} 1000`}>
          <path fillRule="evenodd" d={DIRHAM_SYMBOL_PATH} />
        </symbol>
        {/* Demo product drawings for the storefront mock (no stock photographs). */}
        <symbol id="lp-p-roses" viewBox="0 0 160 160">
          <path d="M52 92 80 150 108 92Z" fill="#c9a47c" />
          <path d="M80 150 52 92h10l18 50Z" fill="#b38d65" />
          <ellipse cx="56" cy="86" rx="14" ry="7" fill="#3f7a58" transform="rotate(-35 56 86)" />
          <ellipse cx="105" cy="86" rx="14" ry="7" fill="#3f7a58" transform="rotate(35 105 86)" />
          <g fill="#c23a50">
            <circle cx="66" cy="68" r="15" /><circle cx="94" cy="68" r="15" /><circle cx="80" cy="52" r="15" /><circle cx="80" cy="80" r="14" />
          </g>
          <g fill="none" stroke="#8f2438" strokeWidth="2.2" strokeLinecap="round">
            <path d="M61 68a5 5 0 1 0 6-5M89 68a5 5 0 1 0 6-5M75 52a5 5 0 1 0 6-5M76 80a4 4 0 1 0 5-4" />
          </g>
        </symbol>
        <symbol id="lp-p-cake" viewBox="0 0 160 160">
          <ellipse cx="80" cy="130" rx="54" ry="9" fill="#d9d2c6" />
          <rect x="38" y="86" width="84" height="42" rx="8" fill="#f0e0c9" />
          <rect x="50" y="58" width="60" height="32" rx="7" fill="#f6ead8" />
          <path d="M38 98c8 0 8 8 16 8s8-8 16-8 8 8 16 8 8-8 16-8 8 8 20 8V94H38Z" fill="#e8a6b4" />
          <path d="M50 68c6 0 6 6 12 6s6-6 12-6 6 6 12 6 6-6 12-6 6 6 12 6V64H50Z" fill="#e8a6b4" />
          <rect x="77" y="36" width="6" height="22" rx="2" fill="#8fc6c1" />
          <path d="M80 22c5 6 5 10 0 13-5-3-5-7 0-13Z" fill="#f2b33d" />
        </symbol>
        <symbol id="lp-p-gift" viewBox="0 0 160 160">
          <rect x="36" y="64" width="88" height="70" rx="6" fill="#2f6f6a" />
          <rect x="30" y="50" width="100" height="20" rx="5" fill="#3b8580" />
          <rect x="72" y="50" width="16" height="84" fill="#f2d7a6" />
          <path d="M80 50c-10-18-34-18-30-4 3 9 22 6 30 4Zm0 0c10-18 34-18 30-4-3 9-22 6-30 4Z" fill="#f2d7a6" />
        </symbol>
        <symbol id="lp-p-oud" viewBox="0 0 160 160">
          <rect x="70" y="26" width="20" height="14" rx="3" fill="#b88a3a" />
          <rect x="66" y="38" width="28" height="12" rx="3" fill="#d6ad5c" />
          <rect x="44" y="50" width="72" height="88" rx="16" fill="#8a4b2a" />
          <rect x="44" y="50" width="72" height="88" rx="16" fill="url(#lp-glass)" />
          <rect x="58" y="80" width="44" height="26" rx="4" fill="#f4ead8" />
          <linearGradient id="lp-glass" x1="0" x2="1"><stop offset="0" stopColor="#fff" stopOpacity=".28" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /></linearGradient>
        </symbol>
      </defs>
    </svg>
  );
}

export function Aed({ amount }: { amount: string }) {
  return (
    <span className="lp-amt">
      <svg className="lp-aed" aria-hidden="true">
        <use href="#lp-aed" />
      </svg>
      {amount}
    </span>
  );
}

function Mark() {
  return (
    <svg className="lp-win-mark" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="#008080" />
      <path d="M8 6.5h5.2c2.6 0 4.1 1.3 4.1 3.4 0 1.9-1.2 3.1-3.3 3.4l3.5 4.7h-2.8l-3.2-4.5H10.3v4.5H8Z" fill="#fff" />
    </svg>
  );
}

function WinBar({ title, crumb, right }: { title: string; crumb?: string; right?: string }) {
  return (
    <div className="lp-win-bar">
      <Mark />
      <span className="lp-win-shop">{title}</span>
      {crumb ? <span className="lp-win-branch">{crumb}</span> : null}
      {right ? <span className="lp-win-search">{right}</span> : null}
    </div>
  );
}

type CardProps = {
  no: string;
  src: "Website" | "Custom order";
  item: string;
  amount: string;
  chip: React.ReactNode;
  meta: React.ReactNode;
  done?: boolean;
  className?: string;
};
export function OrderCard({ no, src, item, amount, chip, meta, done, className }: CardProps) {
  return (
    <div className={`lp-card${done ? " lp-card-done" : ""}${className ? ` ${className}` : ""}`}>
      <div className="lp-card-top">
        <span className="lp-no">{no}</span>
        <span className={`lp-src${src === "Custom order" ? " lp-src-custom" : ""}`}>{src}</span>
      </div>
      <div className="lp-item">{item}</div>
      <div className="lp-card-foot">
        <Aed amount={amount} />
        {chip}
      </div>
      <div className="lp-meta">{meta}</div>
    </div>
  );
}

const chip = (text: string, tone?: "paid" | "wait" | "go", className?: string) => (
  <span className={`lp-chip${tone ? ` lp-chip-${tone}` : ""}${className ? ` ${className}` : ""}`}>{text}</span>
);

const COLUMNS = ["New", "Preparing", "Out for delivery", "Delivered"] as const;

/** The hero: the whole order board, every card whole. A horizontal snap row on a phone. */
export function OrderBoard({ label }: { label: string }) {
  return (
    <div className="lp-window lp-hero-window">
      <WinBar title="Demo Flowers" crumb="Main branch" right="Search orders" />
      <div className="lp-board-scroll" role="region" aria-label={label} tabIndex={0}>
        <div className="lp-board" aria-hidden="true">
          <div className="lp-col">
            <div className="lp-col-h"><span>New</span><b>2</b></div>
            <OrderCard no="#1049" src="Website" item="24 white roses, gift box" amount="420.00" chip={chip("Paid, card", "paid")} meta="Today, 4 to 6 PM" />
            <OrderCard
              no="#1048"
              src="Custom order"
              item="Birthday cake, 1.5 kg"
              amount="260.00"
              chip={
                <span className="lp-swap">
                  {chip("Pay link sent", "wait", "lp-roll-out")}
                  {chip("Paid, card", "paid", "lp-roll-in")}
                </span>
              }
              meta="Tomorrow, 10 AM to 12 PM"
            />
          </div>
          <div className="lp-col">
            <div className="lp-col-h"><span>Preparing</span><b>2</b></div>
            <OrderCard no="#1046" src="Website" item="Oud gift set" amount="395.00" chip={chip("Pickup")} meta="Jumeirah branch, 6 PM" />
            <OrderCard no="#1045" src="Website" item="12 red roses, vase" amount="185.00" chip={chip("Cash on delivery")} meta="Today, 2 to 4 PM" />
          </div>
          <div className="lp-col">
            <div className="lp-col-h"><span>Out for delivery</span><b>2</b></div>
            <OrderCard no="#1043" src="Website" item="Chocolate tray, 40 pieces" amount="310.00" chip={chip("Paid, Tabby", "paid")} meta="Slider rider, picked up" />
            <OrderCard no="#1042" src="Website" item="Mixed bouquet, large" amount="240.00" chip={chip("Cash on delivery")} meta="Driver: Omar, stop 2 of 5" />
          </div>
          <div className="lp-col">
            <div className="lp-col-h"><span>Delivered</span><b>14</b></div>
            <OrderCard done no="#1040" src="Website" item="Sunflowers, 10 stems" amount="150.00" chip={chip("Cash collected", "paid")} meta="Photo proof saved" />
            <OrderCard done no="#1039" src="Custom order" item="Corporate hamper x 6" amount="1,890.00" chip={chip("Paid, card", "paid")} meta="VAT invoice sent" />
          </div>
        </div>
      </div>
    </div>
  );
}

const followChip = (i: number, text: string) => chip(text, i === 0 ? "paid" : i === 3 ? "paid" : "go");

/** Follow an order: a small card per step, shown in the stepped list (phone, reduced motion). */
export function StepCard({ step, i }: { step: Step; i: number }) {
  return (
    <OrderCard no="#1047" src="Custom order" item="12 red roses, kraft wrap" amount="185.00" chip={followChip(i, step.chip)} meta={step.meta} done={i === 3} />
  );
}

/** The busy board around #1047: real demo orders, drawn quieter (greyed, not faded). */
const FOLLOW_OTHERS: Array<Array<[string, CardProps["src"], string, string, string, ("paid" | "wait" | undefined), string]>> = [
  [
    ["#1050", "Website", "Peonies, 15 stems", "290.00", "Pay link sent", "wait", "Tomorrow, 10 AM to 12 PM"],
    ["#1049", "Website", "24 white roses, gift box", "420.00", "Paid, card", "paid", "Today, 4 to 6 PM"],
  ],
  [
    ["#1046", "Website", "Oud gift set", "395.00", "Pickup", undefined, "Jumeirah branch, 6 PM"],
    ["#1045", "Website", "12 red roses, vase", "185.00", "Cash on delivery", undefined, "Today, 2 to 4 PM"],
  ],
  [
    ["#1043", "Website", "Chocolate tray, 40 pieces", "310.00", "Paid, Tabby", "paid", "Slider rider, picked up"],
    ["#1042", "Website", "Mixed bouquet, large", "240.00", "Cash on delivery", undefined, "Driver: Omar, stop 2 of 5"],
  ],
  [
    ["#1040", "Website", "Sunflowers, 10 stems", "150.00", "Cash collected", "paid", "Photo proof saved"],
    ["#1039", "Custom order", "Corporate hamper x 6", "1,890.00", "Paid, card", "paid", "VAT invoice sent"],
  ],
];

/** #1047 itself: its chip and line under the price change with the stage. */
function HotCard({ steps }: { steps: Step[] }) {
  return (
    <div className="lp-card lp-card-hot">
      <div className="lp-card-top">
        <span className="lp-no">#1047</span>
        <span className="lp-src lp-src-custom">Custom order</span>
      </div>
      <div className="lp-item">12 red roses, kraft wrap</div>
      <div className="lp-card-foot">
        <Aed amount="185.00" />
        <span className="lp-stack">
          {steps.map((s, i) => (
            <span key={s.status} className={`lp-st lp-st-${i}`}>{followChip(i, s.chip)}</span>
          ))}
        </span>
      </div>
      <div className="lp-meta lp-stack">
        {steps.map((s, i) => (
          <span key={s.status} className={`lp-st lp-st-${i}`}>{s.meta}</span>
        ))}
      </div>
    </div>
  );
}

/** Follow an order: the pinned board. Decorative; the steps list beside it carries the words. */
export function FollowBoard({ label, steps }: { label: string; steps: Step[] }) {
  return (
    <div className="lp-window lp-follow-window" role="img" aria-label={label}>
      <WinBar title="Demo Flowers" crumb="Main branch" right="Search orders" />
      <div className="lp-fboard" aria-hidden="true">
        {COLUMNS.map((c, i) => (
          <div key={c} className={`lp-fcol lp-fcol-${i}`}>
            <div className="lp-col-h"><span>{c}</span><b>{FOLLOW_OTHERS[i].length + 1}</b></div>
            <div className="lp-slot-drop">
              <HotCard steps={steps} />
            </div>
            {FOLLOW_OTHERS[i].map(([no, src, item, amount, text, tone, meta]) => (
              <OrderCard key={no} className="lp-card-dim" no={no} src={src} item={item} amount={amount} chip={chip(text, tone)} meta={meta} />
            ))}
          </div>
        ))}
        <div className="lp-mover">
          <HotCard steps={steps} />
        </div>
      </div>
    </div>
  );
}

/** Follow an order on a phone: a small four-row board, #1047 sliding down it as the section
 *  scrolls past. Without scroll-driven animation (or with reduced motion) every row shows the
 *  card as it is at that stage, so nothing has to move for the board to make sense. */
export function FollowLane({ label, steps }: { label: string; steps: Step[] }) {
  return (
    <div className="lp-lane" role="img" aria-label={label}>
      {steps.map((s, i) => (
        <div key={s.status} className={`lp-lane-row lp-lane-row-${i}`} aria-hidden="true">
          <span className="lp-lane-k">
            <span className="lp-lane-n">{i + 1}</span>
            {s.status}
          </span>
          <span className="lp-lane-slot">
            <span className="lp-mini">
              <span className="lp-no">#1047</span>
              {followChip(i, s.chip)}
            </span>
          </span>
        </div>
      ))}
      <div className="lp-lane-mover" aria-hidden="true">
        <span className="lp-mini lp-mini-hot">
          <span className="lp-no">#1047</span>
          <span className="lp-stack">
            {steps.map((s, i) => (
              <span key={s.status} className={`lp-st lp-st-${i}`}>{followChip(i, s.chip)}</span>
            ))}
          </span>
        </span>
      </div>
    </div>
  );
}

/* ---------- bento visuals ---------- */

export function ZonesMap({ label }: { label: string }) {
  return (
    <div className="lp-viz lp-zones" data-ui role="img" aria-label={label}>
      <svg className="lp-map" viewBox="0 0 420 220" aria-hidden="true">
        <defs>
          <pattern id="lp-mapdots" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.2" fill="#cfdcda" /></pattern>
        </defs>
        <rect width="420" height="220" fill="url(#lp-mapdots)" />
        <path d="M0 150C60 140 90 120 140 120s90 30 150 6 90-60 130-70v164H0Z" fill="#dcecf0" />
        <path d="M0 150C60 140 90 120 140 120s90 30 150 6 90-60 130-70" fill="none" stroke="#9cc6cf" strokeWidth="2" />
        <g className="lp-zone lp-zone-1"><circle cx="96" cy="96" r="54" /><circle className="lp-ring" cx="96" cy="96" r="54" /></g>
        <g className="lp-zone lp-zone-2"><circle cx="206" cy="78" r="46" /><circle className="lp-ring" cx="206" cy="78" r="46" /></g>
        <g className="lp-zone lp-zone-3"><circle cx="330" cy="58" r="40" /><circle className="lp-ring" cx="330" cy="58" r="40" /></g>
        <g className="lp-pin">
          <path d="M206 82c-9-11-14-18-14-25a14 14 0 0 1 28 0c0 7-5 14-14 25Z" fill="#008080" />
          <circle cx="206" cy="57" r="5" fill="#fff" />
        </g>
      </svg>
      <div className="lp-fees" aria-hidden="true">
        {[
          ["Dubai Marina", "25.00"],
          ["Jumeirah", "20.00", "on"],
          ["Sharjah", "35.00"],
        ].map(([zone, fee, on]) => (
          <div key={zone} className={`lp-fee${on ? " lp-fee-on" : ""}`}><span>{zone}</span><Aed amount={fee} /></div>
        ))}
      </div>
    </div>
  );
}

export function SlotsMini({ label }: { label: string }) {
  return (
    <div className="lp-viz" data-ui role="img" aria-label={label}>
      <div className="lp-slots" aria-hidden="true">
        <span className="lp-slot lp-slot-off">Today, 12 to 2 PM</span>
        <span className="lp-slot lp-slot-on">
          Today, 4 to 6 PM
          <svg className="lp-check" viewBox="0 0 16 16"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>
        </span>
        <span className="lp-slot">Today, 6 to 8 PM</span>
        <span className="lp-slot">Tomorrow, 10 AM to 12 PM</span>
      </div>
    </div>
  );
}

export function SliderMini({ label }: { label: string }) {
  return (
    <div className="lp-viz" data-ui role="img" aria-label={label}>
      <div className="lp-track" aria-hidden="true">
        <div className="lp-track-bar"><span className="lp-track-fill" /></div>
        <ol className="lp-track-steps">
          <li>Rider assigned</li>
          <li>Picked up</li>
          <li>At drop-off</li>
          <li>Delivered</li>
        </ol>
      </div>
    </div>
  );
}

export function RunMini({ label }: { label: string }) {
  return (
    <div className="lp-viz" data-ui role="img" aria-label={label}>
      <ol className="lp-run" aria-hidden="true">
        <li className="lp-run-done"><span>Al Wasl</span>{chip("Photo saved", "paid")}</li>
        <li>
          <span>Al Safa</span>
          <span className="lp-swap">
            <span className="lp-roll-out"><Aed amount="185.00" /></span>
            <span className="lp-roll-in">{chip("Cash collected", "paid")}</span>
          </span>
        </li>
        <li className="lp-run-next"><span>Umm Suqeim</span>{chip("Next")}</li>
      </ol>
    </div>
  );
}

export function ScanToStock({ label }: { label: string }) {
  return (
    <div className="lp-viz lp-scan" data-ui role="img" aria-label={label}>
      <div className="lp-paper" aria-hidden="true">
        <span className="lp-paper-h">Demo Wholesale Flowers</span>
        <span className="lp-paper-l" />
        <span className="lp-paper-l lp-short" />
        <span className="lp-paper-l" />
        <span className="lp-paper-l lp-short" />
        <span className="lp-paper-l" />
        <span className="lp-scanline" />
      </div>
      <div className="lp-rows" aria-hidden="true">
        <div className="lp-row lp-row-h"><span>Item</span><span>Qty</span><span>Unit cost</span></div>
        <div className="lp-row lp-row-1"><span>Red roses, stem</span><span>200</span><Aed amount="1.10" /></div>
        <div className="lp-row lp-row-2"><span>Kraft wrap, sheet</span><span>100</span><Aed amount="0.60" /></div>
        <div className="lp-row lp-row-3"><span>Satin ribbon, metre</span><span>50</span><Aed amount="0.35" /></div>
        <span className="lp-fake-btn">Add 3 lines to stock</span>
      </div>
    </div>
  );
}

export function VatInvoice({ label }: { label: string }) {
  return (
    <div className="lp-viz lp-vat" data-ui role="img" aria-label={label}>
      <div aria-hidden="true">
        <div className="lp-vat-h"><b>Tax invoice</b><span>INV-0214</span></div>
        <div className="lp-lines">
          <div className="lp-line lp-line-h"><span>Item</span><span>VAT</span><span>Amount</span></div>
          <div className="lp-line"><span>Mixed bouquet, large</span><span>5%</span><Aed amount="228.57" /></div>
          <div className="lp-line"><span>Greeting card</span><span>5%</span><Aed amount="9.52" /></div>
          <div className="lp-line"><span>Delivery, Dubai</span><span>5%</span><Aed amount="23.81" /></div>
        </div>
        <div className="lp-taxsum">
          <div className="lp-line"><span>VAT 5%</span><Aed amount="13.10" /></div>
          <div className="lp-line lp-line-total"><span>Total</span><Aed amount="275.00" /></div>
        </div>
      </div>
    </div>
  );
}

/* ---------- storefront mock ---------- */

const PRODUCTS: Array<[string, string, string, string]> = [
  ["lp-p-roses", "12 red roses", "185.00", "#f8e3e6"],
  ["lp-p-cake", "Birthday cake", "220.00", "#f7eee2"],
  ["lp-p-gift", "Gift box", "150.00", "#e3f1ef"],
];

function Art({ id, bg }: { id: string; bg: string }) {
  return (
    <span className="lp-art" style={{ background: bg }}>
      <svg viewBox="0 0 160 160"><use href={`#${id}`} /></svg>
    </span>
  );
}

export function StoreMock({ label }: { label: string }) {
  return (
    <div className="lp-devices" data-ui role="img" aria-label={label}>
      <div className="lp-laptop" aria-hidden="true">
        <div className="lp-browser-bar"><i /><i /><i /><span className="lp-browser-url">demoflowers.ae</span></div>
        <div className="lp-shop">
          <div className="lp-shop-nav">
            <b>Demo Flowers</b>
            <span>Bouquets</span><span>Cakes</span><span>Gifts</span>
            <span className="lp-shop-cart">Cart 2</span>
          </div>
          <div className="lp-shop-hero">
            <div>
              <b>Roses for every occasion</b>
              <span>Delivery slots across Dubai</span>
              <span className="lp-shop-btn">Shop bouquets</span>
            </div>
            <Art id="lp-p-roses" bg="#f3d9dd" />
          </div>
          <div className="lp-shop-grid">
            {PRODUCTS.map(([id, name, price, bg]) => (
              <div key={id} className="lp-shop-card">
                <Art id={id} bg={bg} />
                <span>{name}</span>
                <Aed amount={price} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="lp-phone" aria-hidden="true">
        <div className="lp-phone-in">
          <div className="lp-phone-top"><b>Demo Flowers</b><span>Cart 2</span></div>
          <Art id="lp-p-roses" bg="#f8e3e6" />
          <div className="lp-pdp">
            <b>12 red roses, kraft wrap</b>
            <Aed amount="185.00" />
            <span className="lp-pdp-tabby">or 4 payments with Tabby</span>
            <span className="lp-pdp-label">Delivery slot</span>
            <span className="lp-slot lp-slot-on">Today, 4 to 6 PM</span>
            <span className="lp-shop-btn lp-shop-btn-full">Add to cart</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- icons (security) ---------- */

const ICONS: Record<string, React.ReactNode> = {
  key: <path d="M14.5 9.5a4 4 0 1 1-3.4-3.95A4 4 0 0 1 14.5 9.5Zm-1.2 2.8L20 19m-2.5-2.5L19 15m-3.5-.5 1.5-1.5" />,
  shield: <path d="M12 3 5 6v5c0 4.4 3 8.2 7 9.5 4-1.3 7-5.1 7-9.5V6Zm-3 9 2 2 4-4.5" />,
  eye: <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />,
  db: <path d="M4.5 6c0-1.7 3.4-3 7.5-3s7.5 1.3 7.5 3-3.4 3-7.5 3-7.5-1.3-7.5-3Zm0 0v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6m-15 6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />,
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="lp-icon" viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
