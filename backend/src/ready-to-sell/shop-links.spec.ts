import { goesNowhere, themeLinks } from './shop-links';

const known = {
  products: new Set(['roses']),
  collections: new Set(['flowers']),
  brands: new Set(['7']),
  policies: new Set(['TERMS']),
  redirects: new Set(['/pages/old']),
  hosts: ['a.requital.io', 'a.com'],
  subdomain: 'a',
};

describe('links that go nowhere', () => {
  it.each([
    ['/products/roses', false],
    ['/products/roses?x=1#y', false],
    ['/a/products/roses', false],
    ['/ar/collections/flowers', false],
    ['https://a.com/products/none', true],
    ['https://a.com/', false],
    ['https://instagram.com/a', false],
    ['instagram.com/a', false],
    ['tel:+971', false],
    ['#shop', false],
    ['#', true],
    ['', true],
    ['javascript:alert(1)', true],
    ['/products', true],
    ['/collections/gone', true],
    ['/policies/terms', false],
    ['/policies/shipping', true],
    ['/brands/7', false],
    ['/Pages/Old/', false],
    ['/pages/about', true],
    ['/orders/track', false],
    ['/cart', false],
  ])('%s -> %s', (url, dead) => {
    expect(goesNowhere(url, known)).toBe(dead);
  });

  it('reads the links of a look, not its photos or hidden parts', () => {
    const links = themeLinks({
      sections: [
        {
          type: 'image_banner',
          settings: { url: '/uploads/x.png', linkUrl: '/cart' },
        },
        { type: 'cta', visible: false, settings: { linkUrl: '/nope' } },
      ],
    });
    expect(links).toEqual([
      { where: 'Look of the shop: image banner', url: '/cart' },
    ]);
  });
});
