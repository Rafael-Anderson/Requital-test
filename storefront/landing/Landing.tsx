// The requital.io landing page body (v2, docs/landing/DESIGN.md). Rendered to
// static HTML by document.tsx. Motion is CSS (scroll-driven where the browser
// supports it, at rest everywhere else); the only script is the small loop
// observer in document.tsx. Copy lives in copy.en.ts, product UI in fragments.tsx.
import {
  AedDefs,
  FollowBoard,
  FollowLane,
  Icon,
  OrderBoard,
  RunMini,
  ScanToStock,
  SliderMini,
  SlotsMini,
  StepCard,
  StoreMock,
  VatInvoice,
  ZonesMap,
} from "./fragments";
import { Wordmark } from "./Wordmark";
import { DEMO_URL, LOGIN_URL, PRIVACY_URL, SIGNUP_URL, TESTIMONIALS, copy } from "./copy.en";

function MainButton({ className = "" }: { className?: string }) {
  return (
    <a className={`lp-btn lp-btn-main ${className}`} href={SIGNUP_URL}>
      {copy.cta.main}
    </a>
  );
}

function DemoButton({ className = "lp-btn-ghost" }: { className?: string }) {
  return (
    <a className={`lp-btn ${className}`} href={DEMO_URL} target="_blank" rel="noopener">
      {copy.cta.demo}
    </a>
  );
}

/** A section heading and its intro: the pair that rises on view. */
function Head({ id, h2, intro, className = "" }: { id: string; h2: string; intro?: string; className?: string }) {
  return (
    <div className={`lp-head lp-reveal ${className}`}>
      <h2 className="lp-h2" id={id}>{h2}</h2>
      {intro ? <p className="lp-lead">{intro}</p> : null}
    </div>
  );
}

const tileViz: Record<string, (label: string) => React.ReactNode> = {
  zones: (l) => <ZonesMap label={l} />,
  slots: (l) => <SlotsMini label={l} />,
  slider: (l) => <SliderMini label={l} />,
  run: (l) => <RunMini label={l} />,
  scan: (l) => <ScanToStock label={l} />,
  vat: (l) => <VatInvoice label={l} />,
};

const securityIcons = ["key", "shield", "eye", "db"] as const;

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

