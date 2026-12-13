// The requital.io landing page body. A server component with no client
// JavaScript of its own: the FAQ is <details>, motion is CSS. Copy lives in
// copy.en.ts, the product visuals in fragments.tsx, styles in landing.css.
import {
  AedDefs,
  CustomOrder,
  OrderBoard,
  RunMini,
  ScanToStock,
  SecurityPanel,
  SliderMini,
  SlotsMini,
  VatInvoice,
  ZonesMini,
} from "./fragments";
import { Wordmark } from "./Wordmark";
import { DEMO_URL, LOGIN_URL, PRIVACY_URL, SIGNUP_URL, TESTIMONIALS, copy, type Point, type Row } from "./copy.en";

function MainButton({ className = "" }: { className?: string }) {
  return (
    <a className={`lp-btn lp-btn-main ${className}`} href={SIGNUP_URL}>
      {copy.cta.main}
    </a>
  );
}

function Points({ items }: { items: Point[] }) {
  return (
    <ul className="lp-points">
      {items.map((p) => (
        <li key={p.title}>
          <h3 className="lp-h3">{p.title}</h3>
          <p className="lp-body">{p.body}</p>
        </li>
      ))}
    </ul>
  );
}

function Rows({ items }: { items: Row[] }) {
  return (
    <dl className="lp-dl">
      {items.map((r) => (
        <div key={r.term}>
          <dt>{r.term}</dt>
          <dd>{r.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

const [zonesL, slotsL, runL, sliderL] = copy.delivery.visualLabels;
const deliveryVisuals = [
  <ZonesMini key="z" label={zonesL} />,
  <SlotsMini key="s" label={slotsL} />,
  <RunMini key="r" label={runL} />,
  <SliderMini key="k" label={sliderL} />,
];

/** Hidden until there are real, permitted quotes in copy.en.ts. */
function Testimonials() {
  if (TESTIMONIALS.length === 0) return null;
  return (
    <ul className="lp-quotes" data-testimonials>
      {TESTIMONIALS.map((t) => (
        <li key={t.name}>
          <blockquote>{t.quote}</blockquote>
          <p className="lp-body">
            {t.name}, {t.role}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function Landing({ storeShot }: { storeShot: React.ReactNode }) {
  return (
    <>
      <header className="lp-nav nav">
        <a className="lp-skip" href="#main">
          {copy.skip}
        </a>
        <AedDefs />
        <div className="lp-wrap wrap lp-nav-in">
          <a className="lp-logo" href="#top" aria-label={copy.nav.homeLabel}>
            <Wordmark />
          </a>
          <nav className="lp-nav-links" aria-label="Sections">
            {copy.nav.links.map((l) => (
              <a key={l.href} href={l.href}>
                {l.label}
              </a>
            ))}
          </nav>
          <div className="lp-nav-cta">
            <a className="lp-nav-login" href={LOGIN_URL}>
              {copy.nav.login}
            </a>
            <MainButton />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="lp-hero hero" id="top" data-enter>
          <div className="lp-wrap wrap">
          <div className="lp-hero-in hero-text">
          <div className="lp-hero-text">
            <h1 className="lp-h1 lp-e1">
              {copy.hero.h1.map((line, i) => (
                <span key={line} className="lp-h1-line">
                  {i > 0 ? " " : null}
                  {line}
                </span>
              ))}
            </h1>
            <p className="lp-lead lp-e2">{copy.hero.lead}</p>
            <div className="lp-hero-actions lp-e3">
              <MainButton />
              <a className="lp-btn lp-btn-tonal" href={DEMO_URL} target="_blank" rel="noopener">
                {copy.cta.demo}
              </a>
            </div>
            <p className="lp-trust lp-e3">{copy.hero.trust}</p>
          </div>
          <div className="lp-frame lp-e4">
            <OrderBoard label={copy.hero.boardLabel} />
          </div>
          </div>
          </div>
        </section>

        <section className="lp-sec" id="orders" aria-labelledby="orders-h">
          <div className="lp-wrap wrap lp-split">
            <div>
              <h2 className="lp-h2" id="orders-h">{copy.orders.h2}</h2>
              <p className="lp-lead lp-intro">{copy.orders.intro}</p>
              <Points items={copy.orders.points} />
            </div>
            <div className="lp-visual">
              <CustomOrder label={copy.orders.visualLabel} />
            </div>
          </div>
        </section>

        <section className="lp-sec" id="delivery" aria-labelledby="delivery-h">
          <div className="lp-wrap wrap">
            <h2 className="lp-h2" id="delivery-h">{copy.delivery.h2}</h2>
            <p className="lp-lead lp-intro">{copy.delivery.intro}</p>
            <ul className="lp-grid4">
              {copy.delivery.cards.map((c, i) => (
                <li key={c.title} className="lp-tile">
                  {deliveryVisuals[i]}
                  <h3 className="lp-h3">{c.title}</h3>
                  <p className="lp-body">{c.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-sec" id="stock" aria-labelledby="stock-h">
          <div className="lp-wrap wrap lp-split">
            <div>
              <h2 className="lp-h2" id="stock-h">{copy.stock.h2}</h2>
              <p className="lp-lead lp-intro">{copy.stock.intro}</p>
              <Points items={copy.stock.points} />
            </div>
            <div className="lp-visual">
              <ScanToStock label={copy.stock.visualLabel} />
            </div>
          </div>
        </section>

        <section className="lp-sec" id="store" aria-labelledby="store-h">
          <div className="lp-wrap wrap">
            <div className="lp-head-row">
              <div>
                <h2 className="lp-h2" id="store-h">{copy.store.h2}</h2>
                <p className="lp-lead lp-intro">{copy.store.intro}</p>
              </div>
            </div>
            <div className="lp-shot">{storeShot}</div>
            <ul className="lp-grid3">
              {copy.store.points.map((p) => (
                <li key={p.title}>
                  <h3 className="lp-h3">{p.title}</h3>
                  <p className="lp-body">{p.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-sec lp-ground-surface" id="gulf" aria-labelledby="gulf-h">
          <div className="lp-wrap wrap lp-split">
            <div>
              <h2 className="lp-h2" id="gulf-h">{copy.gulf.h2}</h2>
              <p className="lp-lead lp-intro">{copy.gulf.intro}</p>
              <Rows items={copy.gulf.rows} />
            </div>
            <div className="lp-visual">
              <VatInvoice label={copy.gulf.invoiceLabel} />
            </div>
          </div>
        </section>

        <section className="lp-sec lp-ground-surface" id="security" aria-labelledby="security-h">
          <div className="lp-wrap wrap lp-split">
            <div>
              <h2 className="lp-h2" id="security-h">{copy.security.h2}</h2>
              <p className="lp-lead lp-intro">{copy.security.intro}</p>
              <Rows items={copy.security.rows} />
            </div>
            <div className="lp-visual">
              <SecurityPanel label={copy.security.visualLabel} />
            </div>
          </div>
        </section>

        <section className="lp-sec" id="faq" aria-labelledby="faq-h">
          <div className="lp-wrap wrap lp-faq">
            <h2 className="lp-h2" id="faq-h">{copy.faq.h2}</h2>
            <Testimonials />
            <div className="lp-faq-list">
              <dl>
                {copy.faq.items.map((f) => (
                  <div key={f.q}>
                    <dt>{f.q}</dt>
                    <dd className="lp-body">{f.a}</dd>
                  </div>
                ))}
              </dl>
              <p className="lp-faq-more">
                <a className="lp-btn lp-btn-tonal" href={DEMO_URL} target="_blank" rel="noopener">
                  {copy.cta.demo}
                </a>
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-closing closing" id="contact">
        <div className="lp-wrap wrap">
          <div className="lp-close-row">
          <div className="lp-close">
            <div>
              <h2 className="lp-h2">{copy.close.h2}</h2>
              <p className="lp-lead lp-intro">{copy.close.line}</p>
            </div>
            <MainButton />
          </div>
          <div className="lp-bigword" aria-hidden="true">
            <Wordmark tone="dark" />
          </div>
          </div>
          <div className="lp-foot-row">
          <div className="lp-foot">
            {copy.footer.columns.map((col) => (
              <div key={col.title}>
                <h3 className="lp-foot-h">{col.title}</h3>
                <ul>
                  {col.links.map((l) => (
                    <li key={l.label}>
                      <a href={l.href}>{l.label}</a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="lp-legal">
            <span>
              © {copy.footer.legal}
            </span>
            <a href={PRIVACY_URL}>{copy.footer.privacy}</a>
            <span>{copy.footer.trademarks}</span>
          </p>
          </div>
        </div>
      </footer>

    </>
  );
}
