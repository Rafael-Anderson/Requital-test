import {
  canonicalizeRequestPath,
  checkChain,
  fallbackSlugFor,
  isBotNoisePath,
  stripFromHost,
  normalizeNotFoundPath,
  referrerHost,
  resolveRedirect,
  validateFromPath,
  validateStatusCode,
  validateTarget,
  type RedirectEntry,
} from './redirect-rules';

const HOSTS = ['acme.requital.io', 'shop.acme.com'];

function entry(
  from: string,
  to: string,
  status = 301,
  active = true,
): RedirectEntry {
  return { fromPath: from, toTarget: to, statusCode: status, active };
}
function mapOf(...entries: RedirectEntry[]) {
  return new Map(entries.map((e) => [e.fromPath, e]));
}
function accepted(target: string) {
  return validateTarget(target, HOSTS).ok;
}

describe('validateFromPath', () => {
  it('canonicalises case, trailing slash and percent-encoding', () => {
    const lower = validateFromPath('/products/rose');
    expect(lower).toEqual({ ok: true, value: '/products/rose' });
    expect(validateFromPath('/Products/Rose/')).toEqual(lower);
    expect(validateFromPath('/products/ro%73e')).toEqual(lower);
  });

  it('treats a raw and an encoded non-ASCII segment as the same entry', () => {
    const raw = validateFromPath(
      '/products/' + String.fromCharCode(0x0639, 0x0637, 0x0631),
    );
    const encoded = validateFromPath('/products/%D8%B9%D8%B7%D8%B1');
    expect(raw.ok && encoded.ok && raw.value === encoded.value).toBe(true);
  });

  it.each([
    ['', 'empty'],
    ['products/x', 'no leading slash'],
    ['//evil.com/x', 'protocol-relative'],
    ['/', 'the home page'],
    ['/x?id=1', 'query string'],
    ['/x#frag', 'fragment'],
    ['/x\\y', 'backslash'],
    ['/x/%2f/y', 'encoded slash in a segment'],
    ['/x/%5c', 'encoded backslash'],
    ['/a//b', 'empty middle segment'],
    ['/a/../b', 'dot segment'],
    ['/a/%2e%2e/b', 'encoded dot segment'],
    ['/x\ty', 'tab'],
    ['/x\ny', 'newline'],
    ['/x y', 'space'],
    ['/x%00y', 'encoded NUL'],
    ['/x%zz', 'malformed escape'],
    ['/' + 'a'.repeat(600), 'too long'],
  ])('rejects %j (%s)', (input) => {
    expect(validateFromPath(input).ok).toBe(false);
  });

  it.each([
    '/_next/static/x',
    '/api/public/x',
    '/checkout',
    '/Cart',
    '/account/login',
    '/pay',
    '/admin',
    '/.well-known/x',
    '/sitemap.xml',
  ])('refuses the reserved storefront route %s', (input) => {
    expect(validateFromPath(input).ok).toBe(false);
  });

  it('does not treat a longer name that merely starts like a reserved one as reserved', () => {
    expect(validateFromPath('/cartridges').ok).toBe(true);
    expect(validateFromPath('/apiary').ok).toBe(true);
  });
});

describe('validateTarget: same-origin paths', () => {
  it.each([
    '/products/new',
    '/collections/all?sort=price',
    '/a/b#c',
    '/x%20y',
    '/',
  ])('accepts %s', (target) => {
    expect(accepted(target)).toBe(true);
  });

  it.each([
    ['//evil.com', 'protocol-relative'],
    ['///evil.com', 'triple slash'],
    ['/\\evil.com', 'slash backslash'],
    ['\\\\evil.com', 'double backslash'],
    ['/\\/evil.com', 'mixed'],
    ['/%2Fevil.com', 'encoded second slash'],
    ['/%2fevil.com', 'encoded second slash lower-case'],
    ['/%5Cevil.com', 'encoded backslash'],
    ['/%5cevil.com', 'encoded backslash lower-case'],
    ['/%252Fevil.com', 'double-encoded slash'],
    ['/%255Cevil.com', 'double-encoded backslash'],
    ['/%25252Fevil.com', 'triple-encoded slash'],
    ['/\tevil.com', 'raw tab'],
    ['/\t/evil.com', 'tab between slashes'],
    ['/\r\n/evil.com', 'CRLF'],
    ['/%09/evil.com', 'encoded tab'],
    ['/%0d%0a/evil.com', 'encoded CRLF'],
    ['/%0A/evil.com', 'encoded LF'],
    ['/' + String.fromCharCode(0x2028) + '/evil.com', 'line separator'],
    ['/' + String.fromCharCode(0x200b) + '/evil.com', 'zero-width space'],
    ['/%E2%80%A8/evil.com', 'encoded line separator'],
    ['/a b', 'space'],
    ['/x%zz', 'malformed escape'],
    ['evil.com', 'bare host'],
    ['javascript:alert(1)', 'javascript scheme'],
    ['JaVaScRiPt:alert(1)', 'mixed-case javascript scheme'],
    ['data:text/html,<script>alert(1)</script>', 'data scheme'],
    ['vbscript:x', 'vbscript scheme'],
    ['mailto:a@b.com', 'mailto'],
    ['ftp://acme.requital.io/x', 'ftp'],
    ['/' + 'a'.repeat(2100), 'too long'],
    ['', 'empty'],
  ])('rejects %j (%s)', (target) => {
    expect(accepted(target)).toBe(false);
  });
});

