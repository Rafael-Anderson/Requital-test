// The product UI shown on the landing page, drawn in HTML so it stays sharp at
// any pixel density and weighs a few kilobytes. Every shop, order, product and
// person here is demo data invented for the page. Each visual is one labelled
// image (role="img"), so a screen reader hears one sentence, not 60 chips.
import { DIRHAM_SYMBOL_PATH, DIRHAM_SYMBOL_VIEWBOX_WIDTH } from "@/lib/dirham-symbol";

/** One definition of the Dirham symbol for the whole page; every amount <use>s it. */
export function AedDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <defs>
        <symbol id="lp-aed" viewBox={`0 0 ${DIRHAM_SYMBOL_VIEWBOX_WIDTH} 1000`}>
          <path fillRule="evenodd" d={DIRHAM_SYMBOL_PATH} />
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
function OrderCard({ no, src, item, amount, chip, meta, done, className }: CardProps) {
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

const chip = (text: string, tone?: "paid" | "wait", className?: string) => (
  <span className={`lp-chip${tone ? ` lp-chip-${tone}` : ""}${className ? ` ${className}` : ""}`}>{text}</span>
);

/** The hero: the order board. Plays one short sequence on load (landing.css). */
export function OrderBoard({ label }: { label: string }) {
  return (
    <div className="lp-window" data-ui role="img" aria-label={label}>
      <WinBar title="Demo Flowers" crumb="Main branch" right="Search orders" />
      <div className="lp-board" aria-hidden="true">
        <div className="lp-col">
          <div className="lp-col-h"><span>New</span><b>3</b></div>
          <OrderCard className="lp-anim-new" no="#1048" src="Website" item="24 white roses, gift box" amount="420.00" chip={chip("Paid, card", "paid")} meta="Today, 4 to 6 PM" />
          <OrderCard
            no="#1047"
            src="Custom order"
            item="Birthday cake, 1.5 kg"
            amount="260.00"
            chip={
              <span className="lp-swap">
                {chip("Pay link sent", "wait", "lp-anim-out")}
                {chip("Paid, Tabby", "paid", "lp-anim-in")}
              </span>
            }
            meta="Tomorrow, 10 AM to 12 PM"
          />
        </div>
        <div className="lp-col">
          <div className="lp-col-h"><span>Preparing</span><b>2</b></div>
          <OrderCard no="#1044" src="Website" item="Oud gift set" amount="395.00" chip={chip("Pickup")} meta="Jumeirah branch, 6 PM" />
          <OrderCard no="#1043" src="Website" item="12 red roses, vase" amount="185.00" chip={chip("Cash on delivery")} meta="Today, 2 to 4 PM" />
        </div>
        <div className="lp-col lp-col-hide-sm">
          <div className="lp-col-h"><span>Out for delivery</span><b>2</b></div>
          <OrderCard
            no="#1041"
            src="Website"
            item="Chocolate tray, 40 pieces"
            amount="310.00"
            chip={chip("Paid, Nomod", "paid")}
            meta={
              <span className="lp-swap">
                <span className="lp-anim-out2">Slider rider, picked up</span>
                <span className="lp-anim-in2">Slider rider, at drop-off</span>
              </span>
            }
          />
          <OrderCard no="#1039" src="Website" item="Mixed bouquet, large" amount="240.00" chip={chip("Cash on delivery")} meta="Driver: Omar, stop 2 of 5" />
        </div>
        <div className="lp-col lp-col-hide-md">
          <div className="lp-col-h"><span>Delivered</span><b>14</b></div>
          <OrderCard done no="#1037" src="Website" item="Sunflowers, 10 stems" amount="150.00" chip={chip("Cash collected", "paid")} meta="Photo proof saved" />
          <OrderCard done no="#1036" src="Custom order" item="Corporate hamper x 6" amount="1,890.00" chip={chip("Paid, Stripe", "paid")} meta="VAT invoice sent" />
        </div>
      </div>
    </div>
  );
}

/** Orders section: a custom order with its pay link. */
export function CustomOrder({ label }: { label: string }) {
  return (
    <div className="lp-window lp-panel" data-ui role="img" aria-label={label}>
      <WinBar title="Custom order" crumb="#1047" />
      <div className="lp-pad" aria-hidden="true">
        <div className="lp-kv"><span>Customer</span><b>Noura, 050 *** 2210</b></div>
        <div className="lp-kv"><span>Receiver</span><b>Sara, gift message added</b></div>
        <div className="lp-kv"><span>Delivery</span><b>Tomorrow, 10 AM to 12 PM, Al Barsha</b></div>
        <div className="lp-lines">
          <div className="lp-line"><span>Birthday cake, 1.5 kg</span><Aed amount="220.00" /></div>
          <div className="lp-line"><span>Candles and card</span><Aed amount="15.00" /></div>
          <div className="lp-line"><span>Delivery, Dubai</span><Aed amount="25.00" /></div>
          <div className="lp-line lp-line-total"><span>Total, VAT included</span><Aed amount="260.00" /></div>
        </div>
        <div className="lp-paylink">
          <span className="lp-paylink-url">requital.io/pay/7f3a…</span>
          <span className="lp-swap">
            {chip("Link sent by WhatsApp", "wait", "lp-anim-out")}
            {chip("Paid with Tabby", "paid", "lp-anim-in")}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Delivery section card visuals. */
export function ZonesMini({ label }: { label: string }) {
  return (
    <div className="lp-mini" data-ui role="img" aria-label={label}>
      <div aria-hidden="true">
      {[
        ["Dubai Marina", "25.00"],
        ["Jumeirah", "20.00"],
        ["Sharjah", "35.00"],
      ].map(([zone, fee]) => (
        <div key={zone} className="lp-line"><span>{zone}</span><Aed amount={fee} /></div>
      ))}
      </div>
    </div>
  );
}
export function SlotsMini({ label }: { label: string }) {
  return (
    <div className="lp-mini" data-ui role="img" aria-label={label}>
      <div className="lp-slots" aria-hidden="true">
      <span className="lp-slot lp-slot-off">Today, 12 to 2 PM</span>
      <span className="lp-slot lp-slot-on">Today, 4 to 6 PM</span>
      <span className="lp-slot">Today, 6 to 8 PM</span>
      <span className="lp-slot">Tomorrow, 10 AM to 12 PM</span>
      </div>
    </div>
  );
}
export function RunMini({ label }: { label: string }) {
  return (
    <div className="lp-mini" data-ui role="img" aria-label={label}>
      <div aria-hidden="true">
      <div className="lp-line"><span>1. Al Wasl, delivered</span>{chip("Photo", "paid")}</div>
      <div className="lp-line"><span>2. Al Safa, cash</span><Aed amount="185.00" /></div>
      <div className="lp-line lp-line-dim"><span>3. Umm Suqeim</span>{chip("Next")}</div>
      </div>
    </div>
  );
}
export function SliderMini({ label }: { label: string }) {
  return (
    <div className="lp-mini" data-ui role="img" aria-label={label}>
      <div aria-hidden="true">
      <ol className="lp-steps">
        <li className="lp-step-done">Rider assigned</li>
        <li className="lp-step-done">Picked up</li>
        <li className="lp-step-now">At drop-off</li>
        <li>Delivered</li>
      </ol>
      </div>
    </div>
  );
}

/** Stock section: a supplier invoice read into stock lines. */
export function ScanToStock({ label }: { label: string }) {
  return (
    <div className="lp-window lp-panel" data-ui role="img" aria-label={label}>
      <WinBar title="Scan to stock" crumb="Read by AI" />
      <div className="lp-scan" aria-hidden="true">
        <div className="lp-paper">
          <span className="lp-paper-h">Demo Wholesale Flowers</span>
          <span className="lp-paper-l" />
          <span className="lp-paper-l lp-short" />
          <span className="lp-paper-l" />
          <span className="lp-paper-l lp-short" />
          <span className="lp-paper-l" />
        </div>
        <div className="lp-rows">
          <div className="lp-row lp-row-h"><span>Item</span><span>Qty</span><span>Unit cost</span></div>
          <div className="lp-row"><span>Red roses, stem</span><span>200</span><Aed amount="1.10" /></div>
          <div className="lp-row"><span>Kraft wrap, sheet</span><span>100</span><Aed amount="0.60" /></div>
          <div className="lp-row"><span>Satin ribbon, metre</span><span>50</span><Aed amount="0.35" /></div>
          <div className="lp-recipe">12 red roses, vase uses 12 roses, 1 vase, 1 wrap</div>
          <span className="lp-fake-btn">Add 3 lines to stock</span>
        </div>
      </div>
    </div>
  );
}

/** Gulf section: a VAT invoice with its tax summary. */
export function VatInvoice({ label }: { label: string }) {
  return (
    <div className="lp-window lp-panel" data-ui role="img" aria-label={label}>
      <WinBar title="Tax invoice" crumb="INV-0214" />
      <div className="lp-pad" aria-hidden="true">
        <div className="lp-lines">
          <div className="lp-line lp-line-h"><span>Item</span><span>VAT</span><span>Amount</span></div>
          <div className="lp-line"><span>Mixed bouquet, large</span><span>5%</span><Aed amount="228.57" /></div>
          <div className="lp-line"><span>Greeting card</span><span>5%</span><Aed amount="9.52" /></div>
          <div className="lp-line"><span>Delivery, Dubai</span><span>5%</span><Aed amount="23.81" /></div>
        </div>
        <div className="lp-taxsum">
          <div className="lp-line"><span>Net amount</span><Aed amount="261.90" /></div>
          <div className="lp-line"><span>VAT 5%</span><Aed amount="13.10" /></div>
          <div className="lp-line lp-line-total"><span>Total</span><Aed amount="275.00" /></div>
        </div>
      </div>
    </div>
  );
}

/** Security section: two-factor, sessions and the access log. */
export function SecurityPanel({ label }: { label: string }) {
  return (
    <div className="lp-window lp-panel" data-ui role="img" aria-label={label}>
      <WinBar title="Security" crumb="Settings" />
      <div className="lp-pad" aria-hidden="true">
        <div className="lp-line"><span>Two-factor sign-in</span>{chip("On", "paid")}</div>
        <div className="lp-sub">Active sessions</div>
        <div className="lp-line"><span>Chrome on Mac, Dubai</span>{chip("This device")}</div>
        <div className="lp-line"><span>Safari on iPhone, Sharjah</span><span className="lp-fake-link">End session</span></div>
        <div className="lp-sub">Customer data views</div>
        <div className="lp-line lp-line-dim"><span>Order #1047 opened by Mona</span><span>10:42</span></div>
        <div className="lp-line lp-line-dim"><span>Customers exported by Khalid</span><span>09:15</span></div>
      </div>
    </div>
  );
}