export function Landing() {
  const steps = copy.follow.steps;
  return (
    <>
      <header className="lp-nav nav">
        <a className="lp-skip" href="#main">
          {copy.skip}
        </a>
        <AedDefs />
        <div className="lp-wrap wrap lp-nav-in">
          <a className="lp-logo" href="#top" aria-label={copy.nav.homeLabel}>
            <Wordmark tone="dark" />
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
        <section className="lp-hero lp-dark hero" id="top" data-enter>
          <div className="lp-atmos" aria-hidden="true">
            <span className="lp-grid" />
            <span className="lp-glow" />
            <span className="lp-grain" />
          </div>
          <div className="lp-wrap wrap">
            <div className="lp-hero-text hero-text">
              <h1 className="lp-h1 lp-e1">
                {copy.hero.h1.map((line, i) => (
                  <span key={line} className="lp-h1-line">
                    {i > 0 ? " " : null}
                    {line}
                  </span>
                ))}
              </h1>
              <p className="lp-lead lp-e2">{copy.hero.lead}</p>
              <div className="lp-actions lp-e3">
                <MainButton />
                <DemoButton />
              </div>
              <p className="lp-trust lp-e3">{copy.hero.trust}</p>
            </div>
            <div className="lp-stage lp-e4">
              <div className="lp-plane">
                <OrderBoard label={copy.hero.boardLabel} />
              </div>
              <p className="lp-board-hint">{copy.hero.boardHint}</p>
            </div>
          </div>
          <div className="lp-partners" aria-labelledby="partners-h">
            <div className="lp-wrap wrap lp-partners-in">
              <h2 className="lp-partners-h" id="partners-h">{copy.partners.label}</h2>
              <div className="lp-marquee">
                <ul className="lp-marquee-track">
                  {[...copy.partners.names, ...copy.partners.names].map((n, i) => (
                    <li key={`${n}-${i}`} aria-hidden={i >= copy.partners.names.length ? true : undefined}>
                      {n}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="lp-sec lp-light lp-follow" id="follow" aria-labelledby="follow-h">
          <div className="lp-wrap wrap">
            <Head id="follow-h" h2={copy.follow.h2} intro={copy.follow.intro} />
            <div className="lp-follow-phone">
              <FollowLane label={copy.follow.boardLabel} steps={steps} />
            </div>
          </div>
          <div className="lp-follow-track">
            <div className="lp-follow-pin">
              <div className="lp-wrap wrap lp-follow-grid">
                <div className="lp-follow-text">
                <ol className="lp-progress" aria-hidden="true">
                  {steps.map((s, i) => (
                    <li key={s.status} className={`lp-prog lp-prog-${i}`}>
                      <span className="lp-prog-n">{i + 1}</span>
                      <span className="lp-prog-l">{s.status}</span>
                    </li>
                  ))}
                </ol>
                <ol className="lp-steps lp-snap" tabIndex={0} aria-label={copy.follow.stepsLabel}>
                  {steps.map((s, i) => (
                    <li key={s.status} className={`lp-step lp-step-${i}`}>
                      <p className="lp-step-k">
                        <span className="lp-step-n">{i + 1}</span>
                        {s.status}
                      </p>
                      <h3 className="lp-h3">{s.title}</h3>
                      <p className="lp-body">{s.body}</p>
                      <div className="lp-step-card" aria-hidden="true">
                        <StepCard step={s} i={i} />
                      </div>
                    </li>
                  ))}
                </ol>
                </div>
                <div className="lp-follow-stage">
                  <FollowBoard label={copy.follow.boardLabel} steps={steps} />
                </div>
              </div>
              <p className="lp-wrap wrap lp-swipe" aria-hidden="true">{copy.follow.swipe}</p>
            </div>
          </div>
        </section>

        <section className="lp-sec lp-light lp-tint" id="features" aria-labelledby="features-h">
          <div className="lp-wrap wrap">
            <Head id="features-h" h2={copy.features.h2} intro={copy.features.intro} className="lp-head-split" />
            <ul className="lp-bento lp-snap" tabIndex={0} aria-label={copy.features.listLabel}>
              {copy.features.tiles.map((t) => (
                <li key={t.id} className={`lp-tile lp-tile-${t.id} lp-reveal`} data-loop>
                  <div className="lp-tile-viz">{tileViz[t.id](t.label)}</div>
                  <div className="lp-tile-text">
                    <h3 className="lp-h3">{t.title}</h3>
                    <p className="lp-body">{t.body}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="lp-swipe" aria-hidden="true">{copy.features.swipe}</p>
          </div>
        </section>

        <section className="lp-sec lp-light" id="store" aria-labelledby="store-h">
          <div className="lp-wrap wrap lp-store">
            <div className="lp-store-text">
              <Head id="store-h" h2={copy.store.h2} intro={copy.store.intro} />
              <ul className="lp-points lp-reveal">
                {copy.store.points.map((p) => (
                  <li key={p.title}>
                    <h3 className="lp-h3">{p.title}</h3>
                    <p className="lp-body">{p.body}</p>
                  </li>
                ))}
              </ul>
            </div>
            <div className="lp-store-viz lp-reveal">
              <StoreMock label={copy.store.mockLabel} />
            </div>
          </div>
        </section>

        <section className="lp-sec lp-dark lp-gulf" id="gulf" aria-labelledby="gulf-h">
          <div className="lp-atmos" aria-hidden="true">
            <svg className="lp-gulf-mark" viewBox="0 0 1000 1000"><use href="#lp-aed" /></svg>
            <span className="lp-grain" />
          </div>
          <div className="lp-wrap wrap">
            <Head id="gulf-h" h2={copy.gulf.h2} intro={copy.gulf.intro} />
            <ul className="lp-cur lp-reveal" aria-label={copy.gulf.currenciesLabel}>
              {copy.gulf.currencies.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <dl className="lp-facts">
              {copy.gulf.rows.map((r) => (
                <div key={r.term} className="lp-reveal">
                  <dt>{r.term}</dt>
                  <dd>{r.detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="lp-sec lp-light" id="security" aria-labelledby="security-h">
          <div className="lp-wrap wrap lp-sec2">
            <Head id="security-h" h2={copy.security.h2} intro={copy.security.intro} />
            <dl className="lp-shield">
              {copy.security.rows.map((r, i) => (
                <div key={r.term} className="lp-reveal">
                  <Icon name={securityIcons[i]} />
                  <dt>{r.term}</dt>
                  <dd>{r.detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="lp-sec lp-light lp-tint" id="faq" aria-labelledby="faq-h">
          <div className="lp-wrap wrap lp-faq">
            <div className="lp-faq-aside">
              <Head id="faq-h" h2={copy.faq.h2} intro={copy.faq.intro} />
              <Testimonials />
            </div>
            <div className="lp-acc">
              {copy.faq.items.map((f) => (
                <details key={f.q} name="faq">
                  <summary>
                    <span>{f.q}</span>
                    <svg className="lp-plus" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
                  </summary>
                  <div className="lp-acc-a">
                    <p className="lp-body">{f.a}</p>
                  </div>
                </details>
              ))}
            </div>
            <div className="lp-help">
              <div>
                <h3 className="lp-h3">{copy.faq.helpTitle}</h3>
                <p className="lp-body">{copy.faq.helpBody}</p>
              </div>
              <DemoButton className="lp-btn-tonal" />
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-closing lp-dark closing" id="contact">
        <div className="lp-atmos" aria-hidden="true">
          <span className="lp-glow lp-glow-close" />
          <span className="lp-grain" />
        </div>
        <div className="lp-wrap wrap">
          <div className="lp-close lp-reveal">
            <h2 className="lp-h2">{copy.close.h2}</h2>
            <p className="lp-lead">{copy.close.line}</p>
            <div className="lp-actions">
              <MainButton />
              <DemoButton />
            </div>
          </div>
          <div className="lp-bigword" aria-hidden="true">
            <Wordmark tone="dark" />
          </div>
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
            <span>© {copy.footer.legal}</span>
            <a href={PRIVACY_URL}>{copy.footer.privacy}</a>
            <span>{copy.footer.trademarks}</span>
          </p>
        </div>
      </footer>
    </>
  );
}
