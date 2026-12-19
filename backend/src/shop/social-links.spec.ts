import { normalizeSocialUrl, readSocialLinks, socialUrlProblem } from './social-links';

describe('social links', () => {
  it('turns handles and scheme-less URLs into platform URLs', () => {
    expect(normalizeSocialUrl('instagram', '@requital.io')).toBe('https://www.instagram.com/requital.io');
    expect(normalizeSocialUrl('instagram', 'requital')).toBe('https://www.instagram.com/requital');
    expect(normalizeSocialUrl('tiktok', '@requital')).toBe('https://www.tiktok.com/@requital');
    expect(normalizeSocialUrl('x', '@requital')).toBe('https://x.com/requital');
    expect(normalizeSocialUrl('threads', '@requital')).toBe('https://www.threads.net/@requital');
    expect(normalizeSocialUrl('facebook', 'facebook.com/requital.io')).toBe('https://facebook.com/requital.io');
    expect(normalizeSocialUrl('facebook', 'https://www.facebook.com/requital.io')).toBe('https://www.facebook.com/requital.io');
    expect(normalizeSocialUrl('youtube', '  \u2069www.youtube.com/@r  ')).toBe('https://www.youtube.com/@r');
    expect(normalizeSocialUrl('facebook', '   ')).toBeNull();
  });

  it('accepts the platform domain and its subdomains only', () => {
    expect(socialUrlProblem('facebook', 'https://www.facebook.com/requital.io')).toBeNull();
    expect(socialUrlProblem('facebook', 'https://m.facebook.com/x')).toBeNull();
    expect(socialUrlProblem('x', 'https://x.com/r')).toBeNull();
    expect(socialUrlProblem('x', 'https://dropbox.com/r')).toMatch(/doesn't look like a x link/);
    expect(socialUrlProblem('instagram', 'https://evil-instagram.com/r')).toMatch(/doesn't look like/);
    expect(socialUrlProblem('instagram', 'javascript:alert(1)')).toMatch(/http\(s\)/);
    expect(socialUrlProblem('myspace', 'https://myspace.com')).toMatch(/Unknown social platform/);
  });

  it('reads a legacy JSON-string row as the map it encodes', () => {
    const legacy = '{"instagram":"https://www.instagram.com/dff","facebook":"https://www.facebook.com/dff/"}';
    expect(readSocialLinks(legacy)).toEqual({
      instagram: 'https://www.instagram.com/dff',
      facebook: 'https://www.facebook.com/dff/',
    });
    expect(readSocialLinks({ instagram: 'https://instagram.com/a', whatsapp: '', bogus: 'x', facebook: 7 })).toEqual({
      instagram: 'https://instagram.com/a',
    });
    expect(readSocialLinks(null)).toEqual({});
    expect(readSocialLinks('not json')).toEqual({});
    expect(readSocialLinks(['x'])).toEqual({});
  });
});