describe('validateTarget: absolute URLs', () => {
  it('accepts the shop subdomain host and the verified custom domain', () => {
    expect(accepted('https://acme.requital.io/products/x')).toBe(true);
    expect(accepted('http://acme.requital.io/')).toBe(true);
    expect(accepted('https://shop.acme.com/products/x?a=1')).toBe(true);
    expect(accepted('HTTPS://ACME.REQUITAL.IO/x')).toBe(true);
  });

  it('normalises the host the way the URL parser does', () => {
    const r = validateTarget('https://ACME.requital.io/X', HOSTS);
    expect(r.ok && r.value.value).toBe('https://acme.requital.io/X');
  });

  it.each([
    ['https://evil.com/x', 'another site'],
    ['https://acme.requital.io.evil.com/x', 'suffix lookalike'],
    ['https://evilacme.requital.io/x', 'prefix lookalike'],
    ['https://evil-acme.requital.io/x', 'sibling subdomain'],
    ['https://other.requital.io/x', 'another shop'],
    ['https://requital.io/x', 'the apex'],
    ['https://admin.requital.io/x', 'admin host'],
    ['https://api.requital.io/x', 'api host'],
    ['https://user@acme.requital.io/x', 'userinfo'],
    ['https://user:pw@acme.requital.io/x', 'userinfo with password'],
    ['https://evil.com@acme.requital.io/x', 'userinfo that looks like a host'],
    ['https://acme.requital.io@evil.com/x', 'real host after @'],
    ['https://acme.requital.io:8443/x', 'explicit port'],
    ['https://acme.requital.io:443/x', 'explicit default port (still refused)'],
    ['https://acme.requital.io\\@evil.com/x', 'backslash trick'],
    ['https://evil.com\\.acme.requital.io/x', 'backslash host split'],
    ['https://acme.requital.io%2f@evil.com/x', 'encoded slash before @'],
    [
      'https://acme.requital.io/%0d%0aSet-Cookie:x',
      'is a same-host path (encoded CRLF is data, not a header)',
    ],
    ['https:acme.requital.io/x', 'missing slashes'],
    ['http://[::1]/x', 'IPv6 literal'],
    ['http://127.0.0.1/x', 'loopback'],
    ['https://xn--acme-9ua.requital.io/x', 'punycode lookalike'],
  ])('rejects %j (%s)', (target, why) => {
    // The encoded-CRLF case is a path on our own host: it is ACCEPTED (it only
    // carries data in a path), and is listed here to document that distinction.
    if (why.startsWith('is a same-host path')) {
      expect(accepted(target)).toBe(true);
    } else {
      expect(accepted(target)).toBe(false);
    }
  });

  it('stops accepting a custom domain once it is no longer one of the shop hosts', () => {
    expect(validateTarget('https://shop.acme.com/x', HOSTS).ok).toBe(true);
    expect(
      validateTarget('https://shop.acme.com/x', ['acme.requital.io']).ok,
    ).toBe(false);
  });
});

describe('validateStatusCode', () => {
  it('allows only 301 and 302', () => {
    expect(validateStatusCode(301).ok).toBe(true);
    expect(validateStatusCode(302).ok).toBe(true);
    for (const bad of [200, 303, 307, 308, 404, '301', null, undefined, NaN]) {
      expect(validateStatusCode(bad).ok).toBe(false);
    }
  });
});

describe('canonicalizeRequestPath', () => {
  it('matches what validateFromPath stored', () => {
    expect(canonicalizeRequestPath('/Products/Rose/')).toBe('/products/rose');
    expect(canonicalizeRequestPath('/products/rose?utm=1#x')).toBe(
      '/products/rose',
    );
  });
  it('never throws and returns null for garbage', () => {
    expect(canonicalizeRequestPath('/%zz')).toBeNull();
    expect(canonicalizeRequestPath('/a//b')).toBeNull();
    expect(canonicalizeRequestPath('/a/%2f/b')).toBeNull();
    expect(canonicalizeRequestPath('x'.repeat(5000))).toBeNull();
  });
});

