import type { Page } from '@playwright/test';

// The phone rules every merchant and shopper screen keeps, measured in a real browser:
// nothing scrolls or runs off sideways, a control is at least 44 x 44 px, an input's
// text is at least 16 px (iPhones zoom in below that), nothing is under 12 px and a
// paragraph is at least 14 px.
//
// Four things are allowed on purpose: a link inside a sentence, a small checkbox or
// switch whose label (or invisible ::before / ::after) makes the tap area big enough,
// an element marked data-side-scroll (an image gallery or the theme preview), and a
// strip that moves by itself (.marquee-track).
export interface PhoneProblem {
  rule: 'page-scrolls-sideways' | 'part-scrolls-sideways' | 'runs-off-screen' | 'small-control' | 'small-input-text' | 'tiny-text' | 'small-body-text' | 'still-english';
  what: string;
  size: string;
}

export async function phoneProblems(page: Page): Promise<PhoneProblem[]> {
  return page.evaluate(() => {
    const out: { rule: string; what: string; size: string }[] = [];
    const vw = document.documentElement.clientWidth;
    const label = (el: Element) => {
      const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 45);
      const cls = (el.getAttribute('class') || '').split(/\s+/).slice(0, 5).join('.');
      return `<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}> "${name}"`;
    };
    const seen = new Set<string>();
    const add = (rule: string, el: Element, size: string) => {
      const what = label(el);
      const key = rule + what;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ rule, what, size });
    };
    const shown = (el: Element) => {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false; // sr-only
      return !el.closest('[inert], nextjs-portal, [aria-hidden="true"][data-decoration]');
    };
    const allowed = (el: Element) => !!el.closest('[data-side-scroll]');

    // A long word can stick out of a box that itself fits, so name the text that does.
    const stickingOut = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        const r = range.getBoundingClientRect();
        if (r.width > 1 && r.left < vw && r.right > vw + 1 && walk.currentNode.parentElement?.checkVisibility()) return `, first "${walk.currentNode.textContent!.trim().slice(0, 60)}"`;
      }
      return '';
    };
    if (document.documentElement.scrollWidth > vw + 1)
      out.push({ rule: 'page-scrolls-sideways', what: `the page${stickingOut()}`, size: `${document.documentElement.scrollWidth}px in ${vw}px` });

    const all = [...document.body.querySelectorAll<HTMLElement>('*')].filter((el) => !(el instanceof SVGElement));
    const CONTROL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=combobox], [contenteditable=true]';

    for (const el of all) {
      if (!shown(el)) continue;
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'TEXTAREA' && !allowed(el))
        add('part-scrolls-sideways', el, `${el.scrollWidth}px in ${el.clientWidth}px`);

      const r = el.getBoundingClientRect();
      const isControl = el.matches(CONTROL);
      const ownText = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim()).map((n) => n.textContent!.trim()).join(' ');

      // Cut off by the edge of the screen: text or a control that starts or ends outside it.
      // A box that is entirely off screen is a closed drawer, not a mistake.
      if ((isControl || ownText) && !allowed(el) && r.left < vw && r.right > 0 && (r.right > vw + 1 || r.left < -1) && !el.closest('.marquee-track')) {
        const ellipsis = el.closest('.truncate, [class*="line-clamp"]');
        if (!ellipsis || ellipsis.getBoundingClientRect().right > vw + 1) add('runs-off-screen', el, `${Math.round(r.left)} to ${Math.round(r.right)}px in ${vw}px`);
      }

      const size = parseFloat(cs.fontSize);
      if (ownText && size < 11.9 && !el.closest('[aria-hidden="true"]')) add('tiny-text', el, `${size}px`);
      else if (ownText.length > 60 && size < 13.9 && !el.closest('[aria-hidden="true"]')) add('small-body-text', el, `${size}px`);

      if (!isControl || (el as HTMLButtonElement).tabIndex < 0 && el.getAttribute('aria-hidden') === 'true') continue;
      const type = el.tagName === 'INPUT' ? (el as HTMLInputElement).type : '';
      const typed = (el.tagName === 'INPUT' && !/^(checkbox|radio|range|file|color|button|submit|image|reset)$/.test(type)) || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      if (typed && size < 15.9) add('small-input-text', el, `${size}px`);

      if (el.tagName === 'A' && cs.display === 'inline') {
        const around = (el.parentElement?.textContent || '').trim().length - (el.textContent || '').trim().length;
        if (around > 0) continue; // a link inside a sentence
      }
      let w = r.width;
      let h = r.height;
      const grow = (b: { width: number; height: number }) => {
        w = Math.max(w, b.width);
        h = Math.max(h, b.height);
      };
      const lab = (el as HTMLInputElement).labels?.[0] ?? el.closest('label');
      if (lab && (type || el.matches('[role=switch], [role=checkbox]'))) grow(lab.getBoundingClientRect());
      for (const pseudo of ['::before', '::after']) {
        const p = getComputedStyle(el, pseudo);
        if (p.content !== 'none' && p.position === 'absolute') grow({ width: parseFloat(p.width) || 0, height: parseFloat(p.height) || 0 });
      }
      if (w < 43.5 || h < 43.5) add('small-control', el, `${Math.round(w)} x ${Math.round(h)}`);
    }
    return out;
  }) as Promise<PhoneProblem[]>;
}
