// What a shop's robots.txt says. Kept to plain text and lists, so
// tools/check-robots-pages.js can read them: a new shop page must be named either
// here (closed) or in that check's list of pages meant for search engines.

// Pages that are personal, transactional or opened by a token, and the same-origin
// API proxy. A line covers everything that starts with it.
export const ROBOTS_DISALLOW = [
  '/cart',
  '/checkout',
  '/account',
  '/search',
  '/orders',
  '/pay',
  '/survey',
  '/unsubscribe',
  '/unsubscribe-notify',
  '/newsletter',
  '/reminders',
  '/api/',
];

// What the shop's own pages read while they draw. Google runs the page's scripts and
// follows robots.txt while doing so: with these closed, a part that loads in the
// browser (the bio page's links, related products) is missing from what it sees.
// Never an order, an account or anything behind a token.
export const ROBOTS_DRAW_READS = [
  'bio-links',
  'bio-page-config',
  'brands',
  'collections',
  'discounts/auto',
  'homepage-templates',
  'menu',
  'outlets',
  'policy-pages',
  'products',
  'regions',
  'reviews/featured',
  'templates',
  'theme-config',
];

// Services that read websites for AI: to train a model, or to answer a question in a
// chat. Names from each company's own documentation. Never a search engine's own
// crawler (Googlebot, Bingbot, Applebot) and never a link preview (WhatsApp,
// facebookexternalhit), so turning these away does not touch either.
export const AI_READERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Google-Extended',
  'Applebot-Extended',
  'PerplexityBot',
  'Perplexity-User',
  'meta-externalagent',
  'meta-externalfetcher',
  'Amazonbot',
  'Bytespider',
  'CCBot',
  'cohere-ai',
  'DuckAssistBot',
  'MistralAI-User',
];

export const CLOSED_ROBOTS = 'User-agent: *\nDisallow: /\n';

export function shopRobotsTxt(shop: {
  origin: string;
  slug: string;
  arabic: boolean;
  aiReadersBlocked: boolean;
}): string {
  return [
    'User-agent: *',
    'Allow: /',
    ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
    ...(shop.arabic
      ? ROBOTS_DISALLOW.filter((p) => p !== '/api/').map(
          (p) => `Disallow: /ar${p}`,
        )
      : []),
    `Allow: /api/public/${shop.slug}$`,
    ...ROBOTS_DRAW_READS.map((p) => `Allow: /api/public/${shop.slug}/${p}`),
    ...(shop.aiReadersBlocked
      ? ['', ...AI_READERS.map((name) => `User-agent: ${name}`), 'Disallow: /']
      : []),
    '',
    `Sitemap: ${shop.origin}/sitemap.xml`,
    '',
  ].join('\n');
}