describe('checkChain', () => {
  const target = (t: string) => {
    const r = validateTarget(t, HOSTS);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const kind = (r: ReturnType<typeof checkChain>) => r?.kind ?? null;

  it('rejects from == to, ignoring a query string on the target', () => {
    expect(checkChain('/a', target('/a'), mapOf(), HOSTS)?.message).toMatch(
      /same page/,
    );
    expect(kind(checkChain('/a', target('/a?x=1'), mapOf(), HOSTS))).toBe(
      'loop',
    );
    expect(
      kind(
        checkChain('/a', target('https://acme.requital.io/A/'), mapOf(), HOSTS),
      ),
    ).toBe('loop');
  });

  it('detects a two-step loop a -> b -> a', () => {
    const r = checkChain('/a', target('/b'), mapOf(entry('/b', '/a')), HOSTS);
    expect(r).toEqual({
      kind: 'loop',
      message: expect.stringMatching(/loop/) as string,
    });
  });

  it('refuses a target that is itself a redirect source (no chains)', () => {
    expect(
      kind(checkChain('/a', target('/b'), mapOf(entry('/b', '/c')), HOSTS)),
    ).toBe('chain');
    // A longer loop is refused at its first hop as a chain.
    const existing = mapOf(
      entry('/b', '/c'),
      entry('/c', '/d'),
      entry('/d', '/a'),
    );
    expect(kind(checkChain('/x', target('/b'), existing, HOSTS))).toBe('chain');
  });

  it('refuses a source that another redirect already points at', () => {
    const r = checkChain('/b', target('/c'), mapOf(entry('/a', '/b')), HOSTS);
    expect(r?.kind).toBe('chain');
    expect(r?.message).toMatch(/\/a already redirects here/);
  });

  it('ignores inactive rows', () => {
    expect(
      checkChain(
        '/a',
        target('/b'),
        mapOf(entry('/b', '/a', 301, false)),
        HOSTS,
      ),
    ).toBeNull();
    expect(
      checkChain(
        '/b',
        target('/c'),
        mapOf(entry('/a', '/b', 301, false)),
        HOSTS,
      ),
    ).toBeNull();
  });

  it('allows many old paths to the same page and an edit of the row itself', () => {
    const existing = mapOf(entry('/old-1', '/products/rose'));
    expect(
      checkChain('/old-2', target('/products/rose'), existing, HOSTS),
    ).toBeNull();
    expect(
      checkChain('/old-1', target('/products/lily'), existing, HOSTS),
    ).toBeNull();
  });

  it('a stored source with an invalid target is still a source', () => {
    expect(
      kind(
        checkChain(
          '/a',
          target('/b'),
          mapOf(entry('/b', 'https://evil.com/a')),
          HOSTS,
        ),
      ),
    ).toBe('chain');
  });
});

describe('stripFromHost and full-URL sources', () => {
  it('a full URL source keeps only its path (host, query and fragment dropped)', () => {
    expect(
      validateFromPath(
        'https://dubaifreshflowers.com/Custom-Cakes/Wedding-Anniversary-Cakes/gold-leaf-cake/?utm_source=x#top',
      ),
    ).toEqual({
      ok: true,
      value: '/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake',
    });
    expect(stripFromHost('/plain/path')).toBe('/plain/path');
    expect(validateFromPath('https://user:pw@old.com/a').ok).toBe(false);
    expect(validateFromPath('ftp://old.com/a').ok).toBe(false);
  });
});

describe('isBotNoisePath', () => {
  it.each([
    '/wp-admin/install.php',
    '/wp-login.php',
    '/.env',
    '/.env.production',
    '/config/.git/config',
    '/vendor/phpunit/x',
    '/xmlrpc.php',
    '/backup.sql',
    '/cgi-bin/test.cgi',
  ])('%s is bot noise', (p) => {
    expect(isBotNoisePath(p)).toBe(true);
    expect(normalizeNotFoundPath(p)).toBeNull();
  });

  it.each([
    '/custom-cakes/gold-leaf-cake',
    '/old-shop/roses.html',
    '/about-us',
  ])('%s is a real old link', (p) => {
    expect(isBotNoisePath(p)).toBe(false);
    expect(normalizeNotFoundPath(p)).toBe(p);
  });
});

describe('fallbackSlugFor', () => {
  it('takes the exact last segment of a 2+ segment old-website path', () => {
    expect(
      fallbackSlugFor('/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake'),
    ).toBe('gold-leaf-cake');
    expect(fallbackSlugFor('/shop/red-roses')).toBe('red-roses');
  });

  it('never runs for one segment, a Requital route, bot noise or a non-slug', () => {
    expect(fallbackSlugFor('/gold-leaf-cake')).toBeNull();
    expect(fallbackSlugFor('/products/gold-leaf-cake/extra')).toBeNull();
    expect(fallbackSlugFor('/collections/a/b')).toBeNull();
    expect(fallbackSlugFor('/account/orders')).toBeNull();
    expect(fallbackSlugFor('/wp-admin/setup')).toBeNull();
    expect(fallbackSlugFor('/old/gold-leaf-cake.html')).toBeNull();
    expect(fallbackSlugFor('/old/gold%20leaf')).toBeNull();
  });
});

describe('resolveRedirect', () => {
  it('returns the target and status for an active entry', () => {
    expect(
      resolveRedirect('/old', mapOf(entry('/old', '/new', 302)), HOSTS),
    ).toEqual({
      to: '/new',
      status: 302,
    });
  });

  it('returns null for no entry, an inactive entry, or a self-redirect', () => {
    expect(resolveRedirect('/x', mapOf(), HOSTS)).toBeNull();
    expect(
      resolveRedirect('/old', mapOf(entry('/old', '/new', 301, false)), HOSTS),
    ).toBeNull();
    expect(
      resolveRedirect('/old', mapOf(entry('/old', '/old?x=1')), HOSTS),
    ).toBeNull();
  });

  it('collapses exactly one extra hop and never more', () => {
    const entries = mapOf(
      entry('/a', '/b'),
      entry('/b', '/c'),
      entry('/c', '/d'),
    );
    expect(resolveRedirect('/a', entries, HOSTS)).toEqual({
      to: '/c',
      status: 301,
    });
  });

  it('a single temporary hop makes the collapsed redirect temporary', () => {
    const entries = mapOf(entry('/a', '/b'), entry('/b', '/c', 302));
    expect(resolveRedirect('/a', entries, HOSTS)?.status).toBe(302);
  });

  it('never bounces back to the page that was asked for (a -> b -> a)', () => {
    const entries = mapOf(entry('/a', '/b'), entry('/b', '/a'));
    expect(resolveRedirect('/a', entries, HOSTS)).toEqual({
      to: '/b',
      status: 301,
    });
    expect(resolveRedirect('/b', entries, HOSTS)).toEqual({
      to: '/a',
      status: 301,
    });
  });

  it('terminates on a long cycle', () => {
    const entries = mapOf(
      entry('/a', '/b'),
      entry('/b', '/c'),
      entry('/c', '/a'),
    );
    expect(resolveRedirect('/a', entries, HOSTS)?.to).toBe('/c');
  });

  it('RE-VALIDATES the stored target at resolve time: a disconnected custom domain stops redirecting', () => {
    const entries = mapOf(entry('/old', 'https://shop.acme.com/new'));
    expect(resolveRedirect('/old', entries, HOSTS)?.to).toBe(
      'https://shop.acme.com/new',
    );
    expect(resolveRedirect('/old', entries, ['acme.requital.io'])).toBeNull();
  });

  it('refuses a stored target that was written by some other route and is unsafe', () => {
    for (const bad of [
      '//evil.com',
      'https://evil.com',
      'javascript:alert(1)',
      '/\\evil.com',
    ]) {
      expect(
        resolveRedirect('/old', mapOf(entry('/old', bad)), HOSTS),
      ).toBeNull();
    }
  });

  it('does not collapse into an unsafe second hop', () => {
    const entries = mapOf(entry('/a', '/b'), entry('/b', '//evil.com'));
    expect(resolveRedirect('/a', entries, HOSTS)).toEqual({
      to: '/b',
      status: 301,
    });
  });
});

describe('normalizeNotFoundPath and referrerHost (log poisoning)', () => {
  it('stores only a canonical path, never a query string', () => {
    expect(
      normalizeNotFoundPath('/Old/Page?email=a@b.com&token=secret#x'),
    ).toBe('/old/page');
  });
  it.each([
    '',
    'x',
    '//evil.com',
    '/',
    '/_next/x',
    '/api/x',
    '/a\nb',
    '/a\tb',
    '/a%00b',
    '/%zz',
    '/a//b',
  ])('does not log %j', (input) => {
    expect(normalizeNotFoundPath(input)).toBeNull();
  });
  it('output only ever contains URL-safe characters (no markup can be stored)', () => {
    const out = normalizeNotFoundPath(
      '/<script>alert(1)</script>/"onmouseover=x',
    );
    expect(out).not.toBeNull();
    expect(out).toMatch(/^[A-Za-z0-9\-_.!~*'()%/]+$/);
  });
  it('reduces a referrer to its host', () => {
    expect(referrerHost('https://Google.com/search?q=secret#frag')).toBe(
      'google.com',
    );
    expect(referrerHost('https://user:pw@example.com:8080/x')).toBe(
      'example.com',
    );
    expect(referrerHost('javascript:alert(1)')).toBeNull();
    expect(referrerHost('not a url')).toBeNull();
    expect(referrerHost(undefined)).toBeNull();
    expect(referrerHost('')).toBeNull();
  });
});
